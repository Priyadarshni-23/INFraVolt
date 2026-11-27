import { child, get, ref } from 'firebase/database'
import { database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import { requireAuthenticatedUid } from './workflowService.js'
import { isOrganizationApproved } from './verificationService.js'

function ownershipError(message, code = 'permission-denied') {
  const error = new Error(message)
  error.code = code
  return error
}

function normalizeRole(role) {
  const normalized = String(role || '').trim().toLowerCase().replace(/-/g, '_')
  return normalized === 'electricity_department' ? 'department' : normalized
}

export async function getApprovedDepartment(departmentId, {
  preloadedDepartments = null,
  db = database,
} = {}) {
  if (!departmentId || typeof departmentId !== 'string' || !departmentId.trim()) {
    throw ownershipError('A verified department ID is required.')
  }
  const cleanId = departmentId.trim()

  // 1. Check in preloaded departments list first if available
  if (Array.isArray(preloadedDepartments)) {
    const found = preloadedDepartments.find((d) => (d?.id || d?.departmentId || '').trim() === cleanId)
    if (found) {
      if (!isOrganizationApproved(found)) {
        throw ownershipError('The owning department must be approved and active.', 'department/not-approved')
      }
      return { id: found.id || cleanId, ...found }
    }
  }

  if (!db) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    const snapshot = await get(child(ref(db), `departments/${cleanId}`))
    if (!snapshot.exists() || !isOrganizationApproved(snapshot.val())) {
      throw ownershipError('The owning department must be approved and active.', 'department/not-approved')
    }
    return { id: snapshot.key, ...snapshot.val() }
  } catch (error) {
    if (error?.code === 'permission-denied' || error?.code === 'department/not-approved') throw error
    const code = String(error?.code || error?.message || '')
    if (code.includes('PERMISSION_DENIED') || code === 'permission-denied') {
      const err = new Error(`Firebase Realtime Database denied access to department '${cleanId}'. Check security rules.`)
      err.code = 'database/permission-denied'
      throw err
    }
    if (
      code.includes('DISCONNECTED')
      || code.includes('NETWORK_ERROR')
      || code.includes('CLIENT_OFFLINE')
      || ['unavailable', 'deadline-exceeded', 'cancelled', 'database/network-failed'].includes(code)
    ) {
      const err = new Error(`The Realtime Database department '${cleanId}' could not be reached because of a network error.`)
      err.code = 'database/network-failed'
      throw err
    }
    throw error
  }
}

export async function getVerifiedUserDepartmentId(currentUser, {
  requiredRole = null,
  requestedDepartmentId = null,
  preloadedDepartments = null,
  db = database,
} = {}) {
  const uid = requireAuthenticatedUid(currentUser)

  let profile = null

  // 1. Check if currentUser already provides an authoritative profile context with matching UID
  const currentStatus = String(currentUser?.accountStatus || currentUser?.status || currentUser?.claims?.accountStatus || '').toLowerCase()
  const currentRole = normalizeRole(currentUser?.role || currentUser?.rawRole || currentUser?.claims?.role)
  const currentDeptId = (
    currentUser?.departmentId
    || currentUser?.organizationId
    || currentUser?.claims?.departmentId
    || currentUser?.claims?.organizationId
    || currentUser?.verification?.organizationId
    || currentUser?.verification?.departmentId
    || ''
  ).trim()

  if (
    currentUser?.uid === uid
    && Boolean(currentStatus)
    && Boolean(currentRole)
    && (currentRole === 'super_admin' || Boolean(currentDeptId) || currentStatus !== 'active')
  ) {
    profile = {
      uid,
      role: currentRole,
      accountStatus: currentStatus,
      departmentId: currentUser.departmentId || currentUser.claims?.departmentId || '',
      organizationId: currentUser.organizationId || currentUser.claims?.organizationId || (currentUser.verification?.organizationId) || '',
      ...currentUser,
    }
  } else {
    // 2. Authoritative fallback: Query Realtime Database at `users/${uid}`
    if (!db) {
      throw new Error('Firebase Realtime Database is not configured.')
    }
    try {
      const snapshot = await get(child(ref(db), `users/${uid}`))
      if (!snapshot.exists()) {
        const notFoundErr = new Error(`Your Firebase account (${uid}) does not have a matching INFraVolt user profile at users/${uid}.`)
        notFoundErr.code = 'profile/not-found'
        throw notFoundErr
      }
      profile = snapshot.val()
    } catch (error) {
      if (error?.code === 'profile/not-found') throw error
      const code = String(error?.code || error?.message || '')
      if (
        code.includes('PERMISSION_DENIED')
        || code === 'permission-denied'
        || code === 'database/permission-denied'
      ) {
        const permErr = new Error('Firebase Realtime Database denied access to the signed-in user profile. Check the Realtime Database security rules for users/$uid and the authenticated UID.')
        permErr.code = 'database/permission-denied'
        throw permErr
      }
      if (
        code.includes('DISCONNECTED')
        || code.includes('NETWORK_ERROR')
        || code.includes('CLIENT_OFFLINE')
        || ['unavailable', 'deadline-exceeded', 'cancelled', 'database/network-failed'].includes(code)
      ) {
        const netErr = new Error('The Realtime Database profile could not be reached because of a network or service availability error. Check the connection and retry.')
        netErr.code = 'database/network-failed'
        throw netErr
      }
      throw classifyDatabaseError(error)
    }
  }

  const role = normalizeRole(profile.role)
  if (String(profile.accountStatus || profile.status || '').toLowerCase() !== 'active') {
    throw ownershipError('The authenticated user account is not active.')
  }
  if (requiredRole && role !== normalizeRole(requiredRole)) {
    throw ownershipError(`Only an active ${requiredRole} account may perform this operation.`)
  }

  let departmentId
  if (role === 'super_admin') {
    departmentId = requestedDepartmentId
  } else if (role === 'department' || role === 'engineer' || role === 'field_surveyor' || role === 'surveyor') {
    const profileDepartmentId = (profile.departmentId || '').trim()
    const profileOrganizationId = (profile.organizationId || (profile.verification?.organizationId) || '').trim()

    let verifiedDepartment = null
    if (profileDepartmentId) {
      if (Array.isArray(preloadedDepartments)) {
        verifiedDepartment = preloadedDepartments.find((d) => (d?.id || d?.departmentId || '').trim() === profileDepartmentId)
      } else if (db) {
        try {
          const snapshot = await get(child(ref(db), `departments/${profileDepartmentId}`))
          if (snapshot.exists()) verifiedDepartment = snapshot.val()
        } catch {
          // ignore lookup failure here; getApprovedDepartment will handle validation
        }
      }
    }

    if (profileDepartmentId && profileOrganizationId && profileDepartmentId !== profileOrganizationId) {
      const deptOrgId = (verifiedDepartment?.organizationId || '').trim()
      // If the department explicitly belongs to profileOrganizationId, they are consistent sub-unit and parent org
      if (!deptOrgId || deptOrgId !== profileOrganizationId) {
        throw ownershipError('The user profile contains conflicting department and organization memberships.')
      }
    }

    departmentId = profileDepartmentId || profileOrganizationId
    if (!departmentId) {
      const err = new Error('The authenticated user profile is not associated with any verified department.')
      err.code = 'department/missing'
      throw err
    }
    if (requestedDepartmentId && requestedDepartmentId !== departmentId && requestedDepartmentId !== profileOrganizationId) {
      throw ownershipError('The requested department does not match the authenticated user membership.')
    }
  } else {
    throw ownershipError('This account is not authorized to establish department ownership.')
  }

  await getApprovedDepartment(departmentId, { preloadedDepartments, db })
  return departmentId
}
