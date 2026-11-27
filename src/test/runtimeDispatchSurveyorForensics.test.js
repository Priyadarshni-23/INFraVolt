import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  mapPlatformUsers,
} from '../services/firebase/profileService.js'

const rulesPath = fs.existsSync(path.resolve('database.rules.json'))
  ? path.resolve('database.rules.json')
  : path.resolve('INFraVolt/database.rules.json')
const rulesContent = fs.readFileSync(rulesPath, 'utf8')

function evaluateUsersReadRule(rulesContent, { auth, rootData, query }) {
  const root = {
    child(p) {
      const parts = p.split('/')
      let cur = rootData
      for (const part of parts) {
        cur = cur && typeof cur === 'object' ? cur[part] : undefined
      }
      return {
        child(subPath) {
          return root.child(`${p}/${subPath}`)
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
  const evaluator = new Function('auth', 'root', 'query', `return Boolean(${readRuleStr})`)
  return evaluator(auth, root, query || {})
}

// Mirroring PortalWorkspace logic
function computeTargetParam({ user, claims, resolvedOrganization, authenticatedDepartmentId }) {
  const userDeptId = (user?.departmentId || claims?.departmentId || '').trim()
  const userOrgId = (user?.organizationId || resolvedOrganization?.id || claims?.organizationId || '').trim()

  const targetParam = {}
  if (userDeptId && !userDeptId.startsWith('ORG-')) {
    targetParam.departmentId = userDeptId
  }
  if (userOrgId) {
    targetParam.organizationId = userOrgId
  }
  if (!targetParam.departmentId && !targetParam.organizationId && authenticatedDepartmentId) {
    if (authenticatedDepartmentId.startsWith('ORG-')) {
      targetParam.organizationId = authenticatedDepartmentId
    } else {
      targetParam.departmentId = authenticatedDepartmentId
    }
  }
  return { userDeptId, userOrgId, targetParam }
}

function computeCallerIds({ user, claims, resolvedOrganization, authenticatedDepartmentId }) {
  const callerOrgId = (
    user?.organizationId ||
    resolvedOrganization?.id ||
    claims?.organizationId ||
    (user?.departmentId?.startsWith('ORG-') ? user.departmentId : '') ||
    (authenticatedDepartmentId?.startsWith('ORG-') ? authenticatedDepartmentId : '')
  ).trim()

  const callerDeptId = (
    (user?.departmentId && !user.departmentId.startsWith('ORG-') ? user.departmentId : '') ||
    (claims?.departmentId && !claims.departmentId.startsWith('ORG-') ? claims.departmentId : '') ||
    (authenticatedDepartmentId && !authenticatedDepartmentId.startsWith('ORG-') ? authenticatedDepartmentId : '')
  ).trim()

  return { callerOrgId, callerDeptId }
}

function filterDepartmentFieldSurveyors(canonicalUsers, {
  isSuperAdmin = false,
  authenticatedDepartmentId = '',
  user = null,
  claims = null,
  resolvedOrganization = null,
} = {}) {
  const { callerOrgId, callerDeptId } = computeCallerIds({ user, claims, resolvedOrganization, authenticatedDepartmentId })

  return canonicalUsers.filter((u) => {
    const rawRole = (u.rawRole || '').toLowerCase().replace(/[\s-]/g, '_')
    const roleStr = (u.role || '').toLowerCase().replace(/[\s-]/g, '_')
    const isSurveyor = rawRole === 'field_surveyor' || rawRole === 'surveyor' ||
                       roleStr === 'field_surveyor' || roleStr === 'surveyor'

    const rawStatus = (u.rawStatus || '').toLowerCase()
    const accountStatus = (u.accountStatus || '').toLowerCase()
    const status = (u.status || '').toLowerCase()
    const isActive = (accountStatus === 'active' || rawStatus === 'active' || status === 'active' || accountStatus === 'approved' || status === 'approved') &&
                     accountStatus !== 'suspended' && status !== 'suspended' && rawStatus !== 'suspended' &&
                     accountStatus !== 'rejected' && status !== 'rejected' && rawStatus !== 'rejected' &&
                     accountStatus !== 'pending' && status !== 'pending' && rawStatus !== 'pending'

    const isStatusApproved = (val) => {
      if (!val) return false
      const s = String(val).trim().toUpperCase()
      return s === 'VERIFIED' || s === 'APPROVED' || s === 'ACTIVE'
    }

    const idStatus = u.verification?.identityStatus || u.identityStatus
    const empStatus = u.verification?.employmentStatus || u.employmentStatus

    const hasApprovedIdentity = isStatusApproved(idStatus) || u.identityVerified === true
    const hasApprovedEmployment = isStatusApproved(empStatus) || u.employmentVerified === true
    const isVerificationValid = hasApprovedIdentity && hasApprovedEmployment

    const surveyorOrgId = (
      u.organizationId ||
      u.verification?.organizationId ||
      (u.departmentId?.startsWith('ORG-') ? u.departmentId : '') ||
      ''
    ).trim()
    const surveyorDeptId = (
      (u.departmentId && !u.departmentId.startsWith('ORG-') ? u.departmentId : '') ||
      (u.verification?.departmentId && !u.verification?.departmentId?.startsWith('ORG-') ? u.verification.departmentId : '') ||
      ''
    ).trim()

    const crossOrgMismatch = Boolean(!isSuperAdmin && callerOrgId && surveyorOrgId && surveyorOrgId !== callerOrgId)

    const matchesOrg = Boolean(callerOrgId) && (
      surveyorOrgId === callerOrgId ||
      (u.department && (u.department === resolvedOrganization?.name || u.department === callerOrgId))
    )

    const matchesDeptId = Boolean(callerDeptId) && (
      surveyorDeptId === callerDeptId ||
      (u.department && u.department === callerDeptId)
    )

    const matchesDept = isSuperAdmin || (Boolean(callerOrgId || callerDeptId) && (matchesOrg || matchesDeptId))

    return isSurveyor && isActive && isVerificationValid && !crossOrgMismatch && matchesDept
  })
}

// Simulated subscribeDepartmentUsers with error tracking
function simulateSubscribeDepartmentUsers(departmentOrOrgId, { dbData, authUid }) {
  let deptTarget = (typeof departmentOrOrgId === 'object'
    ? (departmentOrOrgId.departmentId || '')
    : (!String(departmentOrOrgId || '').startsWith('ORG-') ? String(departmentOrOrgId || '') : '')
  ).trim()

  let orgTarget = (typeof departmentOrOrgId === 'object'
    ? (departmentOrOrgId.organizationId || '')
    : (String(departmentOrOrgId || '').startsWith('ORG-') ? String(departmentOrOrgId || '') : '')
  ).trim()

  if (deptTarget.startsWith('ORG-')) {
    if (!orgTarget) orgTarget = deptTarget
    deptTarget = ''
  }

  const results = {
    deptTarget,
    orgTarget,
    qDeptExecuted: Boolean(deptTarget),
    qOrgExecuted: Boolean(orgTarget),
    qDeptAllowed: false,
    qOrgAllowed: false,
    qDeptCount: 0,
    qOrgCount: 0,
    qDeptError: null,
    qOrgError: null,
    emittedUsers: [],
    finalPortalError: null,
  }

  let deptUsersMap = new Map()
  let orgUsersMap = new Map()

  // Execute qDept simulation
  if (deptTarget) {
    const isAllowed = evaluateUsersReadRule(rulesContent, {
      auth: { uid: authUid },
      rootData: dbData,
      query: { orderByChild: 'departmentId', equalTo: deptTarget },
    })
    results.qDeptAllowed = isAllowed
    if (isAllowed) {
      const matching = Object.values(dbData.users || {}).filter(u => u.departmentId === deptTarget)
      results.qDeptCount = matching.length
      const list = mapPlatformUsers(Object.fromEntries(matching.map(u => [u.uid, u])))
      for (const u of list) deptUsersMap.set(u.uid, u)
    } else {
      results.qDeptError = new Error('Permission denied on departmentId query')
    }
  }

  // Execute qOrg simulation
  if (orgTarget) {
    const isAllowed = evaluateUsersReadRule(rulesContent, {
      auth: { uid: authUid },
      rootData: dbData,
      query: { orderByChild: 'organizationId', equalTo: orgTarget },
    })
    results.qOrgAllowed = isAllowed
    if (isAllowed) {
      const matching = Object.values(dbData.users || {}).filter(u => u.organizationId === orgTarget)
      results.qOrgCount = matching.length
      const list = mapPlatformUsers(Object.fromEntries(matching.map(u => [u.uid, u])))
      for (const u of list) orgUsersMap.set(u.uid, u)
    } else {
      results.qOrgError = new Error('Permission denied on organizationId query')
    }
  }

  // Combine results
  const combined = new Map()
  for (const [uid, user] of deptUsersMap.entries()) combined.set(uid, user)
  for (const [uid, user] of orgUsersMap.entries()) {
    if (combined.has(uid)) combined.set(uid, { ...combined.get(uid), ...user })
    else combined.set(uid, user)
  }
  results.emittedUsers = Array.from(combined.values())

  // Check how PortalWorkspace handles callback and error
  // If qOrg errors and qDept succeeds:
  let portalError = null
  if (results.qOrgError) portalError = results.qOrgError
  if (results.qDeptError) portalError = results.qDeptError
  // If qDept succeeds, PortalWorkspace callback resets error to null!
  if (results.qDeptAllowed) portalError = null

  results.finalPortalError = portalError
  return results
}

// ============================================================================
// TESTS FOR ALL 12 INVESTIGATION POINTS
// ============================================================================

test('Investigate Points 2-9: Runtime Query Execution, Rule Denial, and Error Swallowing', () => {
  // Confirmed Field Surveyor from prompt
  const knownSurveyor = {
    uid: 'surveyor-uid-1',
    name: 'Verified Surveyor',
    role: 'field_surveyor',
    accountStatus: 'active',
    status: 'Active',
    organizationId: 'ORG-319468',
    departmentId: 'ED-001',
    verification: {
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
      organizationId: 'ORG-319468',
      departmentId: 'ED-001',
    },
  }

  // CASE 1: Caller user record in RTDB has departmentId: 'ED-001' but NO organizationId property
  const dbDataCase1 = {
    users: {
      'caller-ed-001': {
        uid: 'caller-ed-001',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-001',
        // Note: organizationId child is missing in RTDB
      },
      'surveyor-uid-1': knownSurveyor,
    },
  }

  // Caller context in React
  const callerContext1 = {
    user: null,
    claims: { departmentId: 'ED-001', role: 'department' },
    resolvedOrganization: { id: 'ORG-319468', name: 'Tamil Nadu State Board' },
    authenticatedDepartmentId: 'ED-001',
  }

  const { targetParam: targetParam1 } = computeTargetParam(callerContext1)
  console.log('Case 1 targetParam:', targetParam1)
  assert.equal(targetParam1.departmentId, 'ED-001')
  assert.equal(targetParam1.organizationId, 'ORG-319468')

  const simResult1 = simulateSubscribeDepartmentUsers(targetParam1, {
    dbData: dbDataCase1,
    authUid: 'caller-ed-001',
  })

  console.log('Case 1 Simulation Results:')
  console.log('  qDept executed:', simResult1.qDeptExecuted, 'allowed:', simResult1.qDeptAllowed, 'count:', simResult1.qDeptCount)
  console.log('  qOrg executed:', simResult1.qOrgExecuted, 'allowed:', simResult1.qOrgAllowed, 'count:', simResult1.qOrgCount)
  console.log('  qOrg error:', simResult1.qOrgError?.message)
  console.log('  finalPortalError (swallowed by qDept success):', simResult1.finalPortalError)
  console.log('  emittedUsers count:', simResult1.emittedUsers.length)

  // In this case: qDept succeeded (because caller profile has departmentId: ED-001, and surveyor also has departmentId: ED-001)
  assert.equal(simResult1.qDeptAllowed, true)
  assert.equal(simResult1.qOrgAllowed, false, 'qOrg was denied because caller in RTDB lacks organizationId child')
  assert.equal(simResult1.finalPortalError, null, 'Error was swallowed by qDept onUsers callback')
})

test('Investigate Point 8: Caller has departmentId=ED-001, but resolvedOrganization.id resolves to ED-001 instead of ORG-319468', () => {
  const knownSurveyor = {
    uid: 'surveyor-uid-1',
    role: 'field_surveyor',
    accountStatus: 'active',
    organizationId: 'ORG-319468',
    departmentId: 'ED-001',
    verification: {
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
    },
  }
  const mapped = mapPlatformUsers({ 'surveyor-uid-1': knownSurveyor })

  // If fetchUserApprovedOrganization resolved the department as organization (org.id = 'ED-001')
  const { callerOrgId, callerDeptId } = computeCallerIds({
    claims: { departmentId: 'ED-001' },
    resolvedOrganization: { id: 'ED-001' },
    authenticatedDepartmentId: 'ED-001',
  })

  console.log('Caller IDs when resolvedOrganization is department ID:')
  console.log('  callerOrgId:', callerOrgId)
  console.log('  callerDeptId:', callerDeptId)

  const eligible = filterDepartmentFieldSurveyors(mapped, {
    claims: { departmentId: 'ED-001' },
    resolvedOrganization: { id: 'ED-001' },
    authenticatedDepartmentId: 'ED-001',
  })

  console.log('  Eligible surveyors count:', eligible.length)
  assert.equal(eligible.length, 0, 'Cross-org check rejects surveyor because callerOrgId (ED-001) !== surveyorOrgId (ORG-319468)')
})

test('Investigate Point 8 (Alternative): Surveyor profile in RTDB was registered with departmentId: ORG-319468 by verificationService', () => {
  // As seen in verificationService.js line 1231:
  // When Super Admin approves a surveyor, verificationService writes:
  // organizationId: targetOrgId (ORG-319468)
  // departmentId: targetOrgId (ORG-319468)
  const surveyorApprovedByVerificationService = {
    uid: 'surveyor-uid-1',
    role: 'field_surveyor',
    accountStatus: 'active',
    organizationId: 'ORG-319468',
    departmentId: 'ORG-319468', // departmentId was set to orgId by verificationService!
    verification: {
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
      organizationId: 'ORG-319468',
    },
  }
  const mapped = mapPlatformUsers({ 'surveyor-uid-1': surveyorApprovedByVerificationService })

  // Caller is in department ED-001
  const dbData = {
    users: {
      'caller-ed-001': {
        uid: 'caller-ed-001',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-001',
      },
      'surveyor-uid-1': surveyorApprovedByVerificationService,
    },
  }

  // qDept queries departmentId == 'ED-001'
  const targetParam = { departmentId: 'ED-001', organizationId: 'ORG-319468' }
  const sim = simulateSubscribeDepartmentUsers(targetParam, {
    dbData,
    authUid: 'caller-ed-001',
  })

  console.log('Simulation when surveyor has departmentId: ORG-319468 in RTDB:')
  console.log('  qDept count (surveyor has dept=ORG-319468, caller queries ED-001):', sim.qDeptCount)
  console.log('  qOrg allowed (caller lacks organizationId in RTDB):', sim.qOrgAllowed)
  console.log('  emittedUsers count:', sim.emittedUsers.length)

  const surveyorMatches = sim.emittedUsers.filter(u => (u.rawRole || u.role || '').toLowerCase().includes('surveyor'))
  assert.equal(surveyorMatches.length, 0, 'Surveyor was NOT found by qDept because departmentId in RTDB was ORG-319468')
  assert.equal(sim.qOrgAllowed, false, 'qOrg was blocked by security rules')
  assert.equal(surveyorMatches.length, 0, 'ZERO surveyors returned from database!')
})
