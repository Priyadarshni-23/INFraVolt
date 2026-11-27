const admin = require('firebase-admin')

const [emailArg, uidArg] = process.argv.slice(2)

if (!emailArg || !uidArg) {
  console.error('Usage: node bootstrap-super-admin.js <verified-email> <firebase-auth-uid>')
  process.exit(1)
}

async function bootstrap() {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    databaseURL: process.env.FIREBASE_DATABASE_URL
      || 'https://infra-a5e62-default-rtdb.asia-southeast1.firebasedatabase.app',
  })

  const auth = admin.auth()
  const rtdb = admin.database()
  const email = emailArg.trim().toLowerCase()

  const user = await auth.getUser(uidArg)
  if (String(user.email || '').trim().toLowerCase() !== email) {
    throw new Error('The supplied Firebase UID does not belong to the supplied email.')
  }
  if (!user.emailVerified) {
    throw new Error('The supplied Firebase account must have a verified email before bootstrap.')
  }

  const timestamp = Date.now()
  const stateRef = rtdb.ref('system/initialSuperAdmin')
  const profileRef = rtdb.ref(`users/${uidArg}`)
  const transaction = await rtdb.ref().transaction((root) => {
    if (!root) root = {}
    root.system = root.system || {}
    const established = root.system.initialSuperAdmin
    if (established) {
      if (established.uid !== uidArg || established.email !== email) return
      if (established.status && !['pending_claims', 'complete'].includes(established.status)) return
      established.status = 'pending_claims'
    } else {
      root.system.initialSuperAdmin = {
        uid: uidArg,
        email,
        establishedAt: timestamp,
        status: 'pending_claims',
      }
    }

    const existing = (root.users && root.users[uidArg]) || {}
    if (existing.uid && existing.uid !== uidArg) return
    root.users = root.users || {}
    root.users[uidArg] = {
      ...existing,
      uid: uidArg,
      email,
      fullName: existing.fullName || existing.name || user.displayName || email.split('@')[0],
      name: existing.name || existing.fullName || user.displayName || email.split('@')[0],
      role: 'super_admin',
      accountStatus: 'active',
      emailVerified: true,
      createdAt: existing.createdAt || timestamp,
      updatedAt: timestamp,
      approvedAt: existing.approvedAt || timestamp,
    }
    return root
  })

  if (!transaction.committed) {
    throw new Error('Bootstrap is locked to another administrator, or the stored lock is invalid.')
  }

  const finalState = await stateRef.get()
  const established = finalState.val()
  const profileSnapshot = await profileRef.get()
  const profile = profileSnapshot.val()
  if (
    !finalState.exists()
    || established.uid !== uidArg
    || established.email !== email
    || established.status !== 'pending_claims'
    || !profileSnapshot.exists()
    || profile.uid !== uidArg
    || profile.email !== email
    || profile.role !== 'super_admin'
    || profile.accountStatus !== 'active'
    || profile.emailVerified !== true
  ) {
    throw new Error('Bootstrap state or administrator profile failed verification; no claims were changed.')
  }

  await auth.setCustomUserClaims(uidArg, {
    role: 'super_admin',
    accountStatus: 'active',
  })

  const claimedUser = await auth.getUser(uidArg)
  if (
    claimedUser.customClaims?.role !== 'super_admin'
    || claimedUser.customClaims?.accountStatus !== 'active'
  ) {
    throw new Error('Firebase Auth custom claims did not synchronize; rerun with trusted Admin credentials to safely retry.')
  }

  await stateRef.update({ status: 'complete' })
  console.log(`Initial Super Admin established for ${email} (${uidArg}).`)
}

bootstrap().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
