const admin = require('firebase-admin')
const { createHash, randomBytes } = require('node:crypto')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { resolveDatabaseUrl } = require('./databaseConfig')

const firebaseConfig = process.env.FIREBASE_CONFIG
  ? JSON.parse(process.env.FIREBASE_CONFIG)
  : {}
const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || firebaseConfig.projectId
const databaseURL = resolveDatabaseUrl({
  databaseUrl: process.env.FIREBASE_DATABASE_URL,
  firebaseConfigDatabaseUrl: firebaseConfig.databaseURL,
  databaseEmulatorHost: process.env.FIREBASE_DATABASE_EMULATOR_HOST,
  projectId,
})

admin.initializeApp({
  ...firebaseConfig,
  ...(projectId ? { projectId } : {}),
  ...(databaseURL ? { databaseURL } : {}),
})

const rtdb = admin.database()
const auth = admin.auth()
const localDevelopmentOrigins = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/

const configuredOrigins = (process.env.INFRAVOLT_ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

const appCheckOptions = {
  region: 'us-central1',
  cors: [
    localDevelopmentOrigins,
    ...new Set([
      ...(projectId ? [`https://${projectId}.web.app`, `https://${projectId}.firebaseapp.com`] : []),
      ...configuredOrigins,
    ]),
  ],
  enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== 'true',
}

const assignableRoles = new Set([
  'department',
  'engineer',
  'field_surveyor',
])

function requireUser(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in to continue.')
  }
  return request.auth
}

async function getProfile(uid) {
  const snapshot = await rtdb.ref(`users/${uid}`).get()
  return snapshot.exists() ? snapshot.val() : null
}

async function requireSuperAdmin(request) {
  const identity = requireUser(request)
  const profile = await getProfile(identity.uid)
  if (
    !profile
    || profile.role !== 'super_admin'
    || profile.accountStatus !== 'active'
  ) {
    throw new HttpsError('permission-denied', 'Only an active Super Admin can perform this action.')
  }
  return identity
}

function requireVerifiedEmail(request) {
  const identity = requireUser(request)
  if (!identity.token.email_verified) {
    throw new HttpsError('failed-precondition', 'Verify your email address first.')
  }
  return identity
}

function optionalText(value, field, maxLength) {
  if (value == null || value === '') return ''
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw new HttpsError('invalid-argument', `${field} must be no more than ${maxLength} characters.`)
  }
  return value.trim()
}

async function setClaims(uid, role, accountStatus, profile = null) {
  const currentProfile = profile || await getProfile(uid)
  const departmentId = String(
    currentProfile?.departmentId || currentProfile?.verification?.departmentId || '',
  ).trim()
  const organizationId = String(
    currentProfile?.organizationId || currentProfile?.verification?.organizationId || '',
  ).trim()
  await auth.setCustomUserClaims(uid, {
    role,
    accountStatus,
    ...(departmentId ? { departmentId } : {}),
    ...(organizationId ? { organizationId } : {}),
  })
}

exports.syncMyClaims = onCall(appCheckOptions, async (request) => {
  const identity = requireUser(request)
  const profile = await getProfile(identity.uid)
  if (!profile) {
    throw new HttpsError('failed-precondition', 'Complete your INFraVolt profile before refreshing access.')
  }
  await setClaims(identity.uid, profile.role, profile.accountStatus, profile)
  return { synchronized: true }
})

exports.createApplicantProfile = onCall(appCheckOptions, async (request) => {
  const identity = requireUser(request)
  const email = typeof identity.token.email === 'string'
    ? identity.token.email.trim().toLowerCase()
    : ''
  if (!email) {
    throw new HttpsError('failed-precondition', 'The signed-in account does not have an email address.')
  }

  const fullName = optionalText(
    request.data?.fullName || identity.token.name,
    'Full name',
    120,
  )
  const phoneNumber = optionalText(request.data?.phoneNumber, 'Phone number', 25)
  const photoURL = optionalText(request.data?.photoURL || identity.token.picture, 'Photo URL', 500)
  const profileRef = rtdb.ref(`users/${identity.uid}`)

  let created = false
  await rtdb.ref().transaction((root) => {
    if (!root) root = {}
    root.users = root.users || {}
    created = false
    if (root.users[identity.uid]) return root
    created = true
    root.users[identity.uid] = {
      uid: identity.uid,
      email,
      fullName: fullName || email.split('@')[0],
      name: fullName || email.split('@')[0],
      phoneNumber,
      photoURL: photoURL || null,
      provider: identity.token.firebase?.sign_in_provider || 'unknown',
      role: 'applicant',
      accountStatus: 'pending',
      emailVerified: identity.token.email_verified === true,
      createdAt: admin.database.ServerValue.TIMESTAMP,
      updatedAt: admin.database.ServerValue.TIMESTAMP,
      lastLoginAt: admin.database.ServerValue.TIMESTAMP,
    }
    return root
  })

  const profile = await getProfile(identity.uid)
  await setClaims(identity.uid, profile.role, profile.accountStatus)
  await profileRef.update({
    lastLoginAt: admin.database.ServerValue.TIMESTAMP,
  })
  return { profile, created }
})

exports.completeEmailVerification = onCall(appCheckOptions, async (request) => {
  const identity = requireVerifiedEmail(request)
  const profile = await getProfile(identity.uid)
  if (!profile) {
    throw new HttpsError('failed-precondition', 'Complete registration before continuing.')
  }
  await rtdb.ref(`users/${identity.uid}`).update({
    emailVerified: true,
    updatedAt: admin.database.ServerValue.TIMESTAMP,
  })
  await setClaims(identity.uid, profile.role, profile.accountStatus)
  return { accountStatus: profile.accountStatus }
})

exports.approveAccount = onCall(appCheckOptions, async (request) => {
  const administrator = await requireSuperAdmin(request)
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : ''
  if (!uid) throw new HttpsError('invalid-argument', 'A user ID is required.')
  if (uid === administrator.uid) {
    throw new HttpsError('permission-denied', 'A Super Admin cannot use account approval to approve itself.')
  }

  const profile = await getProfile(uid)
  if (!profile) throw new HttpsError('not-found', 'The requested user profile was not found.')

  let authUser
  try {
    authUser = await auth.getUser(uid)
  } catch (error) {
    if (error?.code === 'auth/user-not-found') {
      throw new HttpsError('not-found', 'The Firebase Authentication account was not found.')
    }
    throw new HttpsError('internal', 'Unable to verify authentication account status.', error)
  }

  if (!authUser.emailVerified) {
    throw new HttpsError('failed-precondition', 'Only accounts with a verified email address can be approved. Ask the user to verify their email first.')
  }

  const requestedRole = request.data?.role
  if (!assignableRoles.has(requestedRole)) {
    throw new HttpsError('invalid-argument', 'Choose an assignable role.')
  }

  const notes = optionalText(request.data?.notes, 'Decision notes', 500)
  await rtdb.ref(`users/${uid}`).update({
    accountStatus: 'active',
    role: requestedRole,
    rawRole: requestedRole,
    emailVerified: true,
    approvedAt: admin.database.ServerValue.TIMESTAMP,
    updatedAt: admin.database.ServerValue.TIMESTAMP,
    approvedBy: administrator.uid,
    ...(notes ? { decisionNotes: notes } : {}),
  })
  await setClaims(uid, requestedRole, 'active')
  return { accountStatus: 'active', role: requestedRole, rawRole: requestedRole }
})

exports.rejectAccount = onCall(appCheckOptions, async (request) => {
  const administrator = await requireSuperAdmin(request)
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : ''
  if (!uid) throw new HttpsError('invalid-argument', 'A user ID is required.')
  if (uid === administrator.uid) {
    throw new HttpsError('permission-denied', 'A Super Admin cannot reject itself.')
  }
  const profile = await getProfile(uid)
  if (!profile) throw new HttpsError('not-found', 'The requested user profile was not found.')

  const notes = optionalText(request.data?.notes, 'Decision notes', 500)
  await rtdb.ref(`users/${uid}`).update({
    accountStatus: 'rejected',
    updatedAt: admin.database.ServerValue.TIMESTAMP,
    rejectedAt: admin.database.ServerValue.TIMESTAMP,
    rejectedBy: administrator.uid,
    ...(notes ? { decisionNotes: notes } : {}),
  })
  await setClaims(uid, profile.role, 'rejected')
  return { accountStatus: 'rejected' }
})

exports.suspendAccount = onCall(appCheckOptions, async (request) => {
  const administrator = await requireSuperAdmin(request)
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : ''
  if (!uid) throw new HttpsError('invalid-argument', 'A user ID is required.')
  if (uid === administrator.uid) {
    throw new HttpsError('permission-denied', 'A Super Admin cannot suspend its own account.')
  }
  const profile = await getProfile(uid)
  if (!profile) throw new HttpsError('not-found', 'The requested user profile was not found.')

  const reason = optionalText(request.data?.reason, 'Suspension reason', 500)
  if (!reason) {
    throw new HttpsError('invalid-argument', 'A mandatory suspension reason is required.')
  }

  await rtdb.ref(`users/${uid}`).update({
    accountStatus: 'suspended',
    status: 'suspended',
    updatedAt: admin.database.ServerValue.TIMESTAMP,
    suspendedAt: admin.database.ServerValue.TIMESTAMP,
    suspendedBy: administrator.uid,
    decisionNotes: reason,
    suspensionReason: reason,
  })
  await setClaims(uid, profile.role, 'suspended')
  try {
    await auth.revokeRefreshTokens(uid)
  } catch (revokeErr) {
    console.warn(`[suspendAccount] Token revocation skipped for ${uid}:`, revokeErr?.message)
  }
  return { accountStatus: 'suspended' }
})

exports.reactivateAccount = onCall(appCheckOptions, async (request) => {
  const administrator = await requireSuperAdmin(request)
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : ''
  if (!uid) throw new HttpsError('invalid-argument', 'A user ID is required.')
  const profile = await getProfile(uid)
  if (!profile) throw new HttpsError('not-found', 'The requested user profile was not found.')

  const notes = optionalText(request.data?.notes, 'Reactivation notes', 500)
  await rtdb.ref(`users/${uid}`).update({
    accountStatus: 'active',
    status: 'active',
    updatedAt: admin.database.ServerValue.TIMESTAMP,
    reactivatedAt: admin.database.ServerValue.TIMESTAMP,
    reactivatedBy: administrator.uid,
    suspensionReason: null,
    suspendedAt: null,
    suspendedBy: null,
    ...(notes ? { decisionNotes: notes } : {}),
  })
  await setClaims(uid, profile.role, 'active')
  return { accountStatus: 'active', role: profile.role }
})

exports.updateUserRole = onCall(appCheckOptions, async (request) => {
  await requireSuperAdmin(request)
  const uid = typeof request.data?.uid === 'string' ? request.data.uid.trim() : ''
  const role = request.data?.role
  if (!uid) throw new HttpsError('invalid-argument', 'A user ID is required.')
  if (!assignableRoles.has(role)) {
    throw new HttpsError('invalid-argument', 'Choose an assignable role.')
  }
  if (uid === request.auth.uid) {
    throw new HttpsError('permission-denied', 'A Super Admin cannot change its own role.')
  }
  const profile = await getProfile(uid)
  if (!profile) throw new HttpsError('not-found', 'The requested user profile was not found.')

  const departmentId = typeof request.data?.departmentId === 'string' ? request.data.departmentId.trim() : ''
  const organizationId = typeof request.data?.organizationId === 'string' ? request.data.organizationId.trim() : ''

  const updates = {
    role,
    rawRole: role,
    updatedAt: admin.database.ServerValue.TIMESTAMP,
  }

  if (departmentId) {
    updates.departmentId = departmentId
  }
  if (organizationId) {
    updates.organizationId = organizationId
  }

  await rtdb.ref(`users/${uid}`).update(updates)
  await setClaims(uid, role, profile.accountStatus)
  return {
    role,
    rawRole: role,
    departmentId: updates.departmentId || profile.departmentId || null,
    organizationId: updates.organizationId || profile.organizationId || null,
  }
})

exports.registerOrganization = onCall(appCheckOptions, async (request) => {
  const identity = requireVerifiedEmail(request)
  const organizationName = typeof request.data?.organizationName === 'string'
    ? request.data.organizationName.trim()
    : ''
  if (organizationName.length < 2 || organizationName.length > 120) {
    throw new HttpsError('invalid-argument', 'Enter an organisation name between 2 and 120 characters.')
  }
  const existing = await getProfile(identity.uid)
  if (existing) {
    throw new HttpsError('already-exists', 'This account has already been registered.')
  }
  const organizationId = rtdb.ref('organizations').push().key
  await rtdb.ref().update({
    [`organizations/${organizationId}`]: {
      name: organizationName,
      status: 'pending',
      createdBy: identity.uid,
      createdAt: admin.database.ServerValue.TIMESTAMP,
    },
    [`users/${identity.uid}`]: {
      uid: identity.uid,
      email: identity.token.email || '',
      name: organizationName,
      role: 'applicant',
      accountStatus: 'pending',
      emailVerified: true,
      organizationId,
      createdAt: admin.database.ServerValue.TIMESTAMP,
    },
  })
  await setClaims(identity.uid, 'applicant', 'pending')
  return { accountStatus: 'pending', organizationId }
})

exports.acceptInvitation = onCall(appCheckOptions, async (request) => {
  const identity = requireVerifiedEmail(request)
  const code = typeof request.data?.invitationCode === 'string'
    ? request.data.invitationCode.trim().toLowerCase()
    : ''
  if (code.length < 32 || code.length > 128) {
    throw new HttpsError('invalid-argument', 'Enter a valid invitation code.')
  }

  const invitationsSnapshot = await rtdb.ref('invitations').get()
  if (!invitationsSnapshot.exists()) {
    throw new HttpsError('not-found', 'This invitation is invalid or has expired.')
  }
  const invitations = invitationsSnapshot.val()
  const match = Object.entries(invitations).find(([, value]) =>
    value.codeHash === createHash('sha256').update(code).digest('hex'))
  if (!match) throw new HttpsError('not-found', 'This invitation is invalid or has expired.')

  const [invitationId, invitation] = match
  if (invitation.usedBy || invitation.expiresAt <= Date.now()) {
    throw new HttpsError('failed-precondition', 'This invitation is invalid or has expired.')
  }
  if (!assignableRoles.has(invitation.role)) {
    throw new HttpsError('invalid-argument', 'This invitation assigns an unsupported role.')
  }
  if (await getProfile(identity.uid)) {
    throw new HttpsError('already-exists', 'This account already has a profile.')
  }

  const fullName = optionalText(request.data?.fullName, 'Full name', 120)
  const employeeId = optionalText(request.data?.employeeId, 'Employee ID', 80)
  if (!fullName || !employeeId) {
    throw new HttpsError('invalid-argument', 'Enter your full name and employee ID.')
  }
  await rtdb.ref().update({
    [`users/${identity.uid}`]: {
      uid: identity.uid,
      email: identity.token.email || '',
      name: fullName,
      employeeId,
      role: invitation.role,
      accountStatus: 'active',
      emailVerified: true,
      organizationId: invitation.organizationId || null,
      createdAt: admin.database.ServerValue.TIMESTAMP,
    },
    [`invitations/${invitationId}/usedBy`]: identity.uid,
    [`invitations/${invitationId}/usedAt`]: admin.database.ServerValue.TIMESTAMP,
  })
  await setClaims(identity.uid, invitation.role, 'active')
  return { role: invitation.role, accountStatus: 'active' }
})

exports.createInvitation = onCall(appCheckOptions, async (request) => {
  await requireSuperAdmin(request)
  const role = request.data?.role
  if (!assignableRoles.has(role)) {
    throw new HttpsError('invalid-argument', 'Choose an assignable role.')
  }
  const invitationCode = randomBytes(32).toString('hex')
  const invitationRef = rtdb.ref('invitations').push()
  await invitationRef.set({
    role,
    organizationId: request.data?.organizationId || null,
    codeHash: createHash('sha256').update(invitationCode).digest('hex'),
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
    createdBy: request.auth.uid,
    createdAt: admin.database.ServerValue.TIMESTAMP,
    usedBy: null,
  })
  return { invitationCode, expiresInDays: 7 }
})

// Optional background trigger for FCM push notifications
let onValueCreated
try {
  ;({ onValueCreated } = require('firebase-functions/v2/database'))
} catch {
  // Ignored if database trigger package is not needed in test runner
}

if (onValueCreated) {
  exports.dispatchFcmPush = onValueCreated(
    {
      ref: '/notifications/{recipientUid}/{notificationId}',
      region: 'us-central1',
    },
    async (event) => {
      const recipientUid = event.params.recipientUid
      const notification = event.data.val()
      if (!notification || !recipientUid) return null

      try {
        const tokensSnapshot = await rtdb.ref(`fcm_tokens/${recipientUid}`).get()
        if (!tokensSnapshot.exists()) return null

        const tokenEntries = tokensSnapshot.val()
        const tokens = Object.values(tokenEntries)
          .map((item) => (typeof item === 'string' ? item : item?.token))
          .filter(Boolean)

        if (tokens.length === 0) return null

        const payload = {
          notification: {
            title: notification.title || 'INFraVolt Operational Alert',
            body: notification.message || 'New infrastructure activity detected.',
          },
          data: {
            notificationId: notification.id || event.params.notificationId,
            actionUrl: notification.actionUrl || '/',
            type: notification.type || 'alert',
            priority: notification.priority || 'Normal',
          },
          tokens,
        }

        const batchResponse = await admin.messaging().sendEachForMulticast(payload)

        // Prune expired or unregistered tokens
        if (batchResponse.failureCount > 0) {
          batchResponse.responses.forEach((resp, idx) => {
            if (!resp.success && resp.error?.code === 'messaging/registration-token-not-registered') {
              const staleToken = tokens[idx]
              Object.entries(tokenEntries).forEach(([k, val]) => {
                if (val === staleToken || val?.token === staleToken) {
                  rtdb.ref(`fcm_tokens/${recipientUid}/${k}`).remove()
                }
              })
            }
          })
        }

        return { successCount: batchResponse.successCount, failureCount: batchResponse.failureCount }
      } catch (fcmError) {
        console.warn(`[FCM] Push dispatch failed for recipient ${recipientUid}:`, fcmError?.message)
        return null
      }
    },
  )
}

