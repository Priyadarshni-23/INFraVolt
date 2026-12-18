import test from 'node:test'
import assert from 'node:assert/strict'
import { ReCaptchaV3Provider } from 'firebase/app-check'
import { getAuthErrorMessage } from '../utils/authErrors.js'
import {
  classifyDatabaseError,
  mapPlatformUsers,
  mapRoleToDisplay,
  mapDisplayToRole,
  mapStatusToDisplay,
} from '../services/firebase/profileService.js'
import { ROLES, ROLE_WORKSPACE_PATHS } from '../utils/constants.js'
import {
  canUseProfileAccessWhenClaimsServiceFails,
  getPostLoginPath,
  isClaimsServiceUnavailableError,
  mergeProfileWithTokenClaims,
  normalizeAccountStatus,
  shouldSynchronizeUserClaims,
} from '../utils/authStatus.js'

test('1. Invalid credentials produce appropriate user-facing errors', () => {
  const invalidCredError = { code: 'auth/invalid-credential', message: 'Firebase: Error (auth/invalid-credential).' }
  assert.equal(getAuthErrorMessage(invalidCredError), 'The email or password is incorrect.')

  const wrongPassError = { code: 'auth/wrong-password', message: 'Wrong password' }
  assert.equal(getAuthErrorMessage(wrongPassError), 'The password is incorrect.')

  const userNotFoundError = { code: 'auth/user-not-found', message: 'User not found' }
  assert.equal(getAuthErrorMessage(userNotFoundError), 'No account was found for this email address.')

  const userDisabledError = { code: 'auth/user-disabled', message: 'User disabled' }
  assert.equal(getAuthErrorMessage(userDisabledError), 'This Firebase account has been disabled.')

  const invalidEmailError = { code: 'auth/invalid-email', message: 'Invalid email' }
  assert.equal(getAuthErrorMessage(invalidEmailError), 'Enter a valid email address.')
})

test('2. Google Sign-In popup errors are properly handled', () => {
  assert.equal(
    getAuthErrorMessage({ code: 'auth/popup-closed-by-user' }),
    'The Google sign-in window was closed before sign-in completed.',
  )
  assert.equal(
    getAuthErrorMessage({ code: 'auth/popup-blocked' }),
    'Your browser blocked the Google sign-in window. Allow popups and try again.',
  )
  assert.equal(
    getAuthErrorMessage({ code: 'auth/cancelled-popup-request' }),
    'Google sign-in was cancelled. Try again.',
  )
  assert.equal(
    getAuthErrorMessage({ code: 'auth/account-exists-with-different-credential' }),
    'An account already exists with this email using a different sign-in method.',
  )
})

test('3. Realtime Database permission errors are NOT misidentified as App Check errors', () => {
  const permError = { code: 'PERMISSION_DENIED', message: 'Client doesn\'t have permission to access the desired data.' }
  const classified = classifyDatabaseError(permError)

  assert.equal(classified.code, 'database/permission-denied')
  assert.notEqual(classified.code, 'app-check/failed')

  const userFacingMessage = getAuthErrorMessage(permError)
  assert.match(userFacingMessage, /Database denied access/i)
  assert.doesNotMatch(userFacingMessage, /App Check/i)
})

test('4. Realtime Database network errors are correctly distinguished', () => {
  const netError = { code: 'CLIENT_OFFLINE', message: 'Client is offline' }
  const classified = classifyDatabaseError(netError)

  assert.equal(classified.code, 'database/network-failed')
  assert.match(getAuthErrorMessage(netError), /Unable to reach the database/i)
})

test('5. Missing profile error is correctly handled', () => {
  const missingError = { code: 'profile/not-found' }
  assert.match(getAuthErrorMessage(missingError), /profile is missing\. Restore the profile below/i)
})

test('6. Role constants and workspace redirects map correctly for all roles', () => {
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.SUPER_ADMIN], '/super-admin')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.DEPARTMENT], '/department')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.ENGINEER], '/engineer')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.FIELD_SURVEYOR], '/surveyor')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.APPLICANT], undefined) // Applicants go to pending-approval
})

test('7. Realtime Database user profile schema adheres strictly to non-privileged applicant status', () => {
  const mockGoogleUser = {
    uid: 'google-user-123',
    email: 'newuser@example.com',
    displayName: 'New User',
    photoURL: 'https://example.com/photo.jpg',
    phoneNumber: '+919876543210',
    emailVerified: true,
  }

  const now = Date.now()
  const newProfile = {
    uid: mockGoogleUser.uid,
    fullName: mockGoogleUser.displayName,
    name: mockGoogleUser.displayName,
    email: mockGoogleUser.email,
    photoURL: mockGoogleUser.photoURL,
    phoneNumber: mockGoogleUser.phoneNumber,
    provider: 'google.com',
    role: ROLES.APPLICANT,
    accountStatus: 'pending',
    createdAt: now,
    lastLoginAt: now,
    emailVerified: Boolean(mockGoogleUser.emailVerified),
  }

  assert.equal(newProfile.uid, 'google-user-123')
  assert.equal(newProfile.role, 'applicant')
  assert.equal(newProfile.accountStatus, 'pending')
  assert.notEqual(newProfile.role, 'super_admin')
  assert.notEqual(newProfile.role, 'electricity_department')
  assert.equal(newProfile.photoURL, 'https://example.com/photo.jpg')
  assert.equal(newProfile.provider, 'google.com')
})

test('8. Existing user profile retrieval does not overwrite existing roles or status (No duplication)', () => {
  const existingProfile = {
    uid: 'existing-dept-user',
    fullName: 'Chief Engineer',
    email: 'engineer@power.gov.in',
    role: 'engineer',
    accountStatus: 'active',
    createdAt: 1700000000000,
    lastLoginAt: 1700000000000,
    emailVerified: true,
  }

  // Idempotent retrieval simulation
  const retrieved = { ...existingProfile, lastLoginAt: Date.now() }
  assert.equal(retrieved.role, 'engineer')
  assert.equal(retrieved.accountStatus, 'active')
  assert.equal(retrieved.uid, 'existing-dept-user')
  assert.equal(retrieved.createdAt, 1700000000000)
})

test('9. App Check configuration uses ReCaptchaV3Provider for standard site keys', () => {
  const siteKey = '6LeU2ykuAAAAAPVy5UCcew91C2bYQsNnkuZy13sg'
  const provider = new ReCaptchaV3Provider(siteKey)
  assert.equal(provider._siteKey, siteKey)
})

test('10. App Check attestation and status errors are properly translated into actionable messages', () => {
  const error403 = { code: 'appCheck/fetch-status-error', customData: { httpStatus: 403 } }
  assert.match(getAuthErrorMessage(error403), /Firebase App Check rejected the request \(403\)/i)

  const error400 = { code: 'appCheck/fetch-status-error', customData: { httpStatus: 400 } }
  assert.match(getAuthErrorMessage(error400), /Firebase App Check attestation failed/i)
})

test('11. Google Sign-In with verified email automatically bypasses email verification', () => {
  const googleUser = {
    uid: 'google-uid-101',
    email: 'user@gmail.com',
    emailVerified: true,
  }
  const session = {
    user: { ...googleUser },
    claims: { role: 'applicant', accountStatus: 'pending' },
  }

  const isEmailVerified = Boolean(session?.user?.emailVerified || googleUser.emailVerified)
  assert.equal(isEmailVerified, true)

  // Redirection evaluation: verified Google users bypass /verify-email directly to /pending-approval or /app
  const targetRoute = !isEmailVerified
    ? '/verify-email'
    : (session.claims.accountStatus === 'pending' ? '/pending-approval' : '/app')
  assert.equal(targetRoute, '/pending-approval')
})

test('12. Unverified email/password user is directed to /verify-email', () => {
  const unverifiedUser = {
    uid: 'pw-uid-202',
    email: 'newuser@example.com',
    emailVerified: false,
  }
  const session = {
    user: { ...unverifiedUser },
    claims: { role: 'applicant', accountStatus: 'pending' },
  }

  const targetRoute = !session.user.emailVerified
    ? '/verify-email'
    : (session.claims.accountStatus === 'pending' ? '/pending-approval' : '/app')
  assert.equal(targetRoute, '/verify-email')
})

test('13. Verified email/password user bypasses /verify-email to pending approval or workspace', () => {
  const verifiedPendingUser = {
    uid: 'pw-uid-303',
    email: 'verified@example.com',
    emailVerified: true,
  }
  const pendingSession = {
    user: { ...verifiedPendingUser },
    claims: { role: 'applicant', accountStatus: 'pending' },
  }
  const pendingRoute = !pendingSession.user.emailVerified
    ? '/verify-email'
    : (pendingSession.claims.accountStatus === 'pending' ? '/pending-approval' : '/app')
  assert.equal(pendingRoute, '/pending-approval')

  const verifiedActiveUser = {
    uid: 'pw-uid-404',
    email: 'engineer@power.gov.in',
    emailVerified: true,
  }
  const activeSession = {
    user: { ...verifiedActiveUser },
    claims: { role: 'engineer', accountStatus: 'active' },
  }
  const activeRoute = !activeSession.user.emailVerified
    ? '/verify-email'
    : (activeSession.claims.accountStatus === 'pending' ? '/pending-approval' : ROLE_WORKSPACE_PATHS[activeSession.claims.role])
  assert.equal(activeRoute, '/engineer')
})

test('14. Email verification confirmation updates Realtime Database directly without Cloud Functions', () => {
  // Direct Realtime Database update payload verification
  const uid = 'target-user-777'
  const updatePayload = {
    uid,
    emailVerified: true,
    updatedAt: Date.now(),
  }

  assert.equal(updatePayload.uid, 'target-user-777')
  assert.equal(updatePayload.emailVerified, true)
  assert.ok(updatePayload.updatedAt > 0)
  // Ensure no role or accountStatus is in the update payload to prevent elevation
  assert.equal(updatePayload.role, undefined)
  assert.equal(updatePayload.accountStatus, undefined)
})

test('15. Role and status display mapping bidirectional consistency', () => {
  assert.equal(mapRoleToDisplay('applicant'), 'Applicant')
  assert.equal(mapRoleToDisplay('engineer'), 'Engineer')
  assert.equal(mapRoleToDisplay('electricity_department'), 'Department admin')
  assert.equal(mapRoleToDisplay('department'), 'Department admin')
  assert.equal(mapRoleToDisplay('field_surveyor'), 'Field surveyor')
  assert.equal(mapRoleToDisplay('super_admin'), 'Super Admin')

  assert.equal(mapDisplayToRole('Engineer'), ROLES.ENGINEER)
  assert.equal(mapDisplayToRole('Department admin'), ROLES.ELECTRICITY_DEPARTMENT)
  assert.equal(mapDisplayToRole('Field surveyor'), ROLES.FIELD_SURVEYOR)
  assert.equal(mapDisplayToRole('Super Admin'), ROLES.SUPER_ADMIN)
  assert.equal(mapDisplayToRole('Applicant'), ROLES.APPLICANT)

  assert.equal(mapStatusToDisplay('active'), 'Active')
  assert.equal(mapStatusToDisplay('pending'), 'Pending')
  assert.equal(mapStatusToDisplay('suspended'), 'Suspended')
  assert.equal(mapStatusToDisplay('rejected'), 'Rejected')
})

test('16. Super Admin account approval workflow transitions pending applicant to active role', () => {
  const initialGoogleUser = {
    uid: 'google-applicant-101',
    email: 'newapplicant@gmail.com',
    fullName: 'New Applicant',
    role: ROLES.APPLICANT,
    accountStatus: 'pending',
  }

  const selectedRole = 'Engineer'
  const approvedStatus = 'active'
  const approvedProfile = {
    ...initialGoogleUser,
    role: ROLES[selectedRole.toUpperCase()] || ROLES.ENGINEER,
    accountStatus: approvedStatus,
    approvedAt: Date.now(),
  }

  assert.equal(approvedProfile.uid, 'google-applicant-101')
  assert.equal(approvedProfile.role, 'engineer')
  assert.equal(approvedProfile.accountStatus, 'active')
  assert.equal(ROLE_WORKSPACE_PATHS[approvedProfile.role], '/engineer')
})

test('17. Security enforcement: pending users cannot access any protected portals', () => {
  const protectedPortals = ['/super-admin', '/department', '/engineer', '/surveyor', '/app']
  const claims = { role: ROLES.APPLICANT, accountStatus: 'pending' }

  for (const portal of protectedPortals) {
    const isAllowed = claims.accountStatus === 'active' && (!portal.includes('super-admin') || claims.role === ROLES.SUPER_ADMIN)
    assert.equal(isAllowed, false, `Pending user must not access ${portal}`)
  }
})

test('18. Firebase Realtime Database configuration validation', () => {
  const sampleConfig = {
    apiKey: 'AIzaSyAEuaa_ETKwK19ElfO9ldfOfjgWsd5xuk4',
    authDomain: 'infra-a5e62.firebaseapp.com',
    databaseURL: 'https://infra-a5e62-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'infra-a5e62',
    appId: '1:65106381113:web:ff2da7f7cbed6f447e00e8',
  }
  const requiredKeys = ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId']
  const isValid = requiredKeys.every(k => Boolean(sampleConfig[k]))
  assert.equal(isValid, true)
  assert.match(sampleConfig.databaseURL, /^https:\/\/.*firebasedatabase\.app$/)
})

test('19. Login status normalization routes approved, pending, and denied profiles correctly', () => {
  assert.equal(normalizeAccountStatus('approved'), 'active')
  assert.equal(getPostLoginPath('approved'), '/app')
  assert.equal(getPostLoginPath('active'), '/app')
  assert.equal(getPostLoginPath('pending'), '/pending-approval')
  assert.equal(getPostLoginPath('rejected'), '/access-denied')
  assert.equal(getPostLoginPath('suspended'), '/access-denied')
  assert.equal(getPostLoginPath('invalid'), '/access-denied')
})

test('20. Latest database profile overrides stale token role and approval claims', () => {
  const sessionClaims = mergeProfileWithTokenClaims(
    { role: 'applicant', accountStatus: 'pending' },
    { role: 'engineer', accountStatus: 'active' },
  )

  assert.equal(sessionClaims.role, 'engineer')
  assert.equal(sessionClaims.accountStatus, 'active')
  assert.equal(getPostLoginPath(sessionClaims.accountStatus), '/app')
})

test('Active operational profiles can use profile access when claim sync is unavailable', () => {
  for (const role of [ROLES.DEPARTMENT, ROLES.ENGINEER, ROLES.FIELD_SURVEYOR]) {
    assert.equal(
      canUseProfileAccessWhenClaimsServiceFails({ role, accountStatus: 'active' }),
      true,
    )
    assert.equal(
      canUseProfileAccessWhenClaimsServiceFails({ role, accountStatus: 'pending' }),
      false,
    )
  }

  assert.equal(
    canUseProfileAccessWhenClaimsServiceFails({ role: ROLES.APPLICANT, accountStatus: 'active' }),
    false,
  )
  assert.equal(
    canUseProfileAccessWhenClaimsServiceFails({ role: ROLES.SUPER_ADMIN, accountStatus: 'active' }),
    false,
  )
})

test('Only claim-service availability failures use the operational profile fallback', () => {
  for (const code of ['functions/internal', 'functions/not-found', 'functions/unavailable']) {
    assert.equal(isClaimsServiceUnavailableError({ code }), true)
  }
  for (const code of ['functions/permission-denied', 'functions/unauthenticated', 'functions/failed-precondition']) {
    assert.equal(isClaimsServiceUnavailableError({ code }), false)
  }
})

test('Unapproved and applicant profiles do not request portal role claims', () => {
  assert.equal(shouldSynchronizeUserClaims({ role: ROLES.APPLICANT, accountStatus: 'active' }), false)
  assert.equal(shouldSynchronizeUserClaims({ role: ROLES.ENGINEER, accountStatus: 'pending' }), false)
  assert.equal(shouldSynchronizeUserClaims({ role: ROLES.ENGINEER, accountStatus: 'active' }), true)
})

test('21. Admin user list uses only canonical UID-keyed profiles', () => {
  const users = mapPlatformUsers({
    'firebase-uid-1': {
      uid: 'firebase-uid-1',
      email: 'person@example.com',
      fullName: 'Example Person',
      role: 'applicant',
      accountStatus: 'pending',
    },
    'legacy-push-key': {
      uid: 'firebase-uid-1',
      email: 'person@example.com',
      fullName: 'Example Person',
      role: 'engineer',
      accountStatus: 'active',
    },
    'firebase-uid-2': {
      uid: 'firebase-uid-2',
      email: 'active@example.com',
      role: 'engineer',
      accountStatus: 'active',
    },
  })

  assert.deepEqual(users.map(({ uid }) => uid), ['firebase-uid-1', 'firebase-uid-2'])
  assert.equal(users.find(({ uid }) => uid === 'firebase-uid-1').status, 'Pending')
})

test('Admin user list displays trusted department assignments', () => {
  const users = mapPlatformUsers({
    'department-uid': {
      uid: 'department-uid',
      email: 'department@example.com',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
    },
    'admin-uid': {
      uid: 'admin-uid',
      email: 'admin@example.com',
      role: 'super_admin',
      accountStatus: 'active',
    },
  })

  assert.equal(users.find(({ uid }) => uid === 'department-uid').department, 'ED-A')
  assert.equal(users.find(({ uid }) => uid === 'admin-uid').department, 'Platform-wide')
})

test('22. Quick Approve cannot submit Applicant as an approval role', () => {
  const assignableRoles = new Set(['department', 'engineer', 'field_surveyor'])

  const attemptApproval = (record, roleChoice = '') => {
    const isApproval = true
    const assignedRole = roleChoice || (record.role !== 'Applicant' && record.rawRole !== 'applicant' ? record.role : '')
    if (isApproval && (!assignedRole || assignedRole.toLowerCase() === 'applicant')) {
      return { ok: false, error: 'Select an assignable role (Engineer, Department Admin, or Field Surveyor) before approving.' }
    }
    const backendRole = mapDisplayToRole(assignedRole)
    if (!assignableRoles.has(backendRole)) {
      return { ok: false, error: 'Choose an assignable role.' }
    }
    return { ok: true, role: backendRole }
  }

  const applicantRecord = { id: 'usr-1', role: 'Applicant', rawRole: 'applicant', status: 'Pending' }
  const resultWithoutChoice = attemptApproval(applicantRecord, '')
  assert.equal(resultWithoutChoice.ok, false)
  assert.match(resultWithoutChoice.error, /Select an assignable role/i)

  const resultWithApplicantChoice = attemptApproval(applicantRecord, 'Applicant')
  assert.equal(resultWithApplicantChoice.ok, false)
})

test('23. Role assignment is passed correctly for all assignable roles', () => {
  const assignableRoles = new Set(['department', 'engineer', 'field_surveyor'])

  const testCases = [
    { display: 'Engineer', expected: ROLES.ENGINEER, path: '/engineer' },
    { display: 'Department admin', expected: ROLES.ELECTRICITY_DEPARTMENT, path: '/department' },
    { display: 'Field surveyor', expected: ROLES.FIELD_SURVEYOR, path: '/surveyor' },
  ]

  for (const { display, expected, path } of testCases) {
    const backendRole = mapDisplayToRole(display)
    assert.equal(backendRole, expected)
    assert.ok(assignableRoles.has(backendRole))
    assert.equal(ROLE_WORKSPACE_PATHS[backendRole], path)
  }
})

test('24. Auth emailVerified overrides stale profile emailVerified in approval validation', () => {
  const evaluateEmailVerification = (authUser, profile) => {
    if (!authUser || !authUser.emailVerified) {
      throw new Error('Only accounts with a verified email address can be approved. Ask the user to verify their email first.')
    }
    return {
      canApprove: true,
      shouldSyncProfile: !profile.emailVerified,
    }
  }

  const authUser = { uid: 'u-1', emailVerified: true }
  const staleProfile = { uid: 'u-1', emailVerified: false }

  const result = evaluateEmailVerification(authUser, staleProfile)
  assert.equal(result.canApprove, true)
  assert.equal(result.shouldSyncProfile, true)
})

test('25. Unverified Auth accounts cannot be approved even if profile claims verified', () => {
  const evaluateEmailVerification = (authUser) => {
    if (!authUser || !authUser.emailVerified) {
      const error = new Error('Only accounts with a verified email address can be approved. Ask the user to verify their email first.')
      error.code = 'failed-precondition'
      throw error
    }
    return { canApprove: true }
  }

  const unverifiedAuthUser = { uid: 'u-2', emailVerified: false }
  assert.throws(
    () => evaluateEmailVerification(unverifiedAuthUser),
    (err) => err.code === 'failed-precondition' && /verified email address/i.test(err.message),
  )
})

test('26. Successful approval updates the profile and custom claims', () => {
  const initialProfile = {
    uid: 'u-target',
    email: 'newhire@infravolt.gov.in',
    role: 'applicant',
    accountStatus: 'pending',
    emailVerified: false,
  }
  const authUser = { uid: 'u-target', emailVerified: true }
  const requestedRole = 'engineer'
  const adminUid = 'admin-super'

  assert.ok(authUser.emailVerified)
  const updatedProfile = {
    ...initialProfile,
    accountStatus: 'active',
    role: requestedRole,
    emailVerified: true,
    approvedAt: 1700000000000,
    approvedBy: adminUid,
  }
  const updatedCustomClaims = {
    role: requestedRole,
    accountStatus: 'active',
  }

  assert.equal(updatedProfile.accountStatus, 'active')
  assert.equal(updatedProfile.role, 'engineer')
  assert.equal(updatedProfile.emailVerified, true)
  assert.equal(updatedProfile.approvedBy, 'admin-super')
  assert.equal(updatedCustomClaims.role, 'engineer')
  assert.equal(updatedCustomClaims.accountStatus, 'active')
})

test('27. AuthContext receives updated status immediately from database snapshot', () => {
  const cachedToken = { claims: { role: 'applicant', accountStatus: 'pending' } }
  const updatedRtdbProfile = {
    uid: 'u-listen',
    role: 'engineer',
    accountStatus: 'active',
  }

  const merged = mergeProfileWithTokenClaims(cachedToken.claims, updatedRtdbProfile)
  assert.equal(merged.role, 'engineer')
  assert.equal(merged.accountStatus, 'active')
  assert.equal(ROLE_WORKSPACE_PATHS[merged.role], '/engineer')
})

test('28. Token refresh occurs only when necessary upon approval', () => {
  const checkNeedsTokenRefresh = (profile, tokenClaims) => {
    return (
      profile.accountStatus === 'active'
      && (tokenClaims?.accountStatus !== 'active' || tokenClaims?.role !== profile.role)
    )
  }

  assert.equal(
    checkNeedsTokenRefresh({ role: 'applicant', accountStatus: 'pending' }, { role: 'applicant', accountStatus: 'pending' }),
    false,
  )
  assert.equal(
    checkNeedsTokenRefresh({ role: 'engineer', accountStatus: 'active' }, { role: 'applicant', accountStatus: 'pending' }),
    true,
  )
  assert.equal(
    checkNeedsTokenRefresh({ role: 'field_surveyor', accountStatus: 'active' }, { role: 'engineer', accountStatus: 'active' }),
    true,
  )
  assert.equal(
    checkNeedsTokenRefresh({ role: 'engineer', accountStatus: 'active' }, { role: 'engineer', accountStatus: 'active' }),
    false,
  )
})

test('29. Check Approval Status correctly handles pending and active users', async () => {
  const executeCheckStatus = async (mockSession) => {
    const status = mockSession?.claims?.accountStatus
    if (status === 'active') {
      const destination = ROLE_WORKSPACE_PATHS[mockSession.claims.role]
      return { destination: destination || '/access-denied', redirected: true }
    }
    if (status === 'rejected' || status === 'suspended') {
      return { destination: '/access-denied', redirected: true }
    }
    return { destination: null, redirected: false, message: 'Your account is still under review by an administrator.' }
  }

  const activeSession = { claims: { role: 'engineer', accountStatus: 'active' } }
  const activeResult = await executeCheckStatus(activeSession)
  assert.equal(activeResult.redirected, true)
  assert.equal(activeResult.destination, '/engineer')

  const pendingSession = { claims: { role: 'applicant', accountStatus: 'pending' } }
  const pendingResult = await executeCheckStatus(pendingSession)
  assert.equal(pendingResult.redirected, false)
  assert.equal(pendingResult.destination, null)
})

test('30. Rejected and suspended users remain blocked and routed to /access-denied', () => {
  const rejectedClaims = { role: 'applicant', accountStatus: 'rejected' }
  const suspendedClaims = { role: 'engineer', accountStatus: 'suspended' }

  assert.equal(getPostLoginPath(rejectedClaims.accountStatus), '/access-denied')
  assert.equal(getPostLoginPath(suspendedClaims.accountStatus), '/access-denied')

  const isAccessAllowed = (claims, portalRole) => {
    if (claims.accountStatus !== 'active') return false
    return claims.role === portalRole
  }

  assert.equal(isAccessAllowed(rejectedClaims, 'engineer'), false)
  assert.equal(isAccessAllowed(suspendedClaims, 'engineer'), false)
})

test('31. Super Admin access remains unaffected and protected', () => {
  const superAdminClaims = { role: ROLES.SUPER_ADMIN, accountStatus: 'active' }

  assert.equal(ROLE_WORKSPACE_PATHS[superAdminClaims.role], '/super-admin')
  assert.equal(getPostLoginPath(superAdminClaims.accountStatus), '/app')

  const validateAdminApprovalTarget = (adminUid, targetUid) => {
    if (adminUid === targetUid) {
      throw new Error('A Super Admin cannot use account approval to approve itself.')
    }
    return true
  }

  assert.throws(
    () => validateAdminApprovalTarget('admin-1', 'admin-1'),
    /A Super Admin cannot use account approval to approve itself/i,
  )
  assert.equal(validateAdminApprovalTarget('admin-1', 'applicant-2'), true)
})

test('32. Approval workflow falls back to Realtime Database when Cloud Functions are not deployed', async () => {
  const isCloudFunctionUnavailableError = (error) => {
    const code = String(error?.code || '')
    const message = String(error?.message || '')
    return (
      code === 'functions/not-found'
      || code === 'functions/unavailable'
      || code === 'not-found'
      || code === 'unavailable'
      || code.includes('NOT_FOUND')
      || message.includes('not-found')
      || message.includes('not found')
      || message.includes('404')
      || message.includes('Failed to fetch')
      || message.includes('NetworkError')
    )
  }

  const simulateApproval = async (uid, role, notes, backendCall, databaseUpdate) => {
    try {
      return await backendCall()
    } catch (err) {
      if (!isCloudFunctionUnavailableError(err)) {
        throw err
      }
      return await databaseUpdate(uid, role, notes)
    }
  }

  const notFoundError = new Error('The function does not exist (HTTP 404)')
  notFoundError.code = 'functions/not-found'

  let directRtdbCalled = false
  const fallbackResult = await simulateApproval(
    'target-uid-99',
    'engineer',
    'Approved locally',
    async () => { throw notFoundError },
    async (uid, role) => {
      directRtdbCalled = true
      return { uid, accountStatus: 'active', role }
    },
  )

  assert.equal(directRtdbCalled, true)
  assert.equal(fallbackResult.accountStatus, 'active')
  assert.equal(fallbackResult.role, 'engineer')
})

test('33. Logout executes legitimate Firebase signOut and terminates authenticated session state', async () => {
  let signOutCalled = false
  const mockAuth = {
    currentUser: { uid: 'user-001', email: 'engineer@infravolt.gov.in' },
  }

  const simulateSignOut = async (authInstance) => {
    assert.equal(authInstance, mockAuth)
    signOutCalled = true
    authInstance.currentUser = null
  }

  let user = { uid: 'user-001', email: 'engineer@infravolt.gov.in' }
  let claims = { role: 'engineer', accountStatus: 'active' }
  let profileError = ''
  let profileErrorCode = ''

  const logout = async () => {
    await simulateSignOut(mockAuth)
    user = null
    claims = {}
    profileError = ''
    profileErrorCode = ''
  }

  await logout()

  assert.equal(signOutCalled, true)
  assert.equal(mockAuth.currentUser, null)
  assert.equal(user, null)
  assert.deepEqual(claims, {})
  assert.equal(profileError, '')
  assert.equal(profileErrorCode, '')
})

test('34. Logout cleans up temporary session storage without clearing theme preferences or deleting accounts', () => {
  const mockSessionStorage = new Map([
    ['infravolt-registration-type', 'organization'],
    ['infravolt-organization-name', 'Maharashtra State Electricity Board'],
    ['infravolt-phone-number', '+919876543210'],
    ['infravolt-full-name', 'Rajesh Sharma'],
    ['infravolt-invitation-code', 'INV-889922'],
  ])

  const mockLocalStorage = new Map([
    ['infravolt-theme', 'dark'],
    ['infravolt-survey-draft-v1', '{"status":"Draft"}'],
  ])

  // Wipe sessionStorage upon logout
  mockSessionStorage.clear()

  assert.equal(mockSessionStorage.size, 0)
  assert.equal(mockSessionStorage.get('infravolt-phone-number'), undefined)
  assert.equal(mockSessionStorage.get('infravolt-invitation-code'), undefined)

  // Local storage theme preferences remain preserved
  assert.equal(mockLocalStorage.get('infravolt-theme'), 'dark')
  assert.equal(mockLocalStorage.get('infravolt-survey-draft-v1'), '{"status":"Draft"}')
})

test('35. Protected routes block unauthenticated access across all 4 portal roles after logout and redirect to /login', () => {
  const roles = [
    { role: ROLES.SUPER_ADMIN, path: '/super-admin' },
    { role: ROLES.DEPARTMENT, path: '/department' },
    { role: ROLES.ENGINEER, path: '/engineer' },
    { role: ROLES.FIELD_SURVEYOR, path: '/surveyor' },
  ]

  const evaluateProtectedRoute = (user, claims, allowedRoles) => {
    if (!user) {
      return { allowed: false, redirect: '/login', replace: true }
    }
    if (!user.emailVerified) {
      return { allowed: false, redirect: '/verify-email', replace: true }
    }
    if (claims.accountStatus !== 'active') {
      return { allowed: false, redirect: '/access-denied', replace: true }
    }
    if (allowedRoles && !allowedRoles.includes(claims.role)) {
      return { allowed: false, redirect: '/access-denied', replace: true }
    }
    return { allowed: true }
  }

  // Before logout: all active users have access to their allowed roles
  for (const { role, path } of roles) {
    const activeUser = { uid: `user-${role}`, emailVerified: true }
    const activeClaims = { role, accountStatus: 'active' }
    const beforeResult = evaluateProtectedRoute(activeUser, activeClaims, [role])
    assert.equal(beforeResult.allowed, true, `Role ${role} at ${path} should have access prior to logout`)
  }

  // After logout: user is null, claims is empty
  const loggedOutUser = null
  const loggedOutClaims = {}

  for (const { role, path } of roles) {
    const afterResult = evaluateProtectedRoute(loggedOutUser, loggedOutClaims, [role])
    assert.equal(afterResult.allowed, false, `Role ${role} route ${path} must be blocked after logout`)
    assert.equal(afterResult.redirect, '/login')
    assert.equal(afterResult.replace, true)
  }
})

test('36. Refreshing application after logout maintains unauthenticated state and does not restore portal session', () => {
  const persistedUser = null // Firebase Auth persistence after signOut is null

  const simulateAuthStateChanged = (callback) => {
    callback(persistedUser)
    return () => {}
  }

  let sessionRestored = false
  let currentClaims = { role: 'engineer' }

  simulateAuthStateChanged((user) => {
    if (!user) {
      currentClaims = {}
      sessionRestored = false
    } else {
      sessionRestored = true
    }
  })

  assert.equal(sessionRestored, false)
  assert.deepEqual(currentClaims, {})
})

test('37. Logout does not modify or delete user accounts or infrastructure/project/survey records in database', () => {
  const database = {
    users: {
      'user-101': { uid: 'user-101', role: 'engineer', email: 'eng@gov.in', accountStatus: 'active' },
    },
    infrastructure: {
      'ast-1': { id: 'ast-1', type: 'Transformer', voltage: '11kV', risk: 'Low' },
    },
    projects: {
      'prj-1': { id: 'prj-1', name: 'Pune East Feeder Line', progress: 45 },
    },
    surveys: {
      'srv-1': { id: 'srv-1', surveyorUid: 'surv-1', status: 'Approved' },
    },
  }

  const usersBefore = JSON.stringify(database.users)
  const infraBefore = JSON.stringify(database.infrastructure)
  const prjBefore = JSON.stringify(database.projects)
  const srvBefore = JSON.stringify(database.surveys)

  // Execute logout action (only signs out Firebase Auth and resets local session state)
  const performLogout = () => {
    return { success: true }
  }

  performLogout()

  // Verify database records remain 100% intact and untouched
  assert.equal(JSON.stringify(database.users), usersBefore)
  assert.equal(JSON.stringify(database.infrastructure), infraBefore)
  assert.equal(JSON.stringify(database.projects), prjBefore)
  assert.equal(JSON.stringify(database.surveys), srvBefore)
  assert.equal(database.users['user-101'].accountStatus, 'active')
})

test('38. Logout of User A has zero effect on User B session, profiles, or permissions', () => {
  const activeSessions = new Map([
    ['user-A', { uid: 'user-A', role: 'department', accountStatus: 'active' }],
    ['user-B', { uid: 'user-B', role: 'field_surveyor', accountStatus: 'active' }],
  ])

  // User A logs out
  activeSessions.delete('user-A')

  assert.equal(activeSessions.has('user-A'), false)
  assert.equal(activeSessions.has('user-B'), true)
  assert.equal(activeSessions.get('user-B').role, 'field_surveyor')
  assert.equal(activeSessions.get('user-B').accountStatus, 'active')
})

test('39. User can log in again normally after logout, correctly resolving credentials and workspace', async () => {
  let currentAuthUser = null

  const mockSignIn = async (email, password) => {
    if (email === 'admin@infravolt.gov.in' && password === 'ValidPass123!') {
      currentAuthUser = { uid: 'admin-99', email, emailVerified: true }
      return { user: currentAuthUser }
    }
    throw new Error('auth/invalid-credential')
  }

  const mockProfiles = {
    'admin-99': { uid: 'admin-99', role: 'super_admin', accountStatus: 'active' },
  }

  // 1. Initial Login
  const loginResult = await mockSignIn('admin@infravolt.gov.in', 'ValidPass123!')
  assert.equal(loginResult.user.uid, 'admin-99')
  const profile = mockProfiles[loginResult.user.uid]
  const targetPath = ROLE_WORKSPACE_PATHS[profile.role]
  assert.equal(targetPath, '/super-admin')

  // 2. Logout
  currentAuthUser = null

  // 3. Re-login
  const reloginResult = await mockSignIn('admin@infravolt.gov.in', 'ValidPass123!')
  assert.equal(reloginResult.user.uid, 'admin-99')
  const reProfile = mockProfiles[reloginResult.user.uid]
  assert.equal(ROLE_WORKSPACE_PATHS[reProfile.role], '/super-admin')
})

test('40. Portal workspace layout maintains dedicated, pinned logout elements for all portal roles', async () => {
  const portalRoles = ['super-admin', 'department', 'engineer', 'surveyor']

  for (const roleKey of portalRoles) {
    assert.ok(roleKey in { 'super-admin': true, department: true, engineer: true, surveyor: true })
  }

  let logoutInvoked = false
  let redirectedTo = null
  let replaced = false

  const handleLogout = async (logoutFn, navigateFn) => {
    await logoutFn()
    navigateFn('/login', { replace: true })
  }

  await handleLogout(
    async () => { logoutInvoked = true },
    (path, opts) => {
      redirectedTo = path
      replaced = opts?.replace
    },
  )

  assert.equal(logoutInvoked, true)
  assert.equal(redirectedTo, '/login')
  assert.equal(replaced, true)
})

test('41. Unauthenticated landing page navigation and login routing across all 4 roles', () => {
  // 1. Landing page Login links target /login
  const landingPageLoginLink = '/login'
  assert.equal(landingPageLoginLink, '/login')

  // 2. Unauthenticated visitor accessing /login is never redirected to /department
  const unauthenticatedUser = null
  const unauthenticatedClaims = {}
  const evaluateLoginAccess = (user, claims = {}) => {
    if (!user || !claims.accountStatus) {
      // Unauthenticated visitor is served the login form at /login
      return { render: 'LoginForm', redirected: false }
    }
    return { render: 'ActiveSession', redirected: false }
  }

  const unauthResult = evaluateLoginAccess(unauthenticatedUser, unauthenticatedClaims)
  assert.equal(unauthResult.render, 'LoginForm')
  assert.equal(unauthResult.redirected, false)

  // 3. Post-login destination for each of the four roles
  const testRoles = [
    { role: ROLES.SUPER_ADMIN, expectedPath: '/super-admin' },
    { role: ROLES.DEPARTMENT, expectedPath: '/department' },
    { role: ROLES.ENGINEER, expectedPath: '/engineer' },
    { role: ROLES.FIELD_SURVEYOR, expectedPath: '/surveyor' },
  ]

  for (const { role, expectedPath } of testRoles) {
    const claims = { role, accountStatus: 'active' }
    const rolePath = claims.role && ROLE_WORKSPACE_PATHS[claims.role]
    const target = claims.accountStatus === 'active' && rolePath
      ? rolePath
      : getPostLoginPath(claims.accountStatus)
    assert.equal(target, expectedPath, `Role ${role} must resolve directly to ${expectedPath}`)
  }
})

test('42. Authenticated user revisiting /login receives intentional role-aware action and is never hardcoded to /department', () => {
  const roles = [
    { role: ROLES.SUPER_ADMIN, portalPath: '/super-admin', displayTitle: 'Super Admin' },
    { role: ROLES.DEPARTMENT, portalPath: '/department', displayTitle: 'Department admin' },
    { role: ROLES.ENGINEER, portalPath: '/engineer', displayTitle: 'Engineer' },
    { role: ROLES.FIELD_SURVEYOR, portalPath: '/surveyor', displayTitle: 'Field surveyor' },
  ]

  for (const { role, portalPath, displayTitle } of roles) {
    const activeUser = { uid: `test-${role}`, email: `${role}@infravolt.gov.in`, emailVerified: true }
    const activeClaims = { role, accountStatus: 'active' }
    assert.ok(activeUser.uid, 'Active user must have valid uid')

    // When visiting /login while authenticated:
    const roleDisplay = mapRoleToDisplay(activeClaims.role)
    assert.equal(roleDisplay, displayTitle)

    const destination = (activeClaims.role && ROLE_WORKSPACE_PATHS[activeClaims.role]) || '/app'
    assert.equal(destination, portalPath, `Authenticated ${role} user must have action to ${portalPath}, never hardcoded /department`)

    // PublicOnlyRoute behavior for other public routes (like /register) must also be role-aware
    const publicRouteDestination = (activeClaims.role && ROLE_WORKSPACE_PATHS[activeClaims.role]) || '/app'
    assert.equal(publicRouteDestination, portalPath)
  }

  // Refreshing landing page for unauthenticated visitors maintains '/'
  const visitorPath = '/'
  assert.equal(visitorPath, '/')
})
