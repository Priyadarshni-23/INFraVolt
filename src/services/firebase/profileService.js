import { child, equalTo, get, off, onValue, orderByChild, query, ref, update } from 'firebase/database'
import { auth, callBackend, database } from './firebaseConfig.js'
import { ROLES } from '../../utils/constants.js'
import { dispatchAccountStatusNotification } from './notificationService.js'
import { logDiagnostic } from '../../utils/diagnosticLogger.js'

export function isCloudFunctionUnavailableError(error) {
  const code = String(error?.code || '')
  const message = String(error?.message || '')
  return (
    code.startsWith('functions/')
    || code === 'not-found'
    || code === 'unavailable'
    || code === 'internal'
    || code === 'unauthenticated'
    || code === 'permission-denied'
    || code === 'cancelled'
    || code === 'deadline-exceeded'
    || code.includes('NOT_FOUND')
    || code.includes('UNAVAILABLE')
    || code.includes('UNAUTHENTICATED')
    || code.includes('app-check')
    || message.includes('not-found')
    || message.includes('not found')
    || message.includes('404')
    || message.includes('Failed to fetch')
    || message.includes('NetworkError')
    || message.includes('network')
    || message === 'internal'
    || message.includes('internal')
    || message.includes('unauthenticated')
    || message.includes('App Check')
    || message.includes('Firebase is not configured')
  )
}

function extractOriginalErrorInfo(cause) {
  let current = cause
  const visited = new Set()
  while (current?.cause && !visited.has(current)) {
    visited.add(current)
    current = current.cause
  }
  return {
    code: cause?.originalFirebaseErrorCode || current?.code || null,
    message: cause?.originalFirebaseErrorMessage || current?.message || '',
  }
}

function codedError(code, message, cause) {
  const error = new Error(message, { cause })
  error.code = code
  if (cause) {
    const original = extractOriginalErrorInfo(cause)
    error.originalFirebaseErrorCode = original.code
    error.originalFirebaseErrorMessage = original.message
  }
  return error
}

export function classifyDatabaseError(error, options = {}) {
  if (
    error?.code === 'profile/not-found'
    || error?.code?.startsWith('department/')
    || error?.code?.startsWith('auth/')
  ) {
    return error
  }
  const hasCustomTarget = Boolean(options?.path || options?.resourceLabel)
  const targetLabel = options?.resourceLabel || (options?.path ? `Realtime Database path ${options.path}` : '')
  const code = String(error?.code || error?.message || '')
  const rawDetails = `${error?.code || ''} ${error?.message || ''}`
  if (
    code.includes('PERMISSION_DENIED')
    || code === 'permission-denied'
    || code === 'database/permission-denied'
    || code === 'firestore/permission-denied'
    || /permission_denied|permission[- ]denied|client doesn't have permission/i.test(rawDetails)
  ) {
    const message = hasCustomTarget
      ? `Firebase Realtime Database denied access to ${targetLabel}${options?.path && options?.resourceLabel ? ` (${options.path})` : ''}. Check the Realtime Database security rules and your account permissions.`
      : 'Firebase Realtime Database denied access to the signed-in user profile. Check the Realtime Database security rules for users/$uid and the authenticated UID.'
    const wrapped = codedError('database/permission-denied', message, error)
    if (options?.path) {
      wrapped.databasePath = options.path
    }
    return wrapped
  }
  if (
    code.includes('DISCONNECTED')
    || code.includes('NETWORK_ERROR')
    || code.includes('CLIENT_OFFLINE')
    || ['unavailable', 'deadline-exceeded', 'cancelled', 'database/network-failed'].includes(code)
  ) {
    const message = hasCustomTarget
      ? `The Realtime Database resource ${targetLabel} could not be reached because of a network or service availability error. Check the connection and retry.`
      : 'The Realtime Database profile could not be reached because of a network or service availability error. Check the connection and retry.'
    return codedError('database/network-failed', message, error)
  }
  if (code.startsWith('app-check/') || code.startsWith('appCheck/')) {
    return codedError(
      'app-check/failed',
      'Firebase App Check could not verify this request. Check the App Check provider configuration and retry.',
      error,
    )
  }
  return codedError(
    'database/read-failed',
    hasCustomTarget
      ? `Firebase Realtime Database could not load ${targetLabel}${error?.code ? ` (${error.code})` : ''}. Retry, and check Firebase service status if the problem persists.`
      : `Firebase Realtime Database could not load the signed-in user profile${error?.code ? ` (${error.code})` : ''}. Retry, and check Firebase service status if the problem persists.`,
    error,
  )
}

// Alias for backwards compatibility
export const classifyFirestoreError = classifyDatabaseError

export function mapRoleToDisplay(role) {
  const r = String(role || '').toLowerCase().trim().replace(/[\s-]/g, '_')
  if (r === 'super_admin') return 'Super Admin'
  if (r === 'department' || r === 'electricity_department' || r === 'department_admin') return 'Department admin'
  if (r === 'engineer') return 'Engineer'
  if (r === 'field_surveyor' || r === 'surveyor') return 'Field surveyor'
  return 'Applicant'
}

export function mapDisplayToRole(displayRole) {
  const r = String(displayRole || '').toLowerCase().trim()
  if (r === 'super admin' || r === 'super_admin') return ROLES.SUPER_ADMIN
  if (r === 'department admin' || r === 'department' || r === 'electricity_department') return ROLES.ELECTRICITY_DEPARTMENT
  if (r === 'engineer') return ROLES.ENGINEER
  if (r === 'field surveyor' || r === 'surveyor' || r === 'field_surveyor') return ROLES.FIELD_SURVEYOR
  return ROLES.APPLICANT
}

export function mapStatusToDisplay(status) {
  const s = String(status || '').toLowerCase().trim()
  if (s === 'active' || s === 'approved') return 'Active'
  if (s === 'suspended') return 'Suspended'
  if (s === 'rejected') return 'Rejected'
  return 'Pending'
}

export async function getUserProfile(uid) {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
  if (!uid) {
    throw new Error('A user ID is required to fetch a profile.')
  }

  const userRef = child(ref(database), `users/${uid}`)
  try {
    const snapshot = await get(userRef)
    if (!snapshot.exists()) {
      return null
    }
    return snapshot.val()
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

export async function ensureUserProfile(user, { fullName = '', phoneNumber = '' } = {}) {
  if (!user || !user.uid) {
    throw new Error('An authenticated Firebase user is required.')
  }
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  const cleanName = fullName.trim() || user.displayName || user.email?.split('@')[0] || 'User'
  const cleanPhone = phoneNumber.trim() || user.phoneNumber || ''

  try {
    const result = await callBackend('createApplicantProfile', {
      fullName: cleanName,
      phoneNumber: cleanPhone,
    })
    if (!result?.profile || result.profile.uid !== user.uid) {
      throw new Error('The Firebase profile service returned a profile for a different account.')
    }
    return result
  } catch (backendError) {
    if (!isCloudFunctionUnavailableError(backendError)) {
      throw backendError
    }

    console.warn('Cloud Functions unavailable. Performing Realtime Database profile creation fallback:', backendError?.message || backendError)

    const userRef = child(ref(database), `users/${user.uid}`)
    const snapshot = await get(userRef)
    if (snapshot.exists()) {
      return { profile: snapshot.val(), created: false }
    }

    const now = Date.now()
    const newProfile = {
      uid: user.uid,
      email: (user.email || '').toLowerCase().trim(),
      fullName: cleanName,
      name: cleanName,
      phoneNumber: cleanPhone,
      photoURL: user.photoURL || null,
      provider: user.providerData?.[0]?.providerId || 'password',
      role: 'applicant',
      accountStatus: 'pending',
      emailVerified: Boolean(user.emailVerified),
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    }

    await update(userRef, newProfile)
    return { profile: newProfile, created: true }
  }
}

export async function markUserEmailVerified(uid, additionalFields = {}) {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
  if (!uid) {
    throw new Error('A user ID is required to update email verification.')
  }
  const userRef = child(ref(database), `users/${uid}`)
  const cleanFields = {}
  if (additionalFields && typeof additionalFields === 'object') {
    for (const [k, v] of Object.entries(additionalFields)) {
      if (v !== undefined && v !== null && v !== '') {
        cleanFields[k] = v
      }
    }
  }
  await update(userRef, {
    emailVerified: true,
    ...cleanFields,
    updatedAt: Date.now(),
  })
  return { uid, emailVerified: true, ...cleanFields }
}

export async function fetchPlatformUsers() {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
  try {
    const usersRef = child(ref(database), 'users')
    const snapshot = await get(usersRef)
    if (!snapshot.exists()) return []
    const usersMap = snapshot.val() || {}
    return mapPlatformUsers(usersMap)
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

export function mapPlatformUsers(usersMap) {
  if (!usersMap || typeof usersMap !== 'object') return []
  return Object.entries(usersMap)
    .filter(([uid, data]) => data && (data.uid === uid || !data.uid || data.id === uid))
    .map(([uid, data]) => {
      const roleStr = String(data.role || 'applicant').toLowerCase()
      const statusStr = String(data.accountStatus || data.status || 'pending').toLowerCase()
      const displayRole = mapRoleToDisplay(roleStr)
      const displayStatus = mapStatusToDisplay(statusStr)

      // Resolve authoritative organization and department identifiers
      const rawDeptId = (data.departmentId || data.verification?.departmentId || '').trim()
      const rawOrgId = (data.organizationId || data.verification?.organizationId || '').trim()
      const resolvedOrgId = rawOrgId || (rawDeptId.startsWith('ORG-') ? rawDeptId : null)
      const resolvedDeptId = rawDeptId || rawOrgId || null

      // Build safe documents array without exposing private raw buffers or unneeded sensitive internals
      const rawDocs = Array.isArray(data.documents)
        ? data.documents
        : Array.isArray(data.verification?.documents)
        ? data.verification.documents
        : []

      const documents = rawDocs.map((doc, idx) => {
        if (!doc || typeof doc !== 'object') return null
        return {
          id: doc.id || `DOC-${idx}`,
          name: doc.name || 'Document',
          type: doc.type || doc.contentType || '',
          category: doc.category || doc.type || 'General',
          size: doc.size || 0,
          uploadedAt: doc.uploadedAt || null,
          dataUrl: doc.dataUrl || doc.url || null,
        }
      }).filter(Boolean)

      // Preserve verification dossier with backward compatibility for legacy records
      const verification = data.verification
        ? {
            ...data.verification,
            organizationId: data.verification.organizationId || resolvedOrgId,
            departmentId: data.verification.departmentId || resolvedDeptId,
            organizationName: data.verification.organizationName || data.organizationName || data.department || '',
            qualification: data.verification.qualification || data.qualification || '',
            branch: data.verification.branch || data.branch || '',
            collegeName: data.verification.collegeName || data.collegeName || data.institution || '',
            graduationYear: data.verification.graduationYear || data.graduationYear || null,
            yearsOfExperience: data.verification.yearsOfExperience ?? data.yearsOfExperience ?? data.verification.experienceYears ?? data.experienceYears ?? 0,
            designation: data.verification.designation || data.designation || '',
            employeeId: data.verification.employeeId || data.employeeId || '',
            documents: Array.isArray(data.verification.documents) && data.verification.documents.length > 0 ? data.verification.documents : documents,
          }
        : (data.qualification || resolvedOrgId || documents.length > 0
            ? {
                qualificationStatus: data.qualificationStatus || 'PENDING',
                employmentStatus: data.employmentStatus || 'PENDING',
                identityStatus: data.identityStatus || 'PENDING',
                qualification: data.qualification || '',
                branch: data.branch || '',
                collegeName: data.collegeName || data.institution || '',
                graduationYear: data.graduationYear || null,
                yearsOfExperience: data.yearsOfExperience ?? data.experienceYears ?? 0,
                organizationId: resolvedOrgId,
                organizationName: data.organizationName || data.department || '',
                designation: data.designation || '',
                employeeId: data.employeeId || '',
                documents,
              }
            : null)

      return {
        ...data,
        id: uid,
        uid,
        name: data.fullName || data.name || data.displayName || data.email?.split('@')[0] || 'User',
        fullName: data.fullName || data.name || data.displayName || '',
        email: data.email || '—',
        role: displayRole,
        department: data.department || data.departmentName || data.organizationName || verification?.organizationName || resolvedDeptId || (roleStr === 'super_admin' ? 'Platform-wide' : 'Pending assignment'),
        status: displayStatus,
        lastActive: data.lastLoginAt ? new Date(data.lastLoginAt).toLocaleDateString() : (data.lastActive || 'Recently active'),
        submitted: data.createdAt ? new Date(data.createdAt).toLocaleDateString() : (data.submitted || 'Recently'),
        rawRole: roleStr,
        rawStatus: statusStr,
        accountStatus: data.accountStatus || statusStr,
        organizationId: resolvedOrgId,
        departmentId: resolvedDeptId,
        organizationName: data.organizationName || data.department || (verification?.organizationName) || '',
        designation: data.designation || verification?.designation || '',
        employeeId: data.employeeId || verification?.employeeId || '',
        qualification: data.qualification || verification?.qualification || '',
        branch: data.branch || verification?.branch || '',
        collegeName: data.collegeName || data.institution || verification?.collegeName || '',
        graduationYear: data.graduationYear || verification?.graduationYear || null,
        yearsOfExperience: data.yearsOfExperience ?? verification?.yearsOfExperience ?? data.experienceYears ?? verification?.experienceYears ?? null,
        verification,
        documents,
        isRealtimeDatabaseUser: true,
      }
    })
}

export function subscribePlatformUsers(onUsers, onError) {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  return onValue(
    child(ref(database), 'users'),
    (snapshot) => onUsers(snapshot.exists() ? mapPlatformUsers(snapshot.val() || {}) : []),
    (error) => onError(classifyDatabaseError(error)),
  )
}

/**
 * Evaluates whether a department registry record is explicitly an organization entity.
 * An organization record possesses explicit organization indicators (category, registrationNumber,
 * isOrganization, entityType) and does not represent a sub-department with a distinct departmentCode
 * or parent organizationId.
 *
 * @param {Object|null} record
 * @returns {boolean}
 */
export function isExplicitOrganizationRecord(record) {
  if (!record || typeof record !== 'object') return false
  if (record.isOrganization === true || record.entityType === 'organization' || record.type === 'organization') {
    return true
  }
  // Record from submitOrganizationVerification has category / registrationNumber / representative
  if ((record.registrationNumber || record.category || record.organizationCategory) && !record.departmentCode) {
    if (!record.organizationId || record.organizationId === record.id) {
      return true
    }
  }
  return false
}

/**
 * Resolves the authoritative organization ID from a department record.
 * Inspects the /departments data model and identifies its authoritative organization relationship field (`organizationId`).
 *
 * @param {Object|null} deptRecord
 * @returns {string} Authoritative organization ID or empty string.
 */
export function getAuthoritativeOrgIdFromDepartment(deptRecord) {
  if (!deptRecord || typeof deptRecord !== 'object') return ''
  // 1. Authoritative organization relationship field on department
  if (deptRecord.organizationId && typeof deptRecord.organizationId === 'string' && deptRecord.organizationId.trim()) {
    return deptRecord.organizationId.trim()
  }
  // 2. Explicit organization record where .id is genuinely the organization ID
  if (isExplicitOrganizationRecord(deptRecord)) {
    return String(deptRecord.id || '').trim()
  }
  return ''
}

/**
 * Resolves caller organization ID and department ID into distinct, authenticated variables.
 * Never uses resolvedOrganization.id as organization ID unless its schema explicitly identifies it as one.
 * Preserves the caller's actual department ID separately.
 *
 * @param {Object} context
 * @returns {{ callerOrgId: string, callerDeptId: string }}
 */
export function resolveCallerScope({
  user = null,
  claims = null,
  resolvedOrganization = null,
  canonicalDepartments = [],
  isSuperAdmin = false,
} = {}) {
  if (isSuperAdmin) {
    return { callerOrgId: '', callerDeptId: '' }
  }

  // 1. Caller Department ID: strictly from authenticated profile or verified department record
  const profileDeptId = (
    user?.departmentId ||
    claims?.departmentId ||
    user?.verification?.departmentId ||
    ''
  ).trim()

  const deptFromResolved = (resolvedOrganization && !isExplicitOrganizationRecord(resolvedOrganization))
    ? String(resolvedOrganization.id || resolvedOrganization.departmentId || '').trim()
    : ''

  const callerDeptId = profileDeptId || deptFromResolved || ''

  // 2. Caller Organization ID: strictly from trusted profile or authoritative department-to-org relationship
  const profileOrgId = (
    user?.organizationId ||
    claims?.organizationId ||
    user?.verification?.organizationId ||
    ''
  ).trim()

  let authoritativeOrgId = profileOrgId

  if (!authoritativeOrgId && resolvedOrganization) {
    authoritativeOrgId = getAuthoritativeOrgIdFromDepartment(resolvedOrganization)
  }

  if (!authoritativeOrgId && callerDeptId && Array.isArray(canonicalDepartments)) {
    const matchDept = canonicalDepartments.find(
      (d) => (d?.id && d.id === callerDeptId) || (d?.departmentId && d.departmentId === callerDeptId)
    )
    if (matchDept) {
      authoritativeOrgId = getAuthoritativeOrgIdFromDepartment(matchDept)
    }
  }

  return {
    callerOrgId: authoritativeOrgId || '',
    callerDeptId: callerDeptId || '',
  }
}

/**
 * Evaluates candidate users against field surveyor eligibility and cross-organization isolation rules.
 *
 * Requirements:
 * 1. Correct Field Surveyor role (field_surveyor or surveyor).
 * 2. Active account status (not pending, suspended, or rejected).
 * 3. Approved identity verification (VERIFIED, APPROVED, ACTIVE).
 * 4. Approved employment verification (VERIFIED, APPROVED, ACTIVE).
 * 5. Valid organization ownership matching callerOrgId (when declared).
 * 6. Valid department ownership matching callerDeptId (when applicable).
 * 7. Strict cross-organization isolation (surveyorOrgId !== callerOrgId is excluded).
 *
 * @param {Array<Object>} canonicalUsers
 * @param {Object} context
 * @returns {Array<Object>} Filtered eligible field surveyors.
 */
export function filterDepartmentFieldSurveyors(canonicalUsers, {
  isSuperAdmin = false,
  user = null,
  claims = null,
  resolvedOrganization = null,
  canonicalDepartments = [],
  callerOrgId: providedCallerOrgId = null,
  callerDeptId: providedCallerDeptId = null,
  authenticatedDepartmentId = '',
} = {}) {
  // If callerOrgId and callerDeptId are not provided, resolve them authoritatively
  let callerOrgId = providedCallerOrgId
  let callerDeptId = providedCallerDeptId

  if (callerOrgId === null || callerDeptId === null) {
    const resolved = resolveCallerScope({
      user,
      claims,
      resolvedOrganization,
      canonicalDepartments,
      isSuperAdmin,
    })
    if (callerOrgId === null) callerOrgId = resolved.callerOrgId
    if (callerDeptId === null) callerDeptId = resolved.callerDeptId
  }

  // Fallback for authenticatedDepartmentId if provided directly and callerDeptId is empty
  if (!callerDeptId && authenticatedDepartmentId && !isSuperAdmin) {
    if (resolvedOrganization && isExplicitOrganizationRecord(resolvedOrganization) && authenticatedDepartmentId === resolvedOrganization.id) {
      if (!callerOrgId) callerOrgId = authenticatedDepartmentId
    } else {
      callerDeptId = authenticatedDepartmentId
    }
  }

  const filtered = (canonicalUsers || []).filter((u) => {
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

    // Verification checks: surveyor must have approved identity verification and approved employment verification
    // Missing or pending verification values must NOT be treated as approved.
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

    // Authoritative surveyor organization and department identifiers:
    let surveyorOrgId = (
      u.organizationId ||
      u.verification?.organizationId ||
      ''
    ).trim()
    const surveyorDeptId = (
      u.departmentId ||
      u.verification?.departmentId ||
      ''
    ).trim()

    // If canonicalDepartments are available, resolve surveyor's true organization
    if (Array.isArray(canonicalDepartments) && canonicalDepartments.length > 0) {
      const deptLookupKey = surveyorDeptId || surveyorOrgId
      if (deptLookupKey) {
        const matchDept = canonicalDepartments.find(
          (d) => (d?.id && (d.id === deptLookupKey || d.id === surveyorDeptId || d.id === surveyorOrgId)) ||
                 (d?.departmentId && (d.departmentId === deptLookupKey || d.departmentId === surveyorDeptId || d.departmentId === surveyorOrgId)) ||
                 (d?.name && u.department && d.name === u.department)
        )
        if (matchDept) {
          const parentOrg = getAuthoritativeOrgIdFromDepartment(matchDept)
          if (parentOrg) {
            surveyorOrgId = parentOrg
          }
        }
      }
    }

    // Cross-organization protection: If both caller and surveyor declare organization IDs, they MUST match
    const crossOrgMismatch = Boolean(!isSuperAdmin && callerOrgId && surveyorOrgId && surveyorOrgId !== callerOrgId)

    // 1. Organization-level match: surveyor belongs to caller's organization
    const matchesOrg = Boolean(callerOrgId) && (
      surveyorOrgId === callerOrgId ||
      (u.department && (u.department === resolvedOrganization?.name || u.department === callerOrgId))
    )

    // 2. Department-level match: surveyor belongs to caller's department
    const matchesDeptId = Boolean(callerDeptId) && (
      surveyorDeptId === callerDeptId ||
      (u.department && u.department === callerDeptId)
    )

    // 3. Strict isolation: Super Admin, or verified match at organization or department level.
    // Missing organization/department context on caller is strictly rejected.
    const matchesDept = isSuperAdmin || (Boolean(callerOrgId || callerDeptId) && (matchesOrg || matchesDeptId))

    return isSurveyor && isActive && isVerificationValid && !crossOrgMismatch && matchesDept
  })

  logDiagnostic('DEPARTMENT_FIELD_SURVEYORS_RESULT', {
    totalEvaluated: (canonicalUsers || []).length,
    eligibleSurveyorsCount: filtered.length,
    surveyors: filtered.map((s) => ({
      uid: s.uid || s.id,
      name: s.name,
      role: s.role,
      rawRole: s.rawRole,
      orgId: s.organizationId,
      deptId: s.departmentId,
    })),
  })

  return filtered
}

/**
 * Subscribes to users belonging to a specific verified department or organization.
 * Matches Realtime Database security rules for department and engineer roles.
 * Queries authorized departmentId and organizationId indexes to discover all certified
 * personnel belonging to the authenticated organization or department.
 *
 * @param {string|{departmentId?: string, organizationId?: string, user?: Object, claims?: Object}} departmentOrOrgId
 * @param {(users: Array<Object>, meta?: Object) => void} onUsers
 * @param {(err: Error, meta?: Object) => void} [onError]
 * @param {Object} [callerContext] - Optional caller authorization context { user, claims, isSuperAdmin, callerDeptId, callerOrgId }
 * @returns {() => void}
 */
export function subscribeDepartmentUsers(departmentOrOrgId, onUsers, onError, callerContext = {}) {
  if (!database || !departmentOrOrgId) {
    logDiagnostic('SUBSCRIBE_USERS_EARLY_EXIT', {
      hasDatabase: Boolean(database),
      departmentOrOrgId,
    })
    return () => {}
  }

  // 1. Resolve target IDs distinctly without assuming ORG- prefix proves organization
  let deptTarget = ''
  let orgTarget = ''

  if (typeof departmentOrOrgId === 'object') {
    deptTarget = (departmentOrOrgId.departmentId || '').trim()
    orgTarget = (departmentOrOrgId.organizationId || '').trim()
  } else {
    // If a primitive string was passed, do not assume 'ORG-' prefix proves ownership.
    const strVal = String(departmentOrOrgId || '').trim()
    const callerDept = (callerContext?.user?.departmentId || callerContext?.callerDeptId || '').trim()
    const callerOrg = (callerContext?.user?.organizationId || callerContext?.callerOrgId || '').trim()

    if (callerDept && strVal === callerDept) {
      deptTarget = strVal
    } else if (callerOrg && strVal === callerOrg) {
      orgTarget = strVal
    } else if (strVal.startsWith('ED-')) {
      deptTarget = strVal
    } else if (strVal.startsWith('ORG-')) {
      orgTarget = strVal
    } else {
      deptTarget = strVal
    }
  }

  // 2. Enforce query authorization strictly under existing Realtime Database security rules:
  // Security rule on /users:
  //   root.child('users').child(auth.uid).child('accountStatus').val() === 'active' &&
  //   (root.child('users').child(auth.uid).child('role').val() === 'super_admin' ||
  //     ((role === 'department' || role === 'engineer') &&
  //       ((query.orderByChild == 'departmentId' && hasChild('departmentId') && query.equalTo == ...departmentId.val()) ||
  //        (query.orderByChild == 'organizationId' && hasChild('organizationId') && query.equalTo == ...organizationId.val()))))

  const caller = callerContext?.user || (typeof departmentOrOrgId === 'object' ? (departmentOrOrgId.user || departmentOrOrgId.callerProfile) : null)
  const callerClaims = callerContext?.claims || (typeof departmentOrOrgId === 'object' ? departmentOrOrgId.claims : null) || caller?.claims
  const isSuperAdmin = callerContext?.isSuperAdmin === true ||
                       (caller?.role || '').toLowerCase().replace(/[\s-]/g, '_') === 'super_admin' ||
                       (callerClaims?.role || '').toLowerCase().replace(/[\s-]/g, '_') === 'super_admin'

  let executeDeptQuery = Boolean(deptTarget)
  let executeOrgQuery = Boolean(orgTarget)

  if (!isSuperAdmin && caller) {
    const callerProfileDeptId = (caller.departmentId || callerClaims?.departmentId || caller.verification?.departmentId || '').trim()
    const callerProfileOrgId = (caller.organizationId || callerClaims?.organizationId || caller.verification?.organizationId || '').trim()

    // Department query: Only authorized if caller has departmentId in profile matching target
    if (deptTarget) {
      if (!callerProfileDeptId || callerProfileDeptId !== deptTarget) {
        logDiagnostic('SUBSCRIBE_USERS_UNAUTHORIZED_DEPT', { deptTarget, callerProfileDeptId })
        executeDeptQuery = false
      }
    }

    // Organization query: Only authorized if caller has organizationId in profile matching target.
    // If caller profile lacks organizationId, do NOT send unauthorized organization query!
    if (orgTarget) {
      if (!callerProfileOrgId || callerProfileOrgId !== orgTarget) {
        logDiagnostic('SUBSCRIBE_USERS_UNAUTHORIZED_ORG', { orgTarget, callerProfileOrgId })
        executeOrgQuery = false
      }
    }
  }

  if (!executeDeptQuery && !executeOrgQuery) {
    logDiagnostic('SUBSCRIBE_USERS_NO_AUTHORIZED_TARGETS', {
      departmentOrOrgId,
      deptTarget,
      orgTarget,
    })
    return () => {}
  }

  const usersRef = child(ref(database), 'users')

  let deptUsersMap = new Map()
  let orgUsersMap = new Map()
  let deptError = null
  let orgError = null
  let deptCompleted = false
  let orgCompleted = false

  const emit = () => {
    const combined = new Map()
    for (const [uid, user] of deptUsersMap.entries()) {
      combined.set(uid, user)
    }
    for (const [uid, user] of orgUsersMap.entries()) {
      if (combined.has(uid)) {
        combined.set(uid, { ...combined.get(uid), ...user })
      } else {
        combined.set(uid, user)
      }
    }
    const combinedList = Array.from(combined.values())
    const combinedHasSurveyor = combinedList.some(
      (u) => (u.rawRole || u.role || '').toLowerCase().includes('surveyor')
    )
    const meta = {
      isPartial: Boolean(deptError || orgError),
      isComplete: (!executeDeptQuery || deptCompleted) && (!executeOrgQuery || orgCompleted) && !deptError && !orgError,
      hasError: Boolean(deptError || orgError),
      deptError,
      orgError,
      activeError: orgError || deptError || null,
      deptCount: deptUsersMap.size,
      orgCount: orgUsersMap.size,
      combinedCount: combinedList.length,
      combinedHasSurveyor,
    }
    logDiagnostic('SUBSCRIBE_DEPARTMENT_USERS_EMIT', {
      deptUsersCount: deptUsersMap.size,
      orgUsersCount: orgUsersMap.size,
      combinedCount: combinedList.length,
      isPartial: meta.isPartial,
      hasError: meta.hasError,
    })
    onUsers(combinedList, meta)
  }

  const qDept = executeDeptQuery ? query(usersRef, orderByChild('departmentId'), equalTo(deptTarget)) : null
  const qOrg = executeOrgQuery ? query(usersRef, orderByChild('organizationId'), equalTo(orgTarget)) : null

  logDiagnostic('SUBSCRIBE_DEPARTMENT_USERS_INIT', {
    receivedParam: departmentOrOrgId,
    deptTarget,
    orgTarget,
    executingQDept: Boolean(qDept),
    executingQOrg: Boolean(qOrg),
  })

  let unsubDept = null
  let unsubOrg = null

  if (qDept) {
    unsubDept = onValue(
      qDept,
      (snapshot) => {
        deptCompleted = true
        deptError = null
        deptUsersMap = new Map()
        let foundSurveyor = false
        let surveyorSummary = null
        let recordsSummary = []
        if (snapshot.exists()) {
          const val = snapshot.val() || {}
          recordsSummary = Object.entries(val).map(([uid, v]) => ({
            uid,
            role: v?.role,
            rawRole: v?.rawRole,
            accountStatus: v?.accountStatus,
            status: v?.status,
            organizationId: v?.organizationId,
            departmentId: v?.departmentId,
            identityStatus: v?.verification?.identityStatus || v?.identityStatus,
            employmentStatus: v?.verification?.employmentStatus || v?.employmentStatus,
          }))
          for (const v of Object.values(val)) {
            if ((v?.role || '').toLowerCase().includes('surveyor') || (v?.rawRole || '').toLowerCase().includes('surveyor')) {
              foundSurveyor = true
              surveyorSummary = {
                role: v.role,
                rawRole: v.rawRole,
                accountStatus: v.accountStatus,
                status: v.status,
                organizationId: v.organizationId,
                departmentId: v.departmentId,
                identityStatus: v.verification?.identityStatus || v.identityStatus,
                employmentStatus: v.verification?.employmentStatus || v.employmentStatus,
              }
            }
          }
          const list = mapPlatformUsers(val)
          for (const u of list) {
            if (u.uid) deptUsersMap.set(u.uid, u)
          }
        }
        logDiagnostic('Q_DEPT_SNAPSHOT', {
          deptTarget,
          exists: snapshot.exists(),
          recordCount: deptUsersMap.size,
          foundSurveyor,
          surveyorSummary,
          recordsSummary,
        })
        emit()
      },
      (error) => {
        deptCompleted = true
        deptError = classifyDatabaseError(error)
        logDiagnostic('Q_DEPT_ERROR', {
          deptTarget,
          errorCode: error?.code,
          errorMessage: error?.message,
        })
        const meta = {
          isPartial: orgUsersMap.size > 0,
          deptError,
          orgError,
          activeError: deptError,
        }
        onError?.(deptError, meta)
        emit()
      },
    )
  }

  if (qOrg) {
    unsubOrg = onValue(
      qOrg,
      (snapshot) => {
        orgCompleted = true
        orgError = null
        orgUsersMap = new Map()
        let foundSurveyor = false
        let surveyorSummary = null
        let recordsSummary = []
        if (snapshot.exists()) {
          const val = snapshot.val() || {}
          recordsSummary = Object.entries(val).map(([uid, v]) => ({
            uid,
            role: v?.role,
            rawRole: v?.rawRole,
            accountStatus: v?.accountStatus,
            status: v?.status,
            organizationId: v?.organizationId,
            departmentId: v?.departmentId,
            identityStatus: v?.verification?.identityStatus || v?.identityStatus,
            employmentStatus: v?.verification?.employmentStatus || v?.employmentStatus,
          }))
          for (const v of Object.values(val)) {
            if ((v?.role || '').toLowerCase().includes('surveyor') || (v?.rawRole || '').toLowerCase().includes('surveyor')) {
              foundSurveyor = true
              surveyorSummary = {
                role: v.role,
                rawRole: v.rawRole,
                accountStatus: v.accountStatus,
                status: v.status,
                organizationId: v.organizationId,
                departmentId: v.departmentId,
                identityStatus: v.verification?.identityStatus || v.identityStatus,
                employmentStatus: v.verification?.employmentStatus || v.employmentStatus,
              }
            }
          }
          const list = mapPlatformUsers(val)
          for (const u of list) {
            if (u.uid) orgUsersMap.set(u.uid, u)
          }
        }
        logDiagnostic('Q_ORG_SNAPSHOT', {
          orgTarget,
          exists: snapshot.exists(),
          recordCount: orgUsersMap.size,
          foundSurveyor,
          surveyorSummary,
          recordsSummary,
        })
        emit()
      },
      (error) => {
        orgCompleted = true
        orgError = classifyDatabaseError(error)
        logDiagnostic('Q_ORG_ERROR', {
          orgTarget,
          errorCode: error?.code,
          errorMessage: error?.message,
        })
        const meta = {
          isPartial: deptUsersMap.size > 0,
          deptError,
          orgError,
          activeError: orgError,
        }
        onError?.(orgError, meta)
        emit()
      },
    )
  }

  return () => {
    try {
      if (qDept) off(qDept)
      if (qOrg) off(qOrg)
    } catch {
      // fallback
    }
    if (typeof unsubDept === 'function') unsubDept()
    if (typeof unsubOrg === 'function') unsubOrg()
  }
}

export async function approveUserProfile(uid, { status = 'active', role = 'engineer', departmentId = '', notes = '' } = {}, adminUser = null) {
  const normalizedStatus = status.toLowerCase() === 'approved' ? 'active' : status.toLowerCase()
  if (normalizedStatus !== 'active') {
    throw new Error('Use rejectUserProfile for rejected accounts.')
  }
  const targetRole = mapDisplayToRole(role)

  try {
    const result = await callBackend('approveAccount', {
      uid,
      role: targetRole,
      departmentId: (departmentId || '').trim(),
      notes: notes.trim(),
    })
    dispatchAccountStatusNotification(uid, { status: result.accountStatus, role: result.role, notes: notes.trim() }, adminUser || auth?.currentUser)
    return { uid, accountStatus: result.accountStatus, role: result.role }
  } catch (backendError) {
    if (!isCloudFunctionUnavailableError(backendError)) {
      throw backendError
    }

    console.warn('Cloud Functions unavailable. Performing Realtime Database approval fallback with Super Admin permissions:', backendError?.message || backendError)

    if (!database) {
      throw new Error('Firebase Realtime Database is not configured.', { cause: backendError })
    }
    const userRef = child(ref(database), `users/${uid}`)
    const snapshot = await get(userRef)
    if (!snapshot.exists()) {
      throw new Error('The requested user profile was not found in Realtime Database.', { cause: backendError })
    }

    const existing = snapshot.val() || {}
    const updates = {
      accountStatus: 'active',
      role: targetRole,
      rawRole: targetRole,
      approvedAt: Date.now(),
      updatedAt: Date.now(),
      approvedBy: adminUser?.uid || auth?.currentUser?.uid || 'super_admin',
      ...(notes.trim() ? { decisionNotes: notes.trim() } : {}),
    }

    const targetDeptId = (departmentId || existing.departmentId || '').trim()
    if (targetDeptId) {
      updates.departmentId = targetDeptId
      try {
        const deptSnap = await get(child(ref(database), `departments/${targetDeptId}`))
        if (deptSnap.exists()) {
          const deptVal = deptSnap.val()
          if (deptVal?.organizationId) {
            updates.organizationId = deptVal.organizationId
          }
          if (deptVal?.name && !existing.department) {
            updates.department = deptVal.name
          }
        }
      } catch (err) {
        console.warn('[approveUserProfile] Error fetching department for organizationId resolution:', err?.message)
      }
    }

    await update(userRef, updates)
    dispatchAccountStatusNotification(uid, { status: 'active', role: targetRole, notes: notes.trim() }, adminUser || auth?.currentUser)
    return { uid, accountStatus: 'active', role: targetRole }
  }
}

export async function rejectUserProfile(uid, { notes = '' } = {}) {
  try {
    const result = await callBackend('rejectAccount', {
      uid,
      notes: notes.trim(),
    })
    dispatchAccountStatusNotification(uid, { status: result.accountStatus, notes: notes.trim() }, auth?.currentUser)
    return { uid, accountStatus: result.accountStatus }
  } catch (backendError) {
    if (!isCloudFunctionUnavailableError(backendError)) {
      throw backendError
    }

    console.warn('Cloud Functions unavailable. Performing Realtime Database rejection fallback with Super Admin permissions:', backendError?.message || backendError)

    if (!database) {
      throw new Error('Firebase Realtime Database is not configured.', { cause: backendError })
    }
    const userRef = child(ref(database), `users/${uid}`)
    const snapshot = await get(userRef)
    if (!snapshot.exists()) {
      throw new Error('The requested user profile was not found in Realtime Database.', { cause: backendError })
    }

    const updates = {
      accountStatus: 'rejected',
      rejectedAt: Date.now(),
      updatedAt: Date.now(),
      rejectedBy: auth?.currentUser?.uid || 'super_admin',
      ...(notes.trim() ? { decisionNotes: notes.trim() } : {}),
    }

    await update(userRef, updates)
    dispatchAccountStatusNotification(uid, { status: 'rejected', notes: notes.trim() }, auth?.currentUser)
    return { uid, accountStatus: 'rejected' }
  }
}

export async function updateUserRoleInDatabase(uid, newRole, { departmentId = '', organizationId = '' } = {}) {
  const targetRole = mapDisplayToRole(newRole)
  const cleanUid = (uid || '').trim()
  const cleanDeptId = (departmentId || '').trim()
  const cleanOrgId = (organizationId || '').trim()

  try {
    const result = await callBackend('updateUserRole', {
      uid: cleanUid,
      role: targetRole,
      departmentId: cleanDeptId,
      organizationId: cleanOrgId,
    })
    return {
      uid: cleanUid,
      role: result?.role || targetRole,
      rawRole: result?.rawRole || result?.role || targetRole,
      departmentId: result?.departmentId || cleanDeptId || null,
      organizationId: result?.organizationId || cleanOrgId || null,
    }
  } catch (backendError) {
    if (!isCloudFunctionUnavailableError(backendError)) {
      throw backendError
    }

    console.warn('Cloud Functions unavailable. Performing Realtime Database role update fallback with Super Admin permissions:', backendError?.message || backendError)

    if (!database) {
      throw new Error('Firebase Realtime Database is not configured.', { cause: backendError })
    }
    const userRef = child(ref(database), `users/${cleanUid}`)
    const snapshot = await get(userRef)
    if (!snapshot.exists()) {
      throw new Error('The requested user profile was not found in Realtime Database.', { cause: backendError })
    }

    const existing = snapshot.val() || {}
    const updates = {
      role: targetRole,
      rawRole: targetRole,
      updatedAt: Date.now(),
    }

    // Ensure database rules .validate fields are guaranteed in newData
    if (!existing.uid) updates.uid = cleanUid
    if (!existing.email && existing.email !== '') updates.email = existing.email || ''
    if (!existing.accountStatus) updates.accountStatus = existing.status || 'active'

    const targetDeptId = (cleanDeptId || existing.departmentId || '').trim()
    let resolvedOrgId = (cleanOrgId || existing.organizationId || existing.verification?.organizationId || '').trim()

    if (targetDeptId) {
      if (targetDeptId.startsWith('ORG-')) {
        if (!resolvedOrgId) {
          resolvedOrgId = targetDeptId
        }
      } else {
        updates.departmentId = targetDeptId
        if (!resolvedOrgId) {
          try {
            const deptSnap = await get(child(ref(database), `departments/${targetDeptId}`))
            if (deptSnap.exists()) {
              const deptVal = deptSnap.val()
              if (deptVal?.organizationId) {
                resolvedOrgId = deptVal.organizationId
              }
              if (deptVal?.name && !existing.department) {
                updates.department = deptVal.name
              }
            }
          } catch (err) {
            console.warn('[updateUserRoleInDatabase] Error resolving department organizationId:', err?.message)
          }
        }
      }
    }
    if (resolvedOrgId) {
      updates.organizationId = resolvedOrgId
    }

    await update(userRef, updates)
    return {
      uid: cleanUid,
      role: targetRole,
      rawRole: targetRole,
      departmentId: updates.departmentId || existing.departmentId || null,
      organizationId: resolvedOrgId || null,
      department: updates.department || existing.department || null,
    }
  }
}

/**
 * Authorized Super Admin workflow to assign a user to an electricity department.
 * Fetches the department record, retrieves its authoritative parent organizationId,
 * and atomically updates the user's profile with departmentId, organizationId, and department name.
 *
 * @param {string} uid - User identifier.
 * @param {string} departmentId - Department identifier.
 * @param {Object} [options]
 * @param {string} [options.role] - Role to assign (defaults to 'department').
 * @param {string} [options.organizationId] - Optional explicit organizationId override.
 * @param {Object} [currentUser] - Authenticated Super Admin caller.
 * @returns {Promise<Object>} Updated profile details.
 */
export async function assignUserToDepartment(uid, departmentId, { role = 'department', organizationId = '' } = {}, currentUser = null) {
  const actor = currentUser || auth?.currentUser
  const actorRole = (actor?.role || actor?.rawRole || actor?.claims?.role || 'super_admin').toLowerCase().replace('-', '_')

  if (actorRole !== 'super_admin') {
    const error = new Error('Unauthorized: Only Super Admin can assign users to departments.')
    error.code = 'permission-denied'
    throw error
  }

  if (!uid || typeof uid !== 'string' || !uid.trim()) {
    throw new Error('Valid User UID is required.')
  }
  if (!departmentId || typeof departmentId !== 'string' || !departmentId.trim()) {
    throw new Error('Valid Department ID is required.')
  }

  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  const cleanUid = uid.trim()
  const cleanDeptId = departmentId.trim()
  const now = Date.now()

  let deptData = null
  let resolvedOrgId = (organizationId || '').trim()
  let deptName = ''
  let isOrgAssignment = cleanDeptId.startsWith('ORG-')

  if (!isOrgAssignment) {
    const deptRef = child(ref(database), `departments/${cleanDeptId}`)
    const deptSnap = await get(deptRef)
    if (deptSnap.exists()) {
      deptData = deptSnap.val() || {}
      resolvedOrgId = resolvedOrgId || (deptData.organizationId || '').trim()
      deptName = deptData.name || cleanDeptId
    } else {
      // Check if this ID is actually an organization record
      const orgRef = child(ref(database), `organizations/${cleanDeptId}`)
      const orgSnap = await get(orgRef)
      if (orgSnap.exists()) {
        isOrgAssignment = true
        resolvedOrgId = cleanDeptId
        const orgData = orgSnap.val() || {}
        deptName = orgData.name || cleanDeptId
      } else {
        throw new Error(`Department '${cleanDeptId}' not found.`)
      }
    }
  } else {
    resolvedOrgId = cleanDeptId
    try {
      const orgRef = child(ref(database), `organizations/${cleanDeptId}`)
      const orgSnap = await get(orgRef)
      if (orgSnap.exists()) {
        const orgData = orgSnap.val() || {}
        deptName = orgData.name || cleanDeptId
      }
    } catch {
      // optional
    }
  }

  // 2. Fetch user profile
  const userRef = child(ref(database), `users/${cleanUid}`)
  const userSnap = await get(userRef)
  if (!userSnap.exists()) {
    throw new Error(`User profile '${cleanUid}' not found.`)
  }
  const userData = userSnap.val() || {}

  if (!resolvedOrgId) {
    resolvedOrgId = (userData.organizationId || userData.verification?.organizationId || '').trim()
  }

  // 3. Atomically update user profile with departmentId, organizationId, role, and rawRole
  const targetRole = mapDisplayToRole(role) || 'department'
  const userUpdates = {
    role: targetRole,
    rawRole: targetRole,
    updatedAt: now,
  }

  // Ensure database rules .validate fields
  if (!userData.uid) userUpdates.uid = cleanUid
  if (!userData.email && userData.email !== '') userUpdates.email = userData.email || ''
  if (!userData.accountStatus) userUpdates.accountStatus = userData.status || 'active'

  if (isOrgAssignment) {
    userUpdates.organizationId = resolvedOrgId
    if (deptName && !userData.organizationName) {
      userUpdates.organizationName = deptName
    }
    if (userData.departmentId && userData.departmentId !== cleanDeptId) {
      userUpdates.departmentId = userData.departmentId
    }
  } else {
    userUpdates.departmentId = cleanDeptId
    userUpdates.department = deptName || cleanDeptId
    if (resolvedOrgId) {
      userUpdates.organizationId = resolvedOrgId
    }
  }

  await update(userRef, userUpdates)

  // 4. If assigning department admin, also update adminUid on department if appropriate
  if (targetRole === 'department' && deptData && !deptData.adminUid) {
    const deptRef = child(ref(database), `departments/${cleanDeptId}`)
    await update(deptRef, {
      adminUid: cleanUid,
      admin: userData.fullName || userData.name || userData.displayName || 'Department Admin',
      updatedAt: now,
    }).catch(() => {})
  }

  return {
    uid: cleanUid,
    departmentId: userUpdates.departmentId || (!isOrgAssignment ? cleanDeptId : (userData.departmentId || null)),
    organizationId: resolvedOrgId || null,
    role: targetRole,
    rawRole: targetRole,
    department: deptName || userData.department || cleanDeptId,
    updatedAt: now,
  }
}

export async function suspendUserProfile(uid, { reason = '' } = {}, adminUser = null) {
  if (!uid || typeof uid !== 'string' || !uid.trim()) {
    throw new Error('A user ID is required to suspend an account.')
  }
  const cleanReason = (reason || '').trim()
  if (!cleanReason) {
    throw new Error('A mandatory suspension reason is required.')
  }
  const caller = adminUser || auth?.currentUser
  if (!caller) {
    throw new Error('Authentication required: Only Super Administrators can suspend accounts.')
  }
  const role = (caller.role || caller.rawRole || caller.claims?.role || '').toLowerCase().replace('-', '_')
  const status = caller.accountStatus || caller.status || caller.claims?.accountStatus
  if (role !== 'super_admin' || (status && status !== 'active' && status !== 'Active')) {
    throw new Error('Only Super Administrators can suspend accounts.')
  }
  if (caller.uid && caller.uid === uid.trim()) {
    throw new Error('A Super Admin cannot suspend its own account.')
  }
  try {
    const result = await callBackend('suspendAccount', {
      uid: uid.trim(),
      reason: cleanReason,
    })
    dispatchAccountStatusNotification(uid.trim(), { status: result.accountStatus, notes: cleanReason }, caller)
    return { uid: uid.trim(), accountStatus: result.accountStatus }
  } catch (backendError) {
    if (!isCloudFunctionUnavailableError(backendError)) {
      throw backendError
    }

    console.warn('Cloud Functions unavailable. Performing Realtime Database suspension fallback with Super Admin permissions:', backendError?.message || backendError)

    if (!database) {
      throw new Error('Firebase Realtime Database is not configured.', { cause: backendError })
    }
    const userRef = child(ref(database), `users/${uid.trim()}`)
    const snapshot = await get(userRef)
    if (!snapshot.exists()) {
      throw new Error('The requested user profile was not found in Realtime Database.', { cause: backendError })
    }

    const existing = snapshot.val() || {}
    const updates = {
      uid: existing.uid || uid.trim(),
      email: existing.email || '',
      role: existing.role || 'applicant',
      accountStatus: 'suspended',
      status: 'suspended',
      suspendedAt: Date.now(),
      updatedAt: Date.now(),
      suspendedBy: caller?.uid || 'super_admin',
      decisionNotes: cleanReason,
      suspensionReason: cleanReason,
    }

    await update(userRef, updates)
    dispatchAccountStatusNotification(uid.trim(), { status: 'suspended', notes: cleanReason }, caller)
    return { uid: uid.trim(), accountStatus: 'suspended' }
  }
}

export async function reactivateUserProfile(uid, { notes = '' } = {}, adminUser = null) {
  if (!uid || typeof uid !== 'string' || !uid.trim()) {
    throw new Error('A user ID is required to reactivate an account.')
  }
  const caller = adminUser || auth?.currentUser
  if (!caller) {
    throw new Error('Authentication required: Only Super Administrators can reactivate accounts.')
  }
  const role = (caller.role || caller.rawRole || caller.claims?.role || '').toLowerCase().replace('-', '_')
  const status = caller.accountStatus || caller.status || caller.claims?.accountStatus
  if (role !== 'super_admin' || (status && status !== 'active' && status !== 'Active')) {
    throw new Error('Only Super Administrators can reactivate accounts.')
  }
  try {
    const result = await callBackend('reactivateAccount', {
      uid: uid.trim(),
      notes: notes.trim(),
    })
    dispatchAccountStatusNotification(uid.trim(), { status: result.accountStatus, notes: notes.trim() }, caller)
    return { uid: uid.trim(), accountStatus: result.accountStatus }
  } catch (backendError) {
    if (!isCloudFunctionUnavailableError(backendError)) {
      throw backendError
    }

    console.warn('Cloud Functions unavailable. Performing Realtime Database reactivation fallback with Super Admin permissions:', backendError?.message || backendError)

    if (!database) {
      throw new Error('Firebase Realtime Database is not configured.', { cause: backendError })
    }
    const userRef = child(ref(database), `users/${uid.trim()}`)
    const snapshot = await get(userRef)
    if (!snapshot.exists()) {
      throw new Error('The requested user profile was not found in Realtime Database.', { cause: backendError })
    }

    const existing = snapshot.val() || {}
    const updates = {
      uid: existing.uid || uid.trim(),
      email: existing.email || '',
      role: existing.role || 'applicant',
      accountStatus: 'active',
      status: 'active',
      reactivatedAt: Date.now(),
      updatedAt: Date.now(),
      reactivatedBy: caller?.uid || 'super_admin',
      suspensionReason: null,
      suspendedAt: null,
      suspendedBy: null,
      ...(notes.trim() ? { decisionNotes: notes.trim() } : {}),
    }

    await update(userRef, updates)
    dispatchAccountStatusNotification(uid.trim(), { status: 'active', notes: notes.trim() }, caller)
    return { uid: uid.trim(), accountStatus: 'active' }
  }
}


