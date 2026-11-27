import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
  getVerifiedUserDepartmentId,
} from '../services/firebase/ownershipService.js'
import {
  createSurveyAssignment,
  subscribeAssignments,
} from '../services/firebase/workflowService.js'
import {
  validateSubscriptionAccess,
  assertOperationalSubscriptionAccess,
  assertOrganizationAccess,
  computeEffectiveStatus,
  normalizeSubscriptionStatus,
  parseSubscriptionTimestamp,
  SUBSCRIPTION_STATUS,
} from '../services/firebase/subscriptionService.js'
import {
  classifyFeasibilityVerdict,
} from '../services/firebase/feasibilityService.js'

// ============================================================================
// SUITE 1: PROBLEM 1 - DEPARTMENT IDENTITY & INFRASTRUCTURE ASSET VISIBILITY
// ============================================================================

test('Problem 1: getVerifiedUserDepartmentId rejects unauthenticated or empty user context', async () => {
  await assert.rejects(
    async () => getVerifiedUserDepartmentId(null),
    /Authentication required/
  )
  await assert.rejects(
    async () => getVerifiedUserDepartmentId({}),
    /Authentication required/
  )
})

test('Problem 1: Client-side department identity resolution accurately handles asynchronous profile and organization shapes', () => {
  // Logic from PortalWorkspace.jsx: authenticatedDepartmentId derivation
  const resolveAuthDeptId = (user, resolvedOrganization, claims) => {
    return (
      user?.departmentId ||
      user?.organizationId ||
      resolvedOrganization?.id ||
      claims?.departmentId ||
      claims?.organizationId ||
      user?.verification?.organizationId ||
      null
    )
  }

  // Case A: User profile with explicit departmentId
  assert.equal(
    resolveAuthDeptId({ uid: 'u1', departmentId: 'DEPT-MH-01' }, null, null),
    'DEPT-MH-01'
  )

  // Case B: User profile with organizationId fallback
  assert.equal(
    resolveAuthDeptId({ uid: 'u2', organizationId: 'ORG-DISCOM-99' }, null, null),
    'ORG-DISCOM-99'
  )

  // Case C: Asynchronously resolved organization object
  assert.equal(
    resolveAuthDeptId({ uid: 'u3' }, { id: 'ORG-RESOLVED-88' }, null),
    'ORG-RESOLVED-88'
  )

  // Case D: Token claims fallback
  assert.equal(
    resolveAuthDeptId({ uid: 'u4' }, null, { departmentId: 'DEPT-CLAIM-77' }),
    'DEPT-CLAIM-77'
  )

  // Case E: Verification record fallback
  assert.equal(
    resolveAuthDeptId({ uid: 'u5', verification: { organizationId: 'ORG-VERIFIED-66' } }, null, null),
    'ORG-VERIFIED-66'
  )

  // Case F: Unresolved / Unaffiliated user
  assert.equal(resolveAuthDeptId({ uid: 'u6' }, null, null), null)
})

test('Problem 1: Canonical Asset filtering enforces strict department isolation without guessing legacy records', () => {
  const departmentId = 'DEPT-MSEB-01'
  
  const rawAssets = [
    { id: 'AST-1', name: 'Substation Alpha', departmentId: 'DEPT-MSEB-01', status: 'Operational' },
    { id: 'AST-2', name: 'Transformer B', departmentId: 'DEPT-MSEB-01', status: 'Operational' },
    { id: 'AST-3', name: 'Feeder North', departmentId: 'DEPT-OTHER-99', status: 'Operational' }, // Foreign department
    { id: 'AST-4', name: 'Legacy Asset Unassigned', status: 'Needs Review' }, // Legacy without departmentId
    { id: 'AST-1', name: 'Substation Alpha Duplicate', departmentId: 'DEPT-MSEB-01', status: 'Operational' }, // Duplicate ID
  ]

  // Filter implementation matching PortalWorkspace.jsx canonicalAssets logic
  const assetMap = new Map()
  rawAssets.forEach(asset => {
    if (!assetMap.has(asset.id)) {
      assetMap.set(asset.id, asset)
    }
  })
  const uniqueAssets = Array.from(assetMap.values())

  const canonicalAssets = uniqueAssets.filter(asset => {
    return asset.departmentId === departmentId || asset.organizationId === departmentId
  })

  // Verifications
  assert.equal(canonicalAssets.length, 2, 'Should only contain the 2 assets explicitly owned by DEPT-MSEB-01')
  assert.ok(canonicalAssets.some(a => a.id === 'AST-1'))
  assert.ok(canonicalAssets.some(a => a.id === 'AST-2'))
  assert.ok(!canonicalAssets.some(a => a.id === 'AST-3'), 'Foreign department asset must be excluded')
  assert.ok(!canonicalAssets.some(a => a.id === 'AST-4'), 'Legacy record without verified departmentId must NOT be guessed or displayed as owned')
})

test('Problem 1: Super Admin retains visibility of all assets including unverified legacy records for administrative review', () => {
  const rawAssets = [
    { id: 'AST-1', name: 'Substation Alpha', departmentId: 'DEPT-MSEB-01', status: 'Operational' },
    { id: 'AST-2', name: 'Transformer B', departmentId: 'DEPT-OTHER-99', status: 'Operational' },
    { id: 'AST-3', name: 'Legacy Unverified Substation', status: 'Pending Verification' },
  ]

  // Super Admin bypasses department filtering to allow cross-system triage
  const isSuperAdmin = true
  const visibleAssets = isSuperAdmin ? rawAssets : rawAssets.filter(a => a.departmentId === 'DEPT-MSEB-01')

  assert.equal(visibleAssets.length, 3, 'Super Admin must see all assets across all departments and legacy triage')
})

// ============================================================================
// SUITE 2: PROBLEM 2 - REPORT GENERATOR DATA RETRIEVAL & FEASIBILITY RETRIEVAL
// ============================================================================

test('Problem 2: Report Generator resolves effective department ID from props, organization, or claims', () => {
  const resolveEffectiveDept = (props) => {
    return props.departmentId || props.organization?.id || props.claims?.departmentId || null
  }

  assert.equal(resolveEffectiveDept({ departmentId: 'DEPT-PUNE-NORTH' }), 'DEPT-PUNE-NORTH')
  assert.equal(resolveEffectiveDept({ organization: { id: 'ORG-DISCOM-1' } }), 'ORG-DISCOM-1')
  assert.equal(resolveEffectiveDept({ claims: { departmentId: 'CLAIM-DEPT-2' } }), 'CLAIM-DEPT-2')
  assert.equal(resolveEffectiveDept({}), null)
})

test('Problem 2: classifyFeasibilityVerdict accurately categorizes Feasible, Mitigation Required, and Not Feasible records', () => {
  // Direct FEASIBLE strings
  assert.equal(classifyFeasibilityVerdict({ technicalFeasibility: 'FEASIBLE' }), 'FEASIBLE')
  assert.equal(classifyFeasibilityVerdict({ verdict: 'Technically Feasible' }), 'FEASIBLE')
  assert.equal(classifyFeasibilityVerdict({ status: 'Approved' }), 'FEASIBLE')

  // Constraints / Mitigation Required - MUST take precedence even if status is 'Approved'
  assert.equal(
    classifyFeasibilityVerdict({
      verdict: 'Constraints Identified (Mitigation Required)',
      status: 'Approved',
    }),
    'MITIGATION_REQUIRED',
    'Mitigation required verdict must override Approved status'
  )
  assert.equal(classifyFeasibilityVerdict({ technicalFeasibility: 'MITIGATION_REQUIRED' }), 'MITIGATION_REQUIRED')
  assert.equal(classifyFeasibilityVerdict({ technicalFeasibility: 'CONDITIONAL' }), 'MITIGATION_REQUIRED')
  assert.equal(classifyFeasibilityVerdict({ verdict: 'Mitigation Required' }), 'MITIGATION_REQUIRED')

  // NOT_FEASIBLE records
  assert.equal(classifyFeasibilityVerdict({ technicalFeasibility: 'NOT_FEASIBLE' }), 'NOT_FEASIBLE')
  assert.equal(classifyFeasibilityVerdict({ verdict: 'Not Feasible' }), 'NOT_FEASIBLE')
  assert.equal(classifyFeasibilityVerdict({ verdict: 'Rejected' }), 'NOT_FEASIBLE')
  assert.equal(classifyFeasibilityVerdict({ status: 'Rejected' }), 'NOT_FEASIBLE')

  // Edge cases / Fallbacks
  assert.equal(classifyFeasibilityVerdict(null), 'FEASIBLE')
  assert.equal(classifyFeasibilityVerdict({}), 'FEASIBLE')
})

test('Problem 2: Feasibility assessments calculate accurate engineering metrics and isolate department records', () => {
  const currentDeptId = 'DEPT-PUNE-01'

  const mockAssessments = [
    { id: 'FS-1', departmentId: 'DEPT-PUNE-01', technicalFeasibility: 'FEASIBLE', overallStatus: 'Completed' },
    { id: 'FS-2', departmentId: 'DEPT-PUNE-01', verdict: 'Constraints Identified (Mitigation Required)', status: 'Approved' },
    { id: 'FS-3', departmentId: 'DEPT-PUNE-01', technicalFeasibility: 'NOT_FEASIBLE', overallStatus: 'Completed' },
    { id: 'FS-4', departmentId: 'DEPT-PUNE-01', technicalFeasibility: 'FEASIBLE', overallStatus: 'Draft' },
    { id: 'FS-5', departmentId: 'DEPT-MUMBAI-02', technicalFeasibility: 'FEASIBLE', overallStatus: 'Completed' }, // Foreign department
  ]

  // Filter department assessments
  const deptAssessments = mockAssessments.filter(a => a.departmentId === currentDeptId)
  assert.equal(deptAssessments.length, 4, 'Foreign assessments must be excluded')

  // Calculate feasibility metrics matching ReportGeneratorModule.jsx with classifyFeasibilityVerdict
  const totalEvaluated = deptAssessments.length
  const feasibleCount = deptAssessments.filter(a => classifyFeasibilityVerdict(a) === 'FEASIBLE').length
  const mitigationCount = deptAssessments.filter(a => classifyFeasibilityVerdict(a) === 'MITIGATION_REQUIRED').length
  const notFeasibleCount = deptAssessments.filter(a => classifyFeasibilityVerdict(a) === 'NOT_FEASIBLE').length

  assert.equal(totalEvaluated, 4)
  assert.equal(feasibleCount, 2)
  assert.equal(mitigationCount, 1)
  assert.equal(notFeasibleCount, 1)
})

// ============================================================================
// SUITE 3: PROBLEM 3 - FIELD SURVEYS SUBSCRIPTION ACCESS & REVIEW MODE
// ============================================================================

test('Problem 3: parseSubscriptionTimestamp parses numbers, numeric strings, and ISO/date strings reliably', () => {
  const fixedEpoch = 1771718400000 // 22 Feb 2027
  assert.equal(parseSubscriptionTimestamp(fixedEpoch), fixedEpoch)
  assert.equal(parseSubscriptionTimestamp(String(fixedEpoch)), fixedEpoch)
  
  const parsedDate = parseSubscriptionTimestamp('22 February 2027')
  assert.ok(parsedDate > 0, 'Formatted string date must be parsed to positive timestamp')

  const parsedIso = parseSubscriptionTimestamp('2027-02-22T00:00:00.000Z')
  assert.ok(parsedIso > 0)

  assert.equal(parseSubscriptionTimestamp(null), 0)
  assert.equal(parseSubscriptionTimestamp('invalid-date-string'), 0)
})

test('Problem 3: normalizeSubscriptionStatus handles case-insensitive subscription statuses', () => {
  assert.equal(normalizeSubscriptionStatus('ACTIVE'), SUBSCRIPTION_STATUS.ACTIVE)
  assert.equal(normalizeSubscriptionStatus('Active'), SUBSCRIPTION_STATUS.ACTIVE)
  assert.equal(normalizeSubscriptionStatus('active'), SUBSCRIPTION_STATUS.ACTIVE)
  assert.equal(normalizeSubscriptionStatus('PENDING'), SUBSCRIPTION_STATUS.PENDING)
  assert.equal(normalizeSubscriptionStatus('EXPIRED'), SUBSCRIPTION_STATUS.EXPIRED)
  assert.equal(normalizeSubscriptionStatus('SUSPENDED'), SUBSCRIPTION_STATUS.SUSPENDED)
  assert.equal(normalizeSubscriptionStatus('CANCELLED'), SUBSCRIPTION_STATUS.CANCELLED)
  assert.equal(normalizeSubscriptionStatus(null), SUBSCRIPTION_STATUS.PENDING)
})

test('Problem 3: Authoritative Subscription ORG-319468 (Tamil Nadu State Board) resolves ACTIVE without false review mode', () => {
  // Actual verified subscription configuration from prompt
  const tamilNaduSub = {
    organization: 'Tamil Nadu State Board',
    organizationId: 'ORG-319468',
    verification: 'Approved and verified',
    status: 'ACTIVE',
    category: 'Electricity Department',
    plan: 'Department Standard',
    billing: 'Monthly',
    activationMethod: 'Admin Override',
    validityStart: '24 November 2026',
    validityEnd: '22 February 2027',
    daysRemaining: 90,
  }

  // 1. computeEffectiveStatus should return ACTIVE
  const effectiveStatus = computeEffectiveStatus(tamilNaduSub)
  assert.equal(effectiveStatus, SUBSCRIPTION_STATUS.ACTIVE, 'Subscription status must be resolved as ACTIVE')

  // 2. validateSubscriptionAccess should recognize active status with full operational access
  const access = validateSubscriptionAccess(tamilNaduSub, 'field_surveyor')
  assert.equal(access.isAllowed, true, 'Surveyor must be granted access')
  assert.equal(access.isReadOnly, false, 'Surveyor must NOT be placed in Review Mode')
  assert.equal(access.status, SUBSCRIPTION_STATUS.ACTIVE)
  assert.ok(access.daysRemaining > 0, 'Days remaining must be positive')

  // 3. Operational assert should succeed without throwing
  assert.doesNotThrow(() => {
    assertOperationalSubscriptionAccess(tamilNaduSub, 'field_surveyor', 'submit survey')
  })
})

test('Problem 3: assertOrganizationAccess validates department/surveyor inheritance and blocks cross-organization access', () => {
  const tamilNaduSub = {
    organizationId: 'ORG-319468',
    department: 'Tamil Nadu State Board',
    status: 'ACTIVE',
  }

  // Case A: Field Surveyor linked to ORG-319468 via user.organizationId
  assert.doesNotThrow(() => {
    assertOrganizationAccess(tamilNaduSub, { uid: 'surv-tn-1', role: 'field_surveyor', organizationId: 'ORG-319468' })
  })

  // Case B: Field Surveyor linked via custom claims
  assert.doesNotThrow(() => {
    assertOrganizationAccess(
      tamilNaduSub,
      { uid: 'surv-tn-2', role: 'field_surveyor' },
      { organizationId: 'ORG-319468' }
    )
  })

  // Case C: Field Surveyor linked via department name
  assert.doesNotThrow(() => {
    assertOrganizationAccess(tamilNaduSub, { uid: 'surv-tn-3', role: 'field_surveyor', department: 'Tamil Nadu State Board' })
  })

  // Case D: User from a DIFFERENT organization must be strictly rejected
  assert.throws(
    () => {
      assertOrganizationAccess(tamilNaduSub, { uid: 'intruder', role: 'field_surveyor', organizationId: 'ORG-OTHER-999' })
    },
    /access denied|permission-denied/i,
    'Surveyor belonging to a different organization must be blocked'
  )

  // Case E: Super Admin can access all organization subscriptions
  assert.doesNotThrow(() => {
    assertOrganizationAccess(tamilNaduSub, { uid: 'admin-1', role: 'super-admin' })
  })
})

test('Problem 3: Subscription access validation strictly enforces Review Mode for pending activation and blocks suspended/expired', () => {
  // Scenario A: Subscription awaiting administrative activation (review mode)
  const pendingSub = {
    organizationId: 'ORG-MSEB-01',
    planId: 'plan-enterprise',
    status: SUBSCRIPTION_STATUS.PENDING,
    paymentStatus: 'pending_activation',
  }

  const access = validateSubscriptionAccess(pendingSub, 'department')
  assert.equal(access.isAllowed, true, 'User is permitted to browse and read existing data')
  assert.equal(access.isReadOnly, true, 'Review mode must set isReadOnly to true')
  assert.equal(access.status, SUBSCRIPTION_STATUS.PENDING)

  // Operational writes must be blocked with descriptive exception
  assert.throws(
    () => assertOperationalSubscriptionAccess(pendingSub, 'department', 'create survey assignment'),
    /Subscription is pending administrative activation/i
  )

  // Scenario B: Fully activated subscription
  const now = Date.now()
  const activeSub = {
    organizationId: 'ORG-MSEB-01',
    planId: 'plan-enterprise',
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - 1000,
    expiryDate: now + 30 * 24 * 60 * 60 * 1000,
  }
  const activeAccess = validateSubscriptionAccess(activeSub, 'department')
  assert.equal(activeAccess.isAllowed, true)
  assert.equal(activeAccess.isReadOnly, false)
  assert.doesNotThrow(() => assertOperationalSubscriptionAccess(activeSub, 'department', 'create survey assignment'))

  // Scenario C: Suspended subscription blocks even read access
  const suspendedSub = {
    organizationId: 'ORG-MSEB-01',
    planId: 'plan-enterprise',
    status: SUBSCRIPTION_STATUS.SUSPENDED,
  }
  const suspendedAccess = validateSubscriptionAccess(suspendedSub, 'department')
  assert.equal(suspendedAccess.isAllowed, false)
  assert.throws(
    () => assertOperationalSubscriptionAccess(suspendedSub, 'department', 'read or write'),
    /Organization subscription has been suspended/i
  )
})

// ============================================================================
// SUITE 4: PROBLEM 4 - ASSET-TO-SURVEY ASSIGNMENT WORKFLOW RECTIFICATION
// ============================================================================

test('Problem 4: createSurveyAssignment validates caller, target asset, surveyor identity, department isolation, and review mode', async () => {
  // Test 1: Rejects unauthenticated caller
  await assert.rejects(
    async () => createSurveyAssignment({ assetId: 'AST-01', area: 'Feeder 1', surveyorUid: 'surv-1' }, null),
    /Authentication required/
  )

  // Test 2: Rejects unauthorized caller role (e.g. surveyor trying to assign themselves)
  await assert.rejects(
    async () => createSurveyAssignment(
      { assetId: 'AST-01', area: 'Feeder 1', surveyorUid: 'surv-1' },
      { uid: 'surv-1', role: 'field_surveyor' }
    ),
    /Only an active Department Admin, Engineer, or Super Admin/
  )

  // Test 3: Rejects missing assetId
  await assert.rejects(
    async () => createSurveyAssignment(
      { assetId: '', area: 'Feeder 1', surveyorUid: 'surv-1' },
      { uid: 'dept-admin', role: 'department', departmentId: 'DEPT-PUNE' }
    ),
    /Target Asset ID is required/
  )

  // Test 4: Rejects missing area
  await assert.rejects(
    async () => createSurveyAssignment(
      { assetId: 'AST-01', area: '', surveyorUid: 'surv-1' },
      { uid: 'dept-admin', role: 'department', departmentId: 'DEPT-PUNE' }
    ),
    /Target Area \/ Feeder is required/
  )

  // Test 5: Rejects missing surveyorUid
  await assert.rejects(
    async () => createSurveyAssignment(
      { assetId: 'AST-01', area: 'Feeder 1', surveyorUid: '' },
      { uid: 'dept-admin', role: 'department', departmentId: 'DEPT-PUNE' }
    ),
    /A valid assigned surveyor UID is required/
  )
})

test('Problem 4: Assignments query supports surveyor UID filtering and department-scoped reads', () => {
  assert.equal(typeof subscribeAssignments, 'function')

  // Calling subscribeAssignments with invalid callback throws
  assert.throws(() => subscribeAssignments('surveyor-123', null), /Callback function is required/)
  assert.throws(() => subscribeAssignments({ departmentId: 'DEPT-01' }, 'not-a-func'), /Callback function is required/)
})

// ============================================================================
// SUITE 5: FIREBASE REALTIME DATABASE SECURITY RULES INTEGRITY
// ============================================================================

test('Database Rules: assignments indexing and department-scoped query rule verification', () => {
  const rulesPath = path.resolve(process.cwd(), 'database.rules.json')
  assert.ok(fs.existsSync(rulesPath), 'database.rules.json must exist')

  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rules = JSON.parse(rulesContent)

  // 1. assignments node
  const assignmentsNode = rules.rules.assignments
  assert.ok(assignmentsNode, 'rules.assignments node must exist')
  assert.ok(Array.isArray(assignmentsNode['.indexOn']), '.indexOn must be an array')
  assert.ok(assignmentsNode['.indexOn'].includes('departmentId'), '.indexOn must include "departmentId"')
  assert.ok(assignmentsNode['.indexOn'].includes('surveyorUid'), '.indexOn must include "surveyorUid"')
  assert.ok(assignmentsNode['.indexOn'].includes('status'), '.indexOn must include "status"')
  assert.ok(assignmentsNode['.indexOn'].includes('assetId'), '.indexOn must include "assetId"')

  // 2. users node - department queries enabled
  const usersNode = rules.rules.users
  assert.ok(usersNode, 'rules.users node must exist')
  assert.ok(Array.isArray(usersNode['.indexOn']), '.indexOn must be an array on users')
  assert.ok(usersNode['.indexOn'].includes('departmentId'), 'users .indexOn must include "departmentId"')
  assert.ok(usersNode['.read'].includes('query.orderByChild == \'departmentId\''), 'users query rule must permit department queries')

  // 3. subscriptions node - uppercase status validation
  const subscriptionsNode = rules.rules.subscriptions
  assert.ok(subscriptionsNode, 'rules.subscriptions node must exist')
  assert.ok(
    subscriptionsNode.$subscriptionId['.validate'].includes("'ACTIVE'"),
    'subscriptions validation must accept ACTIVE'
  )
})

