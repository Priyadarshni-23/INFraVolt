import { auth, database, useEmulators } from './firebaseConfig.js'
import { logDiagnostic } from '../../utils/diagnosticLogger.js'

const knownRoles = new Set([
  'applicant',
  'super_admin',
  'department',
  'electricity_department',
  'department_admin',
  'engineer',
  'electrical_engineer',
  'field_surveyor',
  'surveyor',
])
const knownStatuses = new Set(['active', 'approved', 'pending', 'rejected', 'suspended'])

export function maskFirebaseUid(uid) {
  if (typeof uid !== 'string' || !uid) return null
  if (uid.length <= 8) return '***'
  return `${uid.slice(0, 4)}...${uid.slice(-4)}`
}

export function sanitizeFirebaseErrorMessage(message, uids = []) {
  let sanitized = String(message || '')
  for (const uid of uids) {
    if (typeof uid === 'string' && uid.length > 8) {
      sanitized = sanitized.split(uid).join(maskFirebaseUid(uid))
    }
  }

  return sanitized
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted-api-key]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted-token]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-token]')
    .replace(/([?&](?:auth|token|api[_-]?key|access[_-]?token|id[_-]?token)=)[^&\s]*/gi, '$1[redacted]')
}

function getUrlHost(value) {
  if (typeof value !== 'string' || !value) return null
  try {
    return new URL(value).host
  } catch {
    return null
  }
}

function originalError(error) {
  let current = error
  const visited = new Set()
  while (current?.cause && !visited.has(current)) {
    visited.add(current)
    current = current.cause
  }
  return current
}

export function logFirebaseProfileDiagnostic(event, {
  source,
  authenticatedUser = auth?.currentUser || null,
  targetUid = authenticatedUser?.uid || null,
  profilePath: explicitProfilePath,
  profile,
  profileExists,
  error,
} = {}) {
  const currentAuthUser = auth?.currentUser || null
  const authenticatedUid = authenticatedUser?.uid || null
  const targetMatchesAuth = Boolean(targetUid && authenticatedUid && targetUid === authenticatedUid)
  const configuredDatabaseHost = getUrlHost(database?.app?.options?.databaseURL)
  const firebaseError = originalError(error)
  const resolvedErrorCode = error?.originalFirebaseErrorCode || firebaseError?.code || error?.code || null
  const resolvedErrorMessage = error?.originalFirebaseErrorMessage || firebaseError?.message || error?.message || ''
  const role = String(profile?.role || '').trim().toLowerCase()
  const accountStatus = String(profile?.accountStatus || profile?.status || '').trim().toLowerCase()

  logDiagnostic('FIREBASE_PROFILE_DIAGNOSTIC', {
    event,
    source,
    authState: authenticatedUid
      ? currentAuthUser?.uid === authenticatedUid ? 'authenticated' : 'auth-callback-mismatch'
      : currentAuthUser ? 'current-user-present' : 'signed-out',
    authenticatedUidMasked: maskFirebaseUid(authenticatedUid),
    currentAuthUidMasked: maskFirebaseUid(currentAuthUser?.uid),
    profileKeyMasked: maskFirebaseUid(targetUid),
    profilePath: explicitProfilePath || (targetMatchesAuth ? '/users/{authenticatedUid}' : '/users/{targetUid}'),
    profileKeyMatchesAuthenticatedUid: targetMatchesAuth,
    firebaseProjectId: auth?.app?.options?.projectId || null,
    databaseProjectId: database?.app?.options?.projectId || null,
    firebaseAndDatabaseProjectMatch: Boolean(
      auth?.app?.options?.projectId
      && auth.app.options.projectId === database?.app?.options?.projectId,
    ),
    databaseHost: useEmulators ? '127.0.0.1:9000' : configuredDatabaseHost,
    configuredDatabaseHost,
    databaseEmulatorEnabled: useEmulators,
    appHostname: typeof window !== 'undefined' ? window.location?.hostname || null : null,
    ...(profileExists === undefined ? {} : { profileExists }),
    ...(profile ? {
      profileUidMatchesKey: profile.uid === targetUid,
      profileRole: knownRoles.has(role) ? role : role ? 'unexpected' : 'missing',
      profileAccountStatus: knownStatuses.has(accountStatus) ? accountStatus : accountStatus ? 'unexpected' : 'missing',
      profileHasOrganization: Boolean(
        profile.organizationId
        || profile.departmentId
        || profile.verification?.organizationId
        || profile.verification?.departmentId,
      ),
    } : {}),
    ...(error ? {
      originalFirebaseErrorCode: resolvedErrorCode,
      originalFirebaseErrorMessage: sanitizeFirebaseErrorMessage(
        resolvedErrorMessage,
        [authenticatedUid, currentAuthUser?.uid, targetUid],
      ),
    } : {}),
  })
}
