import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getIdTokenResult,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
} from 'firebase/auth'
import { child, get, onValue, ref } from 'firebase/database'
import { httpsCallable } from 'firebase/functions'
import { auth, database, firebaseConfigured, functions } from '../services/firebase/firebaseConfig.js'
import { ensureUserProfile } from '../services/firebase/profileService.js'
import AuthContext from './authContext.js'
import { ROLES } from '../utils/constants.js'
import {
  canUseProfileAccessWhenClaimsServiceFails,
  isClaimsServiceUnavailableError,
  mergeProfileWithTokenClaims,
  normalizeAccountStatus,
  shouldSynchronizeUserClaims,
} from '../utils/authStatus.js'
import { logDiagnostic } from '../utils/diagnosticLogger.js'

const validRoles = new Set(Object.values(ROLES))
const validAccountStatuses = new Set(['active', 'pending', 'rejected', 'suspended'])

function codedError(code, message, cause) {
  const error = new Error(message, { cause })
  error.code = code
  return error
}

function classifyProfileError(error) {
  const code = String(error?.code || error?.message || '')

  // 1. Correctly distinguish Realtime Database permissions first
  if (
    code.includes('PERMISSION_DENIED')
    || code === 'permission-denied'
    || code === 'database/permission-denied'
    || code === 'firestore/permission-denied'
  ) {
    return codedError(
      'database/permission-denied',
      'Realtime Database denied access to the signed-in user profile. Check the deployed security rules for users/$uid and the authenticated UID.',
      error,
    )
  }

  // 2. Network and service availability errors
  if (
    code.includes('DISCONNECTED')
    || code.includes('NETWORK_ERROR')
    || code.includes('CLIENT_OFFLINE')
    || ['unavailable', 'deadline-exceeded', 'cancelled', 'database/network-failed'].includes(code)
  ) {
    return codedError(
      'database/network-failed',
      'The Realtime Database profile could not be reached because of a network or service availability error. Check the connection and retry.',
      error,
    )
  }

  // 3. Genuine App Check attestation failures only
  if (code.startsWith('app-check/') || code.startsWith('appCheck/')) {
    const status = error?.customData?.httpStatus
    return codedError(
      'app-check/failed',
      status === 403
        ? 'Firebase App Check rejected this request (403). In local development, enable the debug provider and register its generated token in Firebase Console; in production, verify the App Check provider and allowed domains.'
        : 'Firebase App Check could not verify this request. Check the App Check provider configuration and retry.',
      error,
    )
  }

  return codedError(
    'database/read-failed',
    `Realtime Database could not load the signed-in user profile${error?.code ? ` (${error.code})` : ''}. Retry, and check Firebase service status if the problem persists.`,
    error,
  )
}

function classifyAuthError(error) {
  const code = String(error?.code || '')

  if (code.includes('PERMISSION_DENIED') || code === 'permission-denied' || code === 'database/permission-denied') {
    return codedError(
      'database/permission-denied',
      'Realtime Database denied access to the signed-in user profile. Check the deployed security rules for users/$uid and the authenticated UID.',
      error,
    )
  }
  if (code.startsWith('app-check/') || code.startsWith('appCheck/')) {
    return codedError(
      'app-check/failed',
      'Firebase App Check could not verify this session. Check the App Check provider configuration and retry.',
      error,
    )
  }
  if (code.startsWith('auth/')) {
    return error
  }
  return codedError(
    'auth/session-failed',
    'Firebase Authentication could not refresh the signed-in session. Check your connection and sign in again.',
    error,
  )
}

function requireFirebaseAuth() {
  if (!auth) {
    throw new Error('Firebase is not configured. Add the Firebase web settings to .env.local.')
  }
  return auth
}

async function loadUserProfile(user) {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  let snapshot
  try {
    snapshot = await get(child(ref(database), `users/${user.uid}`))
  } catch (error) {
    throw classifyProfileError(error)
  }

  if (!snapshot.exists()) {
    const error = new Error('Your Firebase account does not have a matching INFraVolt user profile.')
    error.code = 'profile/not-found'
    throw error
  }

  return normalizeUserProfile(user, snapshot.val() || {})
}

function normalizeUserProfile(user, profile) {
  if (profile.uid && profile.uid !== user.uid) {
    throw codedError('profile/invalid', 'Your INFraVolt user profile UID does not match your signed-in account.')
  }

  const storedRole = typeof profile.role === 'string' ? profile.role.trim() : ''
  const role = storedRole === 'electricity_department' ? ROLES.DEPARTMENT : storedRole
  const profileStatus = profile.accountStatus ?? profile.status
  const accountStatus = normalizeAccountStatus(profileStatus)
  if (
    profile.accountStatus
    && profile.status
    && normalizeAccountStatus(profile.accountStatus) !== normalizeAccountStatus(profile.status)
  ) {
    throw codedError('profile/invalid', 'Your INFraVolt user profile has conflicting account status values.')
  }
  if (!validRoles.has(role)) {
    throw codedError('profile/invalid', 'Your INFraVolt user profile has no valid assigned role.')
  }
  if (!validAccountStatuses.has(accountStatus)) {
    throw codedError('profile/invalid', 'Your INFraVolt user profile has no valid account status.')
  }

  return { ...profile, uid: user.uid, role, accountStatus }
}

async function loadUserClaims(user, forceRefresh = false) {
  let token
  try {
    token = await getIdTokenResult(user, forceRefresh)
  } catch (error) {
    throw classifyAuthError(error)
  }
  const profile = await loadUserProfile(user)
  token = await synchronizeUserClaims(user, profile, token)
  return mergeProfileWithTokenClaims(token.claims || {}, profile)
}

async function synchronizeUserClaims(user, profile, token) {
  if (!shouldSynchronizeUserClaims(profile)) return token

  const departmentId = String(profile.departmentId || profile.verification?.departmentId || '').trim()
  const organizationId = String(profile.organizationId || profile.verification?.organizationId || '').trim()
  const claimsOutOfDate = token.claims?.role !== profile.role
    || token.claims?.accountStatus !== profile.accountStatus
    || token.claims?.departmentId !== (departmentId || undefined)
    || token.claims?.organizationId !== (organizationId || undefined)
  if (!claimsOutOfDate) return token
  if (!functions && canUseProfileAccessWhenClaimsServiceFails(profile)) {
    logDiagnostic('PROFILE_CLAIMS_SYNC_UNAVAILABLE', {
      errorCode: 'functions/not-configured',
      role: profile.role,
      accountStatus: profile.accountStatus,
    })
    return token
  }
  if (!functions) {
    throw codedError('auth/claims-sync-unavailable', 'Access claims could not be synchronized because Firebase Functions is not configured.')
  }

  try {
    await httpsCallable(functions, 'syncMyClaims')({})
  } catch (error) {
    if (
      canUseProfileAccessWhenClaimsServiceFails(profile)
      && isClaimsServiceUnavailableError(error)
    ) {
      logDiagnostic('PROFILE_CLAIMS_SYNC_UNAVAILABLE', {
        errorCode: error?.code || 'unknown',
        role: profile.role,
        accountStatus: profile.accountStatus,
      })
      return token
    }

    throw codedError(
      'auth/claims-sync-failed',
      `Firebase could not synchronize the signed-in profile access claims (${error?.code || 'unknown'}). Retry after the profile access service is available.`,
      error,
    )
  }

  try {
    token = await getIdTokenResult(user, true)
  } catch (error) {
    throw codedError(
      'auth/claims-sync-failed',
      `Firebase updated the profile access claims but could not refresh the sign-in token (${error?.code || 'unknown'}). Sign out and sign in again.`,
      error,
    )
  }

  if (
    token.claims?.role !== profile.role
    || token.claims?.accountStatus !== profile.accountStatus
    || token.claims?.departmentId !== (departmentId || undefined)
    || token.claims?.organizationId !== (organizationId || undefined)
  ) {
    throw codedError('auth/claims-sync-failed', 'Firebase returned access claims that do not match the signed-in profile.')
  }
  return token
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [claims, setClaims] = useState({})
  const [profileError, setProfileError] = useState('')
  const [profileErrorCode, setProfileErrorCode] = useState('')
  const [isLoading, setIsLoading] = useState(Boolean(auth))

  useEffect(() => {
    if (!auth) {
      return undefined
    }

    let disposed = false
    let updateId = 0
    let unsubscribeProfile = () => {}
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      const currentUpdateId = ++updateId
      unsubscribeProfile()
      unsubscribeProfile = () => {}
      setIsLoading(true)
      if (!nextUser) {
        setUser(null)
        setClaims({})
        setProfileError('')
        setProfileErrorCode('')
        setIsLoading(false)
        return
      }

      setUser(nextUser)
      setClaims({})
      setProfileError('')
      setProfileErrorCode('')
      if (!database) {
        const error = new Error('Firebase Realtime Database is not configured.')
        setClaims({ accountStatus: 'invalid' })
        setProfileError(error.message)
        setProfileErrorCode('')
        setIsLoading(false)
        return
      }

      let profileUpdateId = 0
      let initialSnapshot = true
      unsubscribeProfile = onValue(
        child(ref(database), `users/${nextUser.uid}`),
        async (snapshot) => {
          const currentProfileUpdateId = ++profileUpdateId
          try {
            if (!snapshot.exists()) {
              throw codedError('profile/not-found', 'Your Firebase account does not have a matching INFraVolt user profile.')
            }
            let token
            try {
              token = await getIdTokenResult(nextUser)
            } catch (error) {
              throw classifyAuthError(error)
            }
            const profile = normalizeUserProfile(nextUser, snapshot.val())
            token = await synchronizeUserClaims(nextUser, profile, token)

            if (
              !disposed
              && currentUpdateId === updateId
              && currentProfileUpdateId === profileUpdateId
            ) {
              setClaims(mergeProfileWithTokenClaims(token.claims || {}, profile))
              setProfileError('')
              setProfileErrorCode('')
            }
          } catch (error) {
            const sessionError = ['profile/not-found', 'profile/invalid'].includes(error?.code)
              ? error
              : String(error?.code || '').startsWith('database/')
                || String(error?.code || '').startsWith('app-check/')
                ? error
                : error?.code === 'auth/session-failed' || String(error?.code || '').startsWith('auth/')
                  ? error
                  : classifyProfileError(error)
            if (
              !disposed
              && currentUpdateId === updateId
              && currentProfileUpdateId === profileUpdateId
            ) {
              console.error('Unable to load the signed-in Firebase session.', sessionError)
              setClaims({ accountStatus: 'invalid' })
              setProfileError(sessionError.message)
              setProfileErrorCode(sessionError.code || '')
            }
          } finally {
            if (!disposed && currentUpdateId === updateId && initialSnapshot) {
              initialSnapshot = false
              setIsLoading(false)
            }
          }
        },
        (error) => {
          if (!disposed && currentUpdateId === updateId) {
            const sessionError = classifyProfileError(error)
            setClaims({ accountStatus: 'invalid' })
            setProfileError(sessionError.message)
            setProfileErrorCode(sessionError.code || '')
            setIsLoading(false)
          }
        },
      )
    })
    return () => {
      disposed = true
      unsubscribeProfile()
      unsubscribe()
    }
  }, [])

  const refreshSession = useCallback(async ({ allowMissingProfile = false } = {}) => {
    const activeAuth = requireFirebaseAuth()
    const activeUser = activeAuth.currentUser
    if (!activeUser) return null

    try {
      await activeUser.reload()
    } catch (error) {
      const sessionError = classifyAuthError(error)
      setProfileError(sessionError.message)
      setProfileErrorCode(sessionError.code)
      throw sessionError
    }
    const refreshedUser = activeAuth.currentUser
    if (!refreshedUser) {
      setUser(null)
      setClaims({})
      setProfileError('')
      setProfileErrorCode('')
      return null
    }

    try {
      const sessionClaims = await loadUserClaims(refreshedUser, true)
      setUser(refreshedUser)
      setClaims(sessionClaims)
      setProfileError('')
      setProfileErrorCode('')
      return { user: refreshedUser, claims: sessionClaims }
    } catch (error) {
      if (allowMissingProfile && error?.code === 'profile/not-found') {
        setUser(refreshedUser)
        setClaims({ accountStatus: 'invalid' })
        setProfileError(error.message)
        setProfileErrorCode(error.code)
        return { user: refreshedUser, claims: {}, profileMissing: true }
      }

      setClaims({ accountStatus: 'invalid' })
      setProfileError(error.message)
      setProfileErrorCode(error.code || '')
      throw error
    }
  }, [])

  const login = useCallback(async (email, password, rememberDevice = true) => {
    const activeAuth = requireFirebaseAuth()
    await setPersistence(activeAuth, rememberDevice ? browserLocalPersistence : browserSessionPersistence)
    return signInWithEmailAndPassword(activeAuth, email, password)
  }, [])

  const loginWithGoogle = useCallback(async (rememberDevice = true) => {
    const activeAuth = requireFirebaseAuth()
    await setPersistence(activeAuth, rememberDevice ? browserLocalPersistence : browserSessionPersistence)
    const provider = new GoogleAuthProvider()
    provider.setCustomParameters({ prompt: 'select_account' })
    const credential = await signInWithPopup(activeAuth, provider)
    return credential.user
  }, [])

  const ensureProfile = useCallback(async (targetUser, extra = {}) => {
    const activeAuth = requireFirebaseAuth()
    const currentUser = targetUser || activeAuth.currentUser
    if (!currentUser) throw new Error('No user is currently authenticated.')
    return ensureUserProfile(currentUser, extra)
  }, [])

  const logout = useCallback(async () => {
    const activeAuth = requireFirebaseAuth()
    await signOut(activeAuth)
    setUser(null)
    setClaims({})
    setProfileError('')
    setProfileErrorCode('')
    try {
      sessionStorage.clear()
    } catch {
      // Ignore if sessionStorage is unavailable
    }
  }, [])

  const authenticatedUser = useMemo(() => {
    if (!user) return null
    const base = typeof user === 'object' ? user : {}
    const enhanced = Object.create(base)
    Object.assign(enhanced, user, {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName || claims?.name || claims?.fullName,
      photoURL: user.photoURL || claims?.photoURL,
      emailVerified: user.emailVerified,
      role: claims?.role || null,
      rawRole: claims?.role || null,
      accountStatus: claims?.accountStatus || null,
      status: claims?.accountStatus || null,
      organizationId: claims?.organizationId || null,
      departmentId: claims?.departmentId || null,
      claims: claims || {},
    })
    return enhanced
  }, [user, claims])

  const value = useMemo(() => ({
    user: authenticatedUser,
    claims,
    profileError,
    profileErrorCode,
    isLoading,
    isConfigured: firebaseConfigured,
    login,
    loginWithGoogle,
    ensureProfile,
    createAccount: (email, password) =>
      createUserWithEmailAndPassword(requireFirebaseAuth(), email, password),
    sendVerification: (activeUser) =>
      sendEmailVerification(activeUser, { url: `${window.location.origin}/verify-email` }),
    sendPasswordReset: (email) => sendPasswordResetEmail(requireFirebaseAuth(), email),
    logout,
    refreshSession,
  }), [authenticatedUser, claims, profileError, profileErrorCode, isLoading, login, loginWithGoogle, ensureProfile, logout, refreshSession])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
