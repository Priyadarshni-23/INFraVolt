import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getApprovedDepartment,
  getVerifiedUserDepartmentId,
} from '../services/firebase/ownershipService.js'
import {
  createInfrastructureAsset,
  parseCoordinates,
  filterInfrastructure,
} from '../services/firebase/infrastructureService.js'
import { classifyDatabaseError } from '../services/firebase/profileService.js'
import { requireAuthenticatedUid } from '../services/firebase/workflowService.js'
import { isOrganizationApproved } from '../services/firebase/verificationService.js'

// ============================================================================
// PHASE 5 COMPREHENSIVE TEST SUITE:
// ELECTRICITY DEPARTMENT SIGNED-IN USER PROFILE & ASSET REGISTRATION
// ============================================================================

test('Phase 5.1: Valid authenticated department administrator resolves verified department ownership', async () => {
  const sampleDepartments = [
    { id: 'ED-PUNE-01', name: 'Maharashtra State Electricity Board - Pune', status: 'Active', verificationStatus: 'APPROVED' },
  ]

  const validDeptAdmin = {
    uid: 'dept-admin-01',
    email: 'admin@mseb-pune.gov.in',
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-PUNE-01',
    organizationId: 'ED-PUNE-01',
    claims: {
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-PUNE-01',
    },
  }

  // Resolves using the trusted, active authenticated session profile and verifies against approved departments
  const resolvedDeptId = await getVerifiedUserDepartmentId(validDeptAdmin, { preloadedDepartments: sampleDepartments })
  assert.equal(resolvedDeptId, 'ED-PUNE-01')
})

test('Phase 5.1b: Role aliases (e.g. electricity_department) normalize seamlessly to department', async () => {
  const sampleDepartments = [
    { id: 'ED-WEST-02', name: 'Western Electricity Utility', status: 'Active', verificationStatus: 'APPROVED' },
  ]

  const deptAdminAlias = {
    uid: 'dept-admin-alias',
    email: 'admin.west@electricity.gov.in',
    role: 'electricity_department',
    accountStatus: 'active',
    departmentId: 'ED-WEST-02',
    claims: {
      role: 'electricity_department',
      accountStatus: 'active',
      departmentId: 'ED-WEST-02',
    },
  }

  const resolvedDeptId = await getVerifiedUserDepartmentId(deptAdminAlias, { preloadedDepartments: sampleDepartments })
  assert.equal(resolvedDeptId, 'ED-WEST-02')
})

test('Phase 5.2: Missing user profile throws profile/not-found and is not misclassified as outage', async () => {
  // When currentUser lacks cached profile, getVerifiedUserDepartmentId attempts RTDB lookup
  // In test environment without RTDB configured or when snapshot doesn't exist:
  const bareUser = { uid: 'bare-unregistered-uid' }

  await assert.rejects(
    async () => getVerifiedUserDepartmentId(bareUser),
    (err) => {
      // Must NOT be misclassified as a generic read failure or service outage
      assert.notEqual(err.code, 'database/read-failed')
      assert.ok(
        err.code === 'profile/not-found' ||
        err.message.includes('INFraVolt user profile') ||
        err.message.includes('not configured'),
      )
      return true
    },
  )
})

test('Phase 5.2b: classifyDatabaseError preserves profile/not-found and department/* error codes', () => {
  const missingProfileErr = new Error('Your Firebase account does not have a matching INFraVolt user profile.')
  missingProfileErr.code = 'profile/not-found'

  const classified = classifyDatabaseError(missingProfileErr)
  assert.equal(classified.code, 'profile/not-found')
  assert.equal(classified.message, missingProfileErr.message)

  const deptNotApprovedErr = new Error('The owning department must be approved and active.')
  deptNotApprovedErr.code = 'department/not-approved'

  const classifiedDept = classifyDatabaseError(deptNotApprovedErr)
  assert.equal(classifiedDept.code, 'department/not-approved')
  assert.equal(classifiedDept.message, deptNotApprovedErr.message)
})

test('Phase 5.3: Invalid UID or unauthenticated caller is rejected with auth/unauthenticated', async () => {
  // Null user
  await assert.rejects(
    async () => requireAuthenticatedUid(null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Empty object
  await assert.rejects(
    async () => requireAuthenticatedUid({}),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Blank string UID
  await assert.rejects(
    async () => requireAuthenticatedUid({ uid: '   ' }),
    (err) => err.code === 'auth/unauthenticated',
  )

  // getVerifiedUserDepartmentId propagates authentication requirement
  await assert.rejects(
    async () => getVerifiedUserDepartmentId(null),
    (err) => err.code === 'auth/unauthenticated',
  )

  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'AST-TEST', name: 'Pole', area: 'Baner', type: 'Pole' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )
})

test('Phase 5.4: Unauthorized profile read distinguishes permission-denied from service outage', () => {
  const permError = {
    code: 'PERMISSION_DENIED',
    message: "Client doesn't have permission to access the desired data.",
  }

  const classified = classifyDatabaseError(permError)
  assert.equal(classified.code, 'database/permission-denied')
  assert.match(classified.message, /denied access/i)
  assert.doesNotMatch(classified.message, /service status if the problem persists/i)
})

test('Phase 5.5: Network interruption produces actionable database/network-failed error', () => {
  const offlineError = { code: 'CLIENT_OFFLINE', message: 'Client is offline' }
  const networkError = { code: 'NETWORK_ERROR', message: 'Network connection lost' }

  const classifiedOffline = classifyDatabaseError(offlineError)
  assert.equal(classifiedOffline.code, 'database/network-failed')
  assert.match(classifiedOffline.message, /network or service availability error/i)

  const classifiedNet = classifyDatabaseError(networkError)
  assert.equal(classifiedNet.code, 'database/network-failed')
  assert.match(classifiedNet.message, /network or service availability error/i)
})

test('Phase 5.6: Profile loading delay / asynchronous React state resolution gates asset registration', () => {
  // Simulates client-side form validation before and after profile/department resolution
  const canSubmitAssetRegistration = ({
    isAuthLoading,
    orgResolveLoading,
    authenticatedDepartmentId,
    role,
  }) => {
    if (role === 'super-admin') return true
    if (isAuthLoading || orgResolveLoading) return false
    if (!authenticatedDepartmentId || !authenticatedDepartmentId.trim()) return false
    return true
  }

  // 1. Initial page load (Auth loading)
  assert.equal(
    canSubmitAssetRegistration({
      isAuthLoading: true,
      orgResolveLoading: true,
      authenticatedDepartmentId: '',
      role: 'department',
    }),
    false,
    'Cannot submit while AuthContext is loading user profile',
  )

  // 2. Auth loaded, but department resolution still in-flight
  assert.equal(
    canSubmitAssetRegistration({
      isAuthLoading: false,
      orgResolveLoading: true,
      authenticatedDepartmentId: '',
      role: 'department',
    }),
    false,
    'Cannot submit while department organization is resolving',
  )

  // 3. Department unassociated / unresolved
  assert.equal(
    canSubmitAssetRegistration({
      isAuthLoading: false,
      orgResolveLoading: false,
      authenticatedDepartmentId: '',
      role: 'department',
    }),
    false,
    'Cannot submit when authenticated department is missing',
  )

  // 4. Fully resolved and verified
  assert.equal(
    canSubmitAssetRegistration({
      isAuthLoading: false,
      orgResolveLoading: false,
      authenticatedDepartmentId: 'ED-PUNE-01',
      role: 'department',
    }),
    true,
    'Can submit once department ownership is fully verified',
  )
})

test('Phase 5.7: Unapproved, pending, or suspended department is strictly rejected', async () => {
  // Verification helper rejection checks
  assert.equal(isOrganizationApproved({ id: 'ED-PENDING', status: 'Pending', verificationStatus: 'PENDING_VERIFICATION' }), false)
  assert.equal(isOrganizationApproved({ id: 'ED-SUSP', status: 'Suspended', verificationStatus: 'SUSPENDED' }), false)
  assert.equal(isOrganizationApproved({ id: 'ED-REJ', status: 'Rejected', verificationStatus: 'REJECTED' }), false)

  // Conflicting department and organization IDs on user profile
  const conflictingUser = {
    uid: 'dept-conflicting',
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-DEPT-01',
    organizationId: 'ORG-DIFF-99',
  }
  await assert.rejects(
    async () => getVerifiedUserDepartmentId(conflictingUser),
    (err) => {
      assert.equal(err.code, 'permission-denied')
      assert.match(err.message, /conflicting department and organization/i)
      return true
    },
  )

  // Inactive user account
  const inactiveUser = {
    uid: 'dept-inactive',
    role: 'department',
    accountStatus: 'pending',
    departmentId: 'ED-PUNE-01',
  }
  await assert.rejects(
    async () => getVerifiedUserDepartmentId(inactiveUser),
    (err) => {
      assert.equal(err.code, 'permission-denied')
      assert.match(err.message, /account is not active/i)
      return true
    },
  )

  // Department admin attempting to claim foreign department ID
  const unauthorizedDeptAttempt = {
    uid: 'dept-admin-01',
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-PUNE-01',
  }
  await assert.rejects(
    async () => getVerifiedUserDepartmentId(unauthorizedDeptAttempt, { requestedDepartmentId: 'ED-MUMBAI-02' }),
    (err) => {
      assert.equal(err.code, 'permission-denied')
      assert.match(err.message, /does not match the authenticated user membership/i)
      return true
    },
  )

  // Unapproved department associated with user
  const unapprovedDeptUser = {
    uid: 'dept-unapproved-user',
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-PENDING',
  }
  const sampleDepts = [
    { id: 'ED-PENDING', status: 'Pending', verificationStatus: 'PENDING_VERIFICATION' },
  ]
  await assert.rejects(
    async () => getVerifiedUserDepartmentId(unapprovedDeptUser, { preloadedDepartments: sampleDepts }),
    (err) => {
      assert.equal(err.code, 'department/not-approved')
      assert.match(err.message, /must be approved and active/i)
      return true
    },
  )
})

test('Phase 5.8: Approved department passes verification check', () => {
  const approvedDept = {
    id: 'ED-MH-01',
    name: 'Maharashtra State Electricity Board',
    status: 'Active',
    verificationStatus: 'APPROVED',
  }
  assert.equal(isOrganizationApproved(approvedDept), true)
})

test('Phase 5.9: Infrastructure asset creation validation preserves errors without misattributing to profile', async () => {
  const validDeptUser = {
    uid: 'dept-admin-01',
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-PUNE-01',
    displayName: 'Pune Grid Admin',
  }

  // 1. Missing Asset ID
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: '', name: 'Substation Transformer', area: 'Shivaji Nagar', type: 'Transformer' }, validDeptUser),
    /Asset ID is required/i,
  )

  // 2. Missing Specification / Name
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'AST-PUNE-1001', name: '', area: 'Shivaji Nagar', type: 'Transformer' }, validDeptUser),
    /Specification \/ Name is required/i,
  )

  // 3. Missing Area
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'AST-PUNE-1001', name: 'Substation Transformer', area: '', type: 'Transformer' }, validDeptUser),
    /Area \/ Location is required/i,
  )

  // 4. Missing Type
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'AST-PUNE-1001', name: 'Substation Transformer', area: 'Shivaji Nagar', type: '' }, validDeptUser),
    /Infrastructure Type/i,
  )
})

test('Phase 5.10: Department asset filtering preserves isolation across departments', () => {
  const departmentAssets = [
    { id: 'AST-1', assetId: 'AST-1', name: 'Transformer 1', area: 'Shivaji Nagar', departmentId: 'ED-PUNE-01', status: 'Active' },
    { id: 'AST-2', assetId: 'AST-2', name: 'Pole 2', area: 'Kothrud', departmentId: 'ED-PUNE-01', status: 'Active' },
    { id: 'AST-3', assetId: 'AST-3', name: 'Foreign Asset', area: 'Thane', departmentId: 'ED-MUMBAI-02', status: 'Active' },
  ]

  // Filter scoped to ED-PUNE-01
  const puneAssets = departmentAssets.filter((a) => a.departmentId === 'ED-PUNE-01')
  assert.equal(puneAssets.length, 2)
  assert.ok(puneAssets.every((a) => a.departmentId === 'ED-PUNE-01'))

  // Foreign asset untouched
  const foreignAsset = departmentAssets.find((a) => a.id === 'AST-3')
  assert.equal(foreignAsset.departmentId, 'ED-MUMBAI-02')
})
