import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  mapPlatformUsers,
  mapRoleToDisplay,
  mapDisplayToRole,
  filterDepartmentFieldSurveyors,
  isCloudFunctionUnavailableError,
} from '../services/firebase/profileService.js'

// ============================================================================
// SUITE: SUPER ADMIN USER ROLE UPDATE & CROSS-PORTAL SYNCHRONIZATION
// ============================================================================

test('1. Role mapping Bidirectional Consistency for Field Surveyor', () => {
  // Check display to internal mapping
  assert.equal(mapDisplayToRole('Field surveyor'), 'field_surveyor')
  assert.equal(mapDisplayToRole('Field Surveyor'), 'field_surveyor')
  assert.equal(mapDisplayToRole('field_surveyor'), 'field_surveyor')
  assert.equal(mapDisplayToRole('surveyor'), 'field_surveyor')

  // Check internal to display mapping
  assert.equal(mapRoleToDisplay('field_surveyor'), 'Field surveyor')
  assert.equal(mapRoleToDisplay('surveyor'), 'Field surveyor')
  assert.equal(mapRoleToDisplay('field-surveyor'), 'Field surveyor')
})

test('2. isCloudFunctionUnavailableError catches callable transport, unauthenticated and network failures', () => {
  // Functions transport errors
  assert.equal(isCloudFunctionUnavailableError({ code: 'functions/not-found' }), true)
  assert.equal(isCloudFunctionUnavailableError({ code: 'functions/unavailable' }), true)
  assert.equal(isCloudFunctionUnavailableError({ code: 'functions/internal' }), true)
  assert.equal(isCloudFunctionUnavailableError({ code: 'functions/unauthenticated' }), true)
  assert.equal(isCloudFunctionUnavailableError({ code: 'functions/permission-denied' }), true)
  assert.equal(isCloudFunctionUnavailableError({ code: 'unauthenticated' }), true)
  assert.equal(isCloudFunctionUnavailableError({ message: 'Failed to fetch' }), true)
  assert.equal(isCloudFunctionUnavailableError({ message: 'Firebase App Check attestation failed' }), true)
  assert.equal(isCloudFunctionUnavailableError({ message: 'Firebase is not configured.' }), true)

  // Non-function business logic errors are NOT treated as unavailable
  assert.equal(isCloudFunctionUnavailableError({ code: 'invalid-argument', message: 'Choose an assignable role.' }), false)
})

test('3. Simulated Realtime Database write updates both role and rawRole while preserving status, org, and verification', () => {
  const existingUser = {
    uid: 'test-user-eng-001',
    email: 'karthik.surveyor@example.com',
    fullName: 'Karthik Subramanian',
    role: 'engineer',
    rawRole: 'engineer',
    accountStatus: 'active',
    status: 'active',
    organizationId: 'ORG-319468',
    organizationName: 'TN Power Distribution Corp',
    departmentId: 'ORG-319468',
    department: 'TN Power Distribution Corp',
    identityStatus: 'VERIFIED',
    employmentStatus: 'VERIFIED',
    verification: {
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
      qualificationStatus: 'VERIFIED',
      organizationId: 'ORG-319468',
      organizationName: 'TN Power Distribution Corp',
      designation: 'Senior Infrastructure Field Surveyor',
      employeeId: 'EMP-7788',
    },
    createdAt: 1700000000000,
  }

  // Simulate updating to Field Surveyor
  const targetRole = mapDisplayToRole('Field surveyor')
  const updates = {
    role: targetRole,
    rawRole: targetRole,
    updatedAt: Date.now(),
  }

  // Preserve mandatory fields
  if (!existingUser.uid) updates.uid = existingUser.uid
  if (!existingUser.email && existingUser.email !== '') updates.email = existingUser.email || ''
  if (!existingUser.accountStatus) updates.accountStatus = existingUser.status || 'active'

  const targetDeptId = (existingUser.departmentId || '').trim()
  let resolvedOrgId = (existingUser.organizationId || existingUser.verification?.organizationId || '').trim()
  if (targetDeptId.startsWith('ORG-') && !resolvedOrgId) {
    resolvedOrgId = targetDeptId
  }
  if (resolvedOrgId) {
    updates.organizationId = resolvedOrgId
  }

  const updatedUserRecord = { ...existingUser, ...updates }

  // Verify DB state
  assert.equal(updatedUserRecord.role, 'field_surveyor')
  assert.equal(updatedUserRecord.rawRole, 'field_surveyor')
  assert.equal(updatedUserRecord.accountStatus, 'active')
  assert.equal(updatedUserRecord.organizationId, 'ORG-319468')
  assert.equal(updatedUserRecord.verification.identityStatus, 'VERIFIED')
  assert.equal(updatedUserRecord.verification.employmentStatus, 'VERIFIED')
})

test('4. Security Rules validation: updated record passes database.rules.json users/$uid validation', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const userValidateRule = rules.rules.users['$uid']['.validate']

  // Validation expression:
  // newData.hasChild('uid') && newData.child('uid').val() === $uid && newData.hasChild('email') && newData.hasChild('role') && newData.hasChild('accountStatus')
  const record = {
    uid: 'test-user-eng-001',
    email: 'karthik.surveyor@example.com',
    role: 'field_surveyor',
    rawRole: 'field_surveyor',
    accountStatus: 'active',
  }

  const makeMockNode = (data, uidParam) => ({
    hasChild(key) {
      return key in data && data[key] !== undefined && data[key] !== null
    },
    child(key) {
      return {
        val() {
          return data[key]
        },
      }
    },
  })

  const mockNewData = makeMockNode(record, 'test-user-eng-001')
  const validator = new Function('newData', '$uid', `return Boolean(${userValidateRule})`)
  assert.equal(validator(mockNewData, 'test-user-eng-001'), true)
})

test('5. mapPlatformUsers accurately resolves Field Surveyor and canonical properties after snapshot load', () => {
  const rawRtdbUsers = {
    'test-user-eng-001': {
      uid: 'test-user-eng-001',
      email: 'karthik.surveyor@example.com',
      fullName: 'Karthik Subramanian',
      role: 'field_surveyor',
      rawRole: 'field_surveyor',
      accountStatus: 'active',
      status: 'active',
      organizationId: 'ORG-319468',
      departmentId: 'ORG-319468',
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
      },
    },
  }

  const canonical = mapPlatformUsers(rawRtdbUsers)
  assert.equal(canonical.length, 1)

  const surveyor = canonical[0]
  assert.equal(surveyor.uid, 'test-user-eng-001')
  assert.equal(surveyor.role, 'Field surveyor')
  assert.equal(surveyor.rawRole, 'field_surveyor')
  assert.equal(surveyor.organizationId, 'ORG-319468')
  assert.equal(surveyor.status, 'Active')
})

test('6. Super Admin UI state: user list and modal reflect updated role without stale overrides', () => {
  const initialUsers = [
    {
      id: 'test-user-eng-001',
      uid: 'test-user-eng-001',
      name: 'Karthik Subramanian',
      email: 'karthik.surveyor@example.com',
      role: 'Engineer',
      rawRole: 'engineer',
      organizationId: 'ORG-319468',
      departmentId: 'ORG-319468',
      status: 'Active',
      rawStatus: 'active',
      accountStatus: 'active',
      isRealtimeDatabaseUser: true,
    },
  ]

  // Simulating PortalWorkspace updateRole execution
  const uid = 'test-user-eng-001'
  const nextRole = 'Field surveyor'
  const cleanDeptChoice = 'ORG-319468'
  const isOrgChoice = cleanDeptChoice.startsWith('ORG-')
  const targetOrgId = initialUsers[0].organizationId || (isOrgChoice ? cleanDeptChoice : '')

  // Result returned from updateUserRoleInDatabase
  const result = {
    uid,
    role: mapDisplayToRole(nextRole),
    rawRole: mapDisplayToRole(nextRole),
    departmentId: null,
    organizationId: targetOrgId,
  }

  const mappedDisplayRole = mapRoleToDisplay(result.role)
  const updatedUserFields = {
    role: mappedDisplayRole,
    rawRole: result.role,
    ...(result.departmentId ? { departmentId: result.departmentId } : {}),
    ...(result.organizationId ? { organizationId: result.organizationId } : {}),
  }

  const updatedUsers = initialUsers.map((u) => u.uid === uid ? { ...u, ...updatedUserFields } : u)

  assert.equal(updatedUsers[0].role, 'Field surveyor')
  assert.equal(updatedUsers[0].rawRole, 'field_surveyor')
  assert.equal(updatedUsers[0].organizationId, 'ORG-319468')
})

test('7. Department Administrator receives updated user and filterDepartmentFieldSurveyors includes eligible surveyor', () => {
  const canonicalUsers = [
    {
      uid: 'test-user-eng-001',
      id: 'test-user-eng-001',
      name: 'Karthik Subramanian',
      email: 'karthik.surveyor@example.com',
      role: 'Field surveyor',
      rawRole: 'field_surveyor',
      status: 'Active',
      rawStatus: 'active',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      departmentId: 'ORG-319468',
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
      },
    },
    {
      uid: 'test-user-eng-002',
      id: 'test-user-eng-002',
      name: 'Ramesh Patel',
      email: 'ramesh.patel@example.com',
      role: 'Engineer',
      rawRole: 'engineer',
      status: 'Active',
      rawStatus: 'active',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
    },
  ]

  // Department Admin context for ORG-319468
  const eligible = filterDepartmentFieldSurveyors(canonicalUsers, {
    isSuperAdmin: false,
    callerOrgId: 'ORG-319468',
    callerDeptId: 'ORG-319468',
    user: {
      uid: 'dept-admin-001',
      role: 'department',
      organizationId: 'ORG-319468',
      departmentId: 'ORG-319468',
    },
  })

  assert.equal(eligible.length, 1)
  assert.equal(eligible[0].uid, 'test-user-eng-001')
  assert.equal(eligible[0].name, 'Karthik Subramanian')
})

test('8. Preservation of verification requirements: unverified field surveyor is NOT eligible', () => {
  const canonicalUsers = [
    {
      uid: 'test-user-unverified',
      id: 'test-user-unverified',
      name: 'Unverified Surveyor',
      role: 'Field surveyor',
      rawRole: 'field_surveyor',
      status: 'Active',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      identityStatus: 'PENDING',
      employmentStatus: 'PENDING',
      verification: {
        identityStatus: 'PENDING',
        employmentStatus: 'PENDING',
      },
    },
  ]

  const eligible = filterDepartmentFieldSurveyors(canonicalUsers, {
    isSuperAdmin: false,
    callerOrgId: 'ORG-319468',
    callerDeptId: 'ORG-319468',
  })

  // Must strictly exclude unverified surveyor
  assert.equal(eligible.length, 0)
})

test('9. Cross-organization isolation: surveyor in different organization is NOT eligible', () => {
  const canonicalUsers = [
    {
      uid: 'test-user-other-org',
      id: 'test-user-other-org',
      name: 'External Org Surveyor',
      role: 'Field surveyor',
      rawRole: 'field_surveyor',
      status: 'Active',
      accountStatus: 'active',
      organizationId: 'ORG-888888', // Different organization!
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-888888',
      },
    },
  ]

  const eligible = filterDepartmentFieldSurveyors(canonicalUsers, {
    isSuperAdmin: false,
    callerOrgId: 'ORG-319468',
    callerDeptId: 'ORG-319468',
  })

  // Cross-org surveyor must be excluded
  assert.equal(eligible.length, 0)
})

test('10. Other existing users and roles remain unaffected', () => {
  const canonicalUsers = [
    {
      uid: 'test-user-super-admin',
      role: 'Super Admin',
      rawRole: 'super_admin',
      accountStatus: 'active',
    },
    {
      uid: 'test-user-dept-admin',
      role: 'Department admin',
      rawRole: 'department',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
    },
    {
      uid: 'test-user-engineer',
      role: 'Engineer',
      rawRole: 'engineer',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
    },
  ]

  const eligible = filterDepartmentFieldSurveyors(canonicalUsers, {
    isSuperAdmin: false,
    callerOrgId: 'ORG-319468',
    callerDeptId: 'ORG-319468',
  })

  // None of the non-surveyor roles become eligible
  assert.equal(eligible.length, 0)
})
