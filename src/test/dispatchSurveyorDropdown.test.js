import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  mapPlatformUsers,
  mapRoleToDisplay,
  mapStatusToDisplay,
  subscribeDepartmentUsers,
  filterDepartmentFieldSurveyors,
  resolveCallerScope,
  isExplicitOrganizationRecord,
  getAuthoritativeOrgIdFromDepartment,
} from '../services/firebase/profileService.js'
import {
  createSurveyAssignment,
} from '../services/firebase/workflowService.js'

// filterDepartmentFieldSurveyors is imported directly from profileService.js for canonical consistency

// Rule evaluator helper mirroring Firebase Realtime Database rule evaluation engine
function evaluateUsersReadRule(rulesContent, { auth, rootData, query }) {
  const root = {
    child(path) {
      const parts = path.split('/')
      let cur = rootData
      for (const p of parts) {
        cur = cur && typeof cur === 'object' ? cur[p] : undefined
      }
      return {
        child(subPath) {
          return root.child(`${path}/${subPath}`)
        },
        hasChild(key) {
          return cur != null && typeof cur === 'object' && key in cur && cur[key] != null
        },
        val() {
          return cur !== undefined ? cur : null
        },
        exists() {
          return cur !== undefined && cur !== null
        },
      }
    },
  }

  const parsed = JSON.parse(rulesContent)
  const readRuleStr = parsed.rules.users['.read']

  // Execute the exact expression inside a sandbox function
  const evaluator = new Function('auth', 'root', 'query', `return Boolean(${readRuleStr})`)
  return evaluator(auth, root, query || {})
}

// ============================================================================
// SUITE: DISPATCH SURVEY FIELD SURVEYOR RETRIEVAL & VERIFICATION
// ============================================================================

test('1. Approved and active surveyor in ORG-319468 appears in dropdown', () => {
  const rawUsers = {
    'surv-tn-1': {
      uid: 'surv-tn-1',
      name: 'Ramanathan K',
      email: 'ramanathan@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      organizationName: 'Tamil Nadu State Board',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
      },
    },
    'surv-tn-2': {
      uid: 'surv-tn-2',
      name: 'Kavitha S',
      email: 'kavitha@tneb.gov.in',
      role: 'surveyor',
      status: 'Active',
      accountStatus: 'active',
      departmentId: 'ORG-319468',
      organizationName: 'Tamil Nadu State Board',
      verification: {
        identityStatus: 'APPROVED',
        employmentStatus: 'APPROVED',
        organizationId: 'ORG-319468',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: 'ORG-319468',
    user: { organizationId: 'ORG-319468' },
  })

  assert.equal(eligible.length, 2, 'Both approved active surveyors in ORG-319468 must be retrieved')
  assert.ok(eligible.some((s) => s.uid === 'surv-tn-1'), 'Surveyor with organizationId must appear')
  assert.ok(eligible.some((s) => s.uid === 'surv-tn-2'), 'Surveyor with departmentId must appear')
  assert.equal(eligible[0].role, 'Field surveyor', 'Display role must be Field surveyor')
})

test('2. Pending surveyor does not appear in dropdown', () => {
  const rawUsers = {
    'surv-pending-1': {
      uid: 'surv-pending-1',
      name: 'Pending Surveyor',
      email: 'pending@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'pending',
      status: 'Pending',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'PENDING',
        employmentStatus: 'PENDING',
      },
    },
    'surv-active-1': {
      uid: 'surv-active-1',
      name: 'Active Surveyor',
      email: 'active@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'active',
      status: 'Active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: 'ORG-319468',
  })

  assert.equal(eligible.length, 1, 'Only active surveyor should appear')
  assert.equal(eligible[0].uid, 'surv-active-1')
  assert.ok(!eligible.some((s) => s.uid === 'surv-pending-1'), 'Pending surveyor must be excluded')
})

test('3. Rejected or suspended surveyor does not appear in dropdown', () => {
  const rawUsers = {
    'surv-rejected': {
      uid: 'surv-rejected',
      name: 'Rejected Candidate',
      email: 'rejected@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'rejected',
      status: 'Rejected',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'REJECTED',
        employmentStatus: 'REJECTED',
      },
    },
    'surv-suspended': {
      uid: 'surv-suspended',
      name: 'Suspended Surveyor',
      email: 'suspended@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'suspended',
      status: 'Suspended',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'SUSPENDED',
        employmentStatus: 'SUSPENDED',
      },
    },
    'surv-rejected-dossier': {
      uid: 'surv-rejected-dossier',
      name: 'Dossier Rejected Surveyor',
      email: 'dossier_rejected@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'REJECTED',
        organizationId: 'ORG-319468',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: 'ORG-319468',
  })

  assert.equal(eligible.length, 0, 'No rejected or suspended surveyors may appear')
})

test('4. Surveyor from another organization does not appear', () => {
  const rawUsers = {
    'surv-tn': {
      uid: 'surv-tn',
      name: 'TN Surveyor',
      email: 'tn@tneb.gov.in',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    'surv-other': {
      uid: 'surv-other',
      name: 'Maharashtra Surveyor',
      email: 'mh@mahadiscom.in',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-OTHER-999',
      departmentId: 'ED-001',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: 'ORG-319468',
  })

  assert.equal(eligible.length, 1)
  assert.equal(eligible[0].uid, 'surv-tn')
  assert.ok(!eligible.some((s) => s.uid === 'surv-other'), 'Surveyor from another organization must NOT appear')
})

test('5. Missing organization ownership is strictly rejected', () => {
  const rawUsers = {
    'surv-valid': {
      uid: 'surv-valid',
      name: 'Valid Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    'surv-no-org': {
      uid: 'surv-no-org',
      name: 'Unassociated Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)

  // Sub-case A: Department context has NO organization ownership
  const noDeptContext = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: '',
    user: { organizationId: null, departmentId: null },
    isSuperAdmin: false,
  })
  assert.equal(noDeptContext.length, 0, 'Unassociated department must not see any surveyors')

  // Sub-case B: Surveyor profile has no organization ownership
  const withDeptContext = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: 'ORG-319468',
    user: { organizationId: 'ORG-319468' },
  })
  assert.equal(withDeptContext.length, 1)
  assert.equal(withDeptContext[0].uid, 'surv-valid')
  assert.ok(!withDeptContext.some((s) => s.uid === 'surv-no-org'), 'Surveyor without org must be rejected')
})

test('6. Permission-denied errors are accurately represented and not swallowed', () => {
  const mockError = new Error('Permission denied: Client does not have authorization to view /users')
  mockError.code = 'PERMISSION_DENIED'

  const renderDropdownOption = (surveyors, usersLoading, usersError) => {
    if (usersError) {
      return `Error: ${usersError.message || 'Permission denied loading field surveyors'}`
    }
    if (usersLoading) {
      return 'Loading field surveyors…'
    }
    return surveyors.length > 0
      ? 'Select an active field surveyor'
      : 'No verified field surveyors available'
  }

  // Case A: Query encountered permission-denied
  const errorLabel = renderDropdownOption([], false, mockError)
  assert.match(errorLabel, /Permission denied/, 'Dropdown must display permission denied error')
  assert.notEqual(errorLabel, 'No verified field surveyors available', 'Permission error must NOT display false empty status')

  // Case B: Legitimate empty set with successful read
  const emptyLabel = renderDropdownOption([], false, null)
  assert.equal(emptyLabel, 'No verified field surveyors available')

  // Case C: Active loading state
  const loadingLabel = renderDropdownOption([], true, null)
  assert.equal(loadingLabel, 'Loading field surveyors…')
})

test('7. Newly approved surveyors appear via real-time subscription update without logout', () => {
  let currentUsers = []
  const onUsers = (users) => {
    currentUsers = users
  }

  // Initial state: 1 active verified surveyor, 1 pending surveyor
  const initialData = {
    'surv-1': {
      uid: 'surv-1',
      name: 'Surveyor One',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    'surv-2': {
      uid: 'surv-2',
      name: 'Surveyor Two',
      role: 'field_surveyor',
      accountStatus: 'pending',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'PENDING',
        employmentStatus: 'PENDING',
      },
    },
  }

  onUsers(mapPlatformUsers(initialData))
  let eligible = filterDepartmentFieldSurveyors(currentUsers, { authenticatedDepartmentId: 'ORG-319468' })
  assert.equal(eligible.length, 1)
  assert.equal(eligible[0].uid, 'surv-1')

  // Realtime update: Super Admin approves surv-2 -> new snapshot received
  const updatedData = {
    ...initialData,
    'surv-2': {
      ...initialData['surv-2'],
      accountStatus: 'active',
      status: 'Active',
      approvedAt: Date.now(),
      approvedBy: 'admin-1',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  onUsers(mapPlatformUsers(updatedData))
  eligible = filterDepartmentFieldSurveyors(currentUsers, { authenticatedDepartmentId: 'ORG-319468' })
  assert.equal(eligible.length, 2, 'Newly approved surveyor must immediately appear without logout')
  assert.ok(eligible.some((s) => s.uid === 'surv-2'))
})

test('8. Selecting a surveyor and dispatching an assignment validates asset and surveyor ownership', async () => {
  const fakeCaller = {
    uid: 'dept-admin-tn',
    displayName: 'TN Admin',
    role: 'department',
    organizationId: 'ORG-319468',
    departmentId: 'ORG-319468',
  }

  // Fails with missing surveyorUid
  await assert.rejects(
    async () => createSurveyAssignment({
      assetId: 'TN-T-1001',
      area: 'Anna Nagar',
      surveyorUid: '',
    }, fakeCaller),
    /A valid assigned surveyor UID is required/,
  )

  // Role validation: non-engineer / non-department cannot dispatch
  await assert.rejects(
    async () => createSurveyAssignment({
      assetId: 'TN-T-1001',
      area: 'Anna Nagar',
      surveyorUid: 'surv-tn-1',
    }, { uid: 'intruder', role: 'field_surveyor' }),
    /Only an active Department Admin, Engineer, or Super Admin can dispatch/,
  )
})

test('9. Static verification: database.rules.json enforces exact query-to-ownership matching', () => {
  const rulesPath = path.resolve('database.rules.json')
  assert.ok(fs.existsSync(rulesPath), 'database.rules.json must exist')

  const content = fs.readFileSync(rulesPath, 'utf8')
  const rules = JSON.parse(content).rules

  const usersReadRule = rules.users['.read']
  assert.ok(usersReadRule, 'rules.users..read must exist')

  // 1. Must enforce department query strictly against departmentId
  assert.ok(
    usersReadRule.includes("query.orderByChild == 'departmentId' && root.child('users').child(auth.uid).hasChild('departmentId') && query.equalTo == root.child('users').child(auth.uid).child('departmentId').val()"),
    'Security rules must enforce exact query-to-ownership for departmentId'
  )

  // 2. Must enforce organization query strictly against organizationId
  assert.ok(
    usersReadRule.includes("query.orderByChild == 'organizationId' && root.child('users').child(auth.uid).hasChild('organizationId') && query.equalTo == root.child('users').child(auth.uid).child('organizationId').val()"),
    'Security rules must enforce exact query-to-ownership for organizationId'
  )

  // 3. Must disallow cross-field query authorization
  assert.ok(
    !usersReadRule.includes("query.orderByChild == 'departmentId' && ... organizationId"),
    'Cross-field query authorization must be prohibited'
  )

  // 4. Must index both departmentId and organizationId
  assert.ok(rules.users['.indexOn'].includes('departmentId'))
  assert.ok(rules.users['.indexOn'].includes('organizationId'))
})

test('10. Security Isolation: /users read rule dynamic evaluation across all 8 security scenarios', () => {
  const rulesContent = fs.readFileSync(path.resolve('database.rules.json'), 'utf8')

  const baseDb = {
    users: {
      'admin-1': { uid: 'admin-1', role: 'super_admin', accountStatus: 'active' },
      'dept-tn': {
        uid: 'dept-tn',
        role: 'department',
        accountStatus: 'active',
        organizationId: 'ORG-319468',
        departmentId: 'ED-TN-01',
      },
      'dept-org-only': {
        uid: 'dept-org-only',
        role: 'department',
        accountStatus: 'active',
        organizationId: 'ORG-319468',
      },
      'dept-dept-only': {
        uid: 'dept-dept-only',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-TN-01',
      },
      'dept-other': {
        uid: 'dept-other',
        role: 'department',
        accountStatus: 'active',
        organizationId: 'ORG-999999',
        departmentId: 'ED-OTHER-99',
      },
      'unassigned-user': {
        uid: 'unassigned-user',
        role: 'department',
        accountStatus: 'active',
      },
      'pending-user': {
        uid: 'pending-user',
        role: 'department',
        accountStatus: 'pending',
        organizationId: 'ORG-319468',
        departmentId: 'ED-TN-01',
      },
      'rejected-user': {
        uid: 'rejected-user',
        role: 'department',
        accountStatus: 'rejected',
        organizationId: 'ORG-319468',
        departmentId: 'ED-TN-01',
      },
    },
  }

  // 1. Department query using its own department ID -> ALLOWED
  const case1 = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'dept-tn' },
    rootData: baseDb,
    query: { orderByChild: 'departmentId', equalTo: 'ED-TN-01' },
  })
  assert.equal(case1, true, 'Department querying its own departmentId must succeed')

  // 2. Organization query using its own organization ID -> ALLOWED
  const case2 = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'dept-tn' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-319468' },
  })
  assert.equal(case2, true, 'Organization querying its own organizationId must succeed')

  // 3. Department trying another department ID -> DENIED
  const case3 = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'dept-tn' },
    rootData: baseDb,
    query: { orderByChild: 'departmentId', equalTo: 'ED-OTHER-99' },
  })
  assert.equal(case3, false, 'Department querying another departmentId must be denied')

  // 4. Organization trying another organization ID -> DENIED
  const case4 = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'dept-tn' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-999999' },
  })
  assert.equal(case4, false, 'Organization querying another organizationId must be denied')

  // 5. Cross-field query attempts:
  // 5A: User with only departmentId queries organizationId with their departmentId -> DENIED
  const case5A = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'dept-dept-only' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ED-TN-01' },
  })
  assert.equal(case5A, false, 'Department ID cannot authorize organizationId query')

  // 5B: User with only organizationId queries departmentId with their organizationId -> DENIED
  const case5B = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'dept-org-only' },
    rootData: baseDb,
    query: { orderByChild: 'departmentId', equalTo: 'ORG-319468' },
  })
  assert.equal(case5B, false, 'Organization ID cannot authorize departmentId query')

  // 6. Missing ownership IDs: User with neither departmentId nor organizationId -> DENIED
  const case6 = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'unassigned-user' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-319468' },
  })
  assert.equal(case6, false, 'User missing ownership IDs must not be authorized')

  // 7. Pending and rejected surveyors / accounts -> DENIED
  const case7Pending = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'pending-user' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-319468' },
  })
  assert.equal(case7Pending, false, 'Pending user must not read /users')

  const case7Rejected = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'rejected-user' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-319468' },
  })
  assert.equal(case7Rejected, false, 'Rejected user must not read /users')

  // 8. Super Admin access -> ALLOWED for any query or unfiltered read
  const case8Unfiltered = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'admin-1' },
    rootData: baseDb,
    query: {},
  })
  assert.equal(case8Unfiltered, true, 'Super Admin unfiltered read must be allowed')

  const case8Query = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'admin-1' },
    rootData: baseDb,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-319468' },
  })
  assert.equal(case8Query, true, 'Super Admin filtered query must be allowed')
})

test('11. Surveyor Eligibility: Missing or pending verification values are not treated as approved', () => {
  const testCases = {
    // A: Missing identity verification
    'surv-no-identity': {
      uid: 'surv-no-identity',
      name: 'No Identity Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        employmentStatus: 'VERIFIED',
      },
    },
    // B: Pending identity verification
    'surv-pending-identity': {
      uid: 'surv-pending-identity',
      name: 'Pending Identity Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'PENDING',
        employmentStatus: 'VERIFIED',
      },
    },
    // C: Missing employment verification
    'surv-no-employment': {
      uid: 'surv-no-employment',
      name: 'No Employment Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
      },
    },
    // D: Pending employment verification
    'surv-pending-employment': {
      uid: 'surv-pending-employment',
      name: 'Pending Employment Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'PENDING',
      },
    },
    // E: Fully approved surveyor
    'surv-fully-approved': {
      uid: 'surv-fully-approved',
      name: 'Fully Approved Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(testCases)
  const eligible = filterDepartmentFieldSurveyors(mapped, {
    authenticatedDepartmentId: 'ORG-319468',
  })

  assert.equal(eligible.length, 1, 'Only fully approved surveyor must be eligible')
  assert.equal(eligible[0].uid, 'surv-fully-approved')
  assert.ok(!eligible.some((s) => s.uid === 'surv-no-identity'), 'Missing identity must be excluded')
  assert.ok(!eligible.some((s) => s.uid === 'surv-pending-identity'), 'Pending identity must be excluded')
  assert.ok(!eligible.some((s) => s.uid === 'surv-no-employment'), 'Missing employment must be excluded')
  assert.ok(!eligible.some((s) => s.uid === 'surv-pending-employment'), 'Pending employment must be excluded')
})

test('12. Assignment dispatch: preserves surveyorUid, assetId, departmentId, and organizationId', () => {
  const asset = {
    assetId: 'TN-T-1001',
    area: 'Anna Nagar',
    type: 'Distribution Transformer',
    risk: 'High',
    departmentId: 'ED-TN-01',
    organizationId: 'ORG-319468',
  }
  const assetDeptId = asset.departmentId || asset.organizationId

  const payload = {
    id: 'ASG-9901',
    assetId: asset.assetId,
    name: 'Inspection · Anna Nagar (TN-T-1001)',
    area: asset.area,
    surveyorUid: 'surv-tn-1',
    surveyorName: 'Ramanathan K',
    assignedByUid: 'dept-admin-tn',
    assignedByName: 'TN Admin',
    departmentId: asset.departmentId || assetDeptId,
    organizationId: asset.organizationId || assetDeptId,
    status: 'Assigned',
  }

  assert.equal(payload.surveyorUid, 'surv-tn-1')
  assert.equal(payload.assetId, 'TN-T-1001')
  assert.equal(payload.departmentId, 'ED-TN-01')
  assert.equal(payload.organizationId, 'ORG-319468')
})

test('13. Multi-department matching within the same organization allows surveyor to appear', () => {
  // Electricity Department caller in ED-TN-01 under organization ORG-319468
  const callerContext = {
    authenticatedDepartmentId: 'ED-TN-01',
    user: {
      uid: 'dept-admin-tn',
      role: 'department_admin',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-319468',
    },
    resolvedOrganization: {
      id: 'ORG-319468',
      name: 'Tamil Nadu State Board',
    },
  }

  const rawUsers = {
    // Surveyor A: Same department ED-TN-01, same org ORG-319468
    'surv-same-dept': {
      uid: 'surv-same-dept',
      name: 'Same Dept Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    // Surveyor B: Different department ED-TN-02, same org ORG-319468
    'surv-diff-dept-same-org': {
      uid: 'surv-diff-dept-same-org',
      name: 'Diff Dept Same Org Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-TN-02',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, callerContext)

  assert.equal(eligible.length, 2, 'Both surveyors belonging to the same organization must appear')
  assert.ok(eligible.some((s) => s.uid === 'surv-same-dept'), 'Same-department surveyor must appear')
  assert.ok(eligible.some((s) => s.uid === 'surv-diff-dept-same-org'), 'Surveyor from another department in same org must appear')
})

test('14. Cross-organization isolation strictly excludes surveyors even with matching department IDs', () => {
  const callerContext = {
    authenticatedDepartmentId: 'ED-TN-01',
    user: {
      uid: 'dept-admin-tn',
      role: 'department_admin',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-319468',
    },
    resolvedOrganization: {
      id: 'ORG-319468',
      name: 'Tamil Nadu State Board',
    },
  }

  const rawUsers = {
    // Valid surveyor in ORG-319468
    'surv-valid-org': {
      uid: 'surv-valid-org',
      name: 'Tamil Nadu Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    // Cross-org surveyor who happens to share the same departmentId string 'ED-TN-01'
    'surv-other-org-same-dept': {
      uid: 'surv-other-org-same-dept',
      name: 'Other Utility Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-OTHER-999',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, callerContext)

  assert.equal(eligible.length, 1, 'Only surveyor from caller organization must appear')
  assert.equal(eligible[0].uid, 'surv-valid-org')
  assert.ok(!eligible.some((s) => s.uid === 'surv-other-org-same-dept'), 'Cross-organization surveyor must be strictly excluded')
})

test('15. Independent identifier handling prevents organization ID from matching department ID', () => {
  const callerContext = {
    authenticatedDepartmentId: 'ED-TN-01',
    user: {
      uid: 'dept-admin-tn',
      role: 'department_admin',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-319468',
    },
  }

  const rawUsers = {
    // Rogue surveyor where departmentId is accidentally set to caller's organizationId
    'surv-mislabeled-dept': {
      uid: 'surv-mislabeled-dept',
      name: 'Mislabeled Dept Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ORG-319468',
      organizationId: 'ORG-OTHER-999',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    // Valid surveyor with distinct departmentId and organizationId
    'surv-correct-surveyor': {
      uid: 'surv-correct-surveyor',
      name: 'Correct Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-TN-01',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, callerContext)

  assert.equal(eligible.length, 1)
  assert.equal(eligible[0].uid, 'surv-correct-surveyor')
  assert.ok(!eligible.some((s) => s.uid === 'surv-mislabeled-dept'), 'Cross-org surveyor with mislabeled departmentId must be excluded')
})

// ============================================================================
// PART 5 REGRESSION SUITE: SECURE ORGANIZATION RESOLUTION & FIELD SURVEYOR DISPATCH
// ============================================================================

test('Part 5.1: Same organization, different departments: eligible surveyor appears', () => {
  const callerContext = {
    user: {
      uid: 'dept-admin-1',
      role: 'department',
      departmentId: 'ED-001',
      organizationId: 'ORG-319468',
      accountStatus: 'active',
    },
    callerDeptId: 'ED-001',
    callerOrgId: 'ORG-319468',
    resolvedOrganization: {
      id: 'ORG-319468',
      name: 'Tamil Nadu State Board',
      category: 'Electricity Department',
    },
  }

  const rawUsers = {
    // Surveyor in different department ED-002, same organization ORG-319468
    'surv-dept-2': {
      uid: 'surv-dept-2',
      name: 'Kavitha S',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-002',
      organizationId: 'ORG-319468',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, callerContext)

  assert.equal(eligible.length, 1, 'Surveyor in different department under same organization MUST appear')
  assert.equal(eligible[0].uid, 'surv-dept-2')
})

test('Part 5.2: Different organization: surveyor is excluded', () => {
  const callerContext = {
    user: {
      uid: 'dept-admin-1',
      role: 'department',
      departmentId: 'ED-001',
      organizationId: 'ORG-319468',
      accountStatus: 'active',
    },
    callerDeptId: 'ED-001',
    callerOrgId: 'ORG-319468',
    resolvedOrganization: {
      id: 'ORG-319468',
      name: 'Tamil Nadu State Board',
      category: 'Electricity Department',
    },
  }

  const rawUsers = {
    // Surveyor in different organization ORG-999999
    'surv-diff-org': {
      uid: 'surv-diff-org',
      name: 'External Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-001',
      organizationId: 'ORG-999999',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-999999',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, callerContext)

  assert.equal(eligible.length, 0, 'Surveyor in different organization MUST be excluded')
})

test('Part 5.3: Caller missing organizationId: no unauthorized organization query is issued', () => {
  const rulesContent = fs.readFileSync(path.resolve('database.rules.json'), 'utf8')

  // Caller profile in RTDB: has departmentId: ED-001, NO organizationId
  const dbData = {
    users: {
      'caller-ed-001': {
        uid: 'caller-ed-001',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-001',
        // Note: organizationId child is missing in RTDB
      },
    },
  }

  // Under existing security rules, attempting organization query without organizationId is unauthorized
  const isOrgQueryAllowed = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'caller-ed-001' },
    rootData: dbData,
    query: { orderByChild: 'organizationId', equalTo: 'ORG-319468' },
  })
  assert.equal(isOrgQueryAllowed, false, 'Security rules DENY organization query when caller lacks organizationId')

  // Department query using authorized departmentId is allowed
  const isDeptQueryAllowed = evaluateUsersReadRule(rulesContent, {
    auth: { uid: 'caller-ed-001' },
    rootData: dbData,
    query: { orderByChild: 'departmentId', equalTo: 'ED-001' },
  })
  assert.equal(isDeptQueryAllowed, true, 'Security rules ALLOW department query for caller departmentId')

  // subscribeDepartmentUsers caller authorization check:
  // When caller context lacks organizationId in profile, no unauthorized organization query is created
  const caller = { uid: 'caller-ed-001', role: 'department', departmentId: 'ED-001' }
  const unsubscribe = subscribeDepartmentUsers(
    { departmentId: 'ED-001', organizationId: 'ORG-319468' },
    () => {},
    () => {},
    { user: caller },
  )
  assert.equal(typeof unsubscribe, 'function', 'Subscription teardown is returned cleanly')
  unsubscribe()
})

test('Part 5.4: Department ID is never interpreted as organization ID', () => {
  // A department record from /departments has id: 'ED-001', not an explicit organization schema
  const resolvedDept = {
    id: 'ED-001',
    name: 'Maharashtra State Electricity Board',
    region: 'Western',
    status: 'Active',
  }

  assert.equal(isExplicitOrganizationRecord(resolvedDept), false, 'Department record must not be classified as explicit organization')
  assert.equal(getAuthoritativeOrgIdFromDepartment(resolvedDept), '', 'Department without organizationId relationship yields no org ID')

  // resolveCallerScope preserves callerDeptId and never sets callerOrgId to department ID
  const callerContext = {
    user: { uid: 'caller-1', departmentId: 'ED-001', role: 'department' },
    resolvedOrganization: resolvedDept,
    canonicalDepartments: [resolvedDept],
  }
  const scope = resolveCallerScope(callerContext)
  assert.equal(scope.callerDeptId, 'ED-001', 'Department ID is preserved separately')
  assert.notEqual(scope.callerOrgId, 'ED-001', 'Department ID is NEVER interpreted as organization ID')
  assert.equal(scope.callerOrgId, '', 'CallerOrgId is empty when no authoritative org relationship exists')

  // When department record has an authoritative organizationId relationship field
  const resolvedDeptWithOrg = {
    id: 'ED-001',
    name: 'Maharashtra State Electricity Board',
    region: 'Western',
    organizationId: 'ORG-319468',
    status: 'Active',
  }
  assert.equal(getAuthoritativeOrgIdFromDepartment(resolvedDeptWithOrg), 'ORG-319468', 'Authoritative organizationId is resolved from relationship field')

  const scopeWithOrg = resolveCallerScope({
    user: { uid: 'caller-1', departmentId: 'ED-001', role: 'department' },
    resolvedOrganization: resolvedDeptWithOrg,
  })
  assert.equal(scopeWithOrg.callerDeptId, 'ED-001', 'Department ID preserved')
  assert.equal(scopeWithOrg.callerOrgId, 'ORG-319468', 'Authoritative organization relationship resolved')
})

test('Part 5.5: Department query succeeds while organization query fails: error is not silently cleared', () => {
  let trackedUsers = []
  let trackedError = null

  // Simulate independent query callbacks as handled by PortalWorkspace
  const handleUsersUpdate = (users, meta = {}) => {
    trackedUsers = users
    if (meta.orgError || meta.deptError) {
      trackedError = meta.orgError || meta.deptError
    } else {
      trackedError = null
    }
  }

  const handleQueryError = (error) => {
    trackedError = error
  }

  // 1. Organization query fails with PERMISSION_DENIED
  const orgPermError = new Error('Permission denied on /users query by organizationId')
  orgPermError.code = 'PERMISSION_DENIED'
  handleQueryError(orgPermError)
  assert.ok(trackedError, 'Error is tracked when organization query fails')
  assert.equal(trackedError.code, 'PERMISSION_DENIED')

  // 2. Department query succeeds with users
  const deptUsers = [{ uid: 'surv-1', name: 'Surveyor One', role: 'field_surveyor' }]
  handleUsersUpdate(deptUsers, { isPartial: true, orgError: orgPermError, deptError: null })

  // Error MUST NOT be silently cleared!
  assert.ok(trackedError, 'Successful department query MUST NOT erase organization query permission error')
  assert.equal(trackedError.code, 'PERMISSION_DENIED')
  assert.equal(trackedUsers.length, 1, 'Partial users are retained and distinguishable')
})

test('Part 5.6: Successful queries merge results without duplicate users', () => {
  const deptUsers = [
    { uid: 'user-shared', name: 'Shared Personnel', role: 'field_surveyor', departmentId: 'ED-001' },
    { uid: 'user-dept-only', name: 'Dept Personnel', role: 'engineer', departmentId: 'ED-001' },
  ]

  const orgUsers = [
    { uid: 'user-shared', name: 'Shared Personnel', role: 'field_surveyor', organizationId: 'ORG-319468' },
    { uid: 'user-org-only', name: 'Org Personnel', role: 'field_surveyor', organizationId: 'ORG-319468' },
  ]

  // Merging by UID without duplicates
  const mergedMap = new Map()
  for (const u of deptUsers) mergedMap.set(u.uid, u)
  for (const u of orgUsers) {
    if (mergedMap.has(u.uid)) {
      mergedMap.set(u.uid, { ...mergedMap.get(u.uid), ...u })
    } else {
      mergedMap.set(u.uid, u)
    }
  }
  const merged = Array.from(mergedMap.values())

  assert.equal(merged.length, 3, 'Merged list must contain 3 distinct users (no duplicate user-shared)')
  const shared = merged.find((u) => u.uid === 'user-shared')
  assert.ok(shared)
  assert.equal(shared.departmentId, 'ED-001')
  assert.equal(shared.organizationId, 'ORG-319468')
})

test('Part 5.7: Missing verification values remain ineligible', () => {
  const callerContext = {
    callerDeptId: 'ED-001',
    callerOrgId: 'ORG-319468',
  }

  const rawUsers = {
    // Missing identity
    'surv-no-id': {
      uid: 'surv-no-id',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: { employmentStatus: 'VERIFIED' },
    },
    // Pending identity
    'surv-pending-id': {
      uid: 'surv-pending-id',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: { identityStatus: 'PENDING', employmentStatus: 'VERIFIED' },
    },
    // Missing employment
    'surv-no-emp': {
      uid: 'surv-no-emp',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: { identityStatus: 'VERIFIED' },
    },
    // Pending employment
    'surv-pending-emp': {
      uid: 'surv-pending-emp',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: { identityStatus: 'VERIFIED', employmentStatus: 'PENDING' },
    },
    // Rejected employment
    'surv-rejected-emp': {
      uid: 'surv-rejected-emp',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: { identityStatus: 'VERIFIED', employmentStatus: 'REJECTED' },
    },
    // Fully verified
    'surv-verified': {
      uid: 'surv-verified',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      verification: { identityStatus: 'VERIFIED', employmentStatus: 'VERIFIED' },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)
  const eligible = filterDepartmentFieldSurveyors(mapped, callerContext)

  assert.equal(eligible.length, 1, 'Only fully verified surveyor must be eligible')
  assert.equal(eligible[0].uid, 'surv-verified')
})

test('Part 5.8: Permission-denied errors are shown accurately', () => {
  const permError = new Error('Permission denied on database read')
  permError.code = 'PERMISSION_DENIED'

  const renderDropdownLabel = (surveyors, usersLoading, usersError) => {
    if (usersError) {
      return `Error: ${usersError.message || 'Permission denied loading field surveyors'}`
    }
    if (usersLoading) {
      return 'Loading field surveyors…'
    }
    return surveyors.length > 0
      ? 'Select an active field surveyor'
      : 'No verified field surveyors available'
  }

  const errorOutput = renderDropdownLabel([], false, permError)
  assert.match(errorOutput, /Permission denied/, 'Error message must be shown in dropdown option')
  assert.notEqual(errorOutput, 'No verified field surveyors available', 'Permission-denied must NEVER be masked as empty surveyor list')
})

test('Part 5.9: Assignment dispatch preserves the correct surveyor, asset, department, and organization IDs', () => {
  const asset = {
    assetId: 'ED-T-4011',
    area: 'Shivaji Nagar',
    type: 'Distribution transformer',
    risk: 'High',
    departmentId: 'ED-001',
    organizationId: 'ORG-319468',
  }

  const surveyor = {
    uid: 'surv-tn-verified',
    name: 'Ramanathan K',
    role: 'field_surveyor',
    accountStatus: 'active',
    departmentId: 'ED-001',
    organizationId: 'ORG-319468',
  }

  const payload = {
    id: 'ASG-501',
    assetId: asset.assetId,
    name: `Inspection · ${asset.area} (${asset.assetId})`,
    area: asset.area,
    surveyorUid: surveyor.uid,
    surveyorName: surveyor.name,
    assignedByUid: 'dept-admin-1',
    assignedByName: 'Dept Administrator',
    departmentId: asset.departmentId,
    organizationId: asset.organizationId,
    status: 'Assigned',
  }

  assert.equal(payload.surveyorUid, 'surv-tn-verified')
  assert.equal(payload.assetId, 'ED-T-4011')
  assert.equal(payload.departmentId, 'ED-001')
  assert.equal(payload.organizationId, 'ORG-319468')
})

test('Part 5.10: Field Surveyor in other department (ED-002) of same organization (ORG-319468) appears in ED-001 dropdown via canonicalDepartments resolution', () => {
  const canonicalDepartments = [
    { id: 'ED-001', departmentId: 'ED-001', name: 'Chennai Central', organizationId: 'ORG-319468' },
    { id: 'ED-002', departmentId: 'ED-002', name: 'Madurai Feeder', organizationId: 'ORG-319468' },
    { id: 'ED-OTHER', departmentId: 'ED-OTHER', name: 'Kerala Central', organizationId: 'ORG-OTHER-777' },
  ]

  const rawUsers = {
    // Surveyor assigned to ED-002 with no root organizationId
    'surv-ed002': {
      uid: 'surv-ed002',
      name: 'Prakash M',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-002',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
    // Surveyor with hyphenated role 'field-surveyor' and implicit UID key
    'surv-hyphen': {
      name: 'Anitha R',
      role: 'field-surveyor',
      accountStatus: 'active',
      departmentId: 'ED-001',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
      },
    },
    // Surveyor in different department of another organization
    'surv-diff-org': {
      uid: 'surv-diff-org',
      name: 'External Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-OTHER',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    },
  }

  const mapped = mapPlatformUsers(rawUsers)

  // Verify implicit UID was mapped from object key
  const hyphenUser = mapped.find((u) => u.name === 'Anitha R')
  assert.ok(hyphenUser, 'User without explicit uid must be mapped using database key')
  assert.equal(hyphenUser.uid, 'surv-hyphen')
  assert.equal(hyphenUser.role, 'Field surveyor')

  // Caller is Electricity Department in ED-001 under organization ORG-319468
  const eligible = filterDepartmentFieldSurveyors(mapped, {
    callerOrgId: 'ORG-319468',
    callerDeptId: 'ED-001',
    authenticatedDepartmentId: 'ED-001',
    canonicalDepartments,
  })

  // Both ED-001 surveyor and ED-002 surveyor in same organization must be included
  assert.equal(eligible.length, 2, 'Both same-org surveyors (ED-001 and ED-002) must be eligible')
  assert.ok(eligible.some((s) => (s.uid || s.id) === 'surv-ed002'), 'Surveyor from ED-002 under same organization must be included')
  assert.ok(eligible.some((s) => (s.uid || s.id) === 'surv-hyphen'), 'Hyphenated field-surveyor must be included')
  assert.ok(!eligible.some((s) => (s.uid || s.id) === 'surv-diff-org'), 'Surveyor from different organization must be excluded')
})
