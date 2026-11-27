import {
  child,
  get,
  onValue,
  ref,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import {
  createAuditLog,
  multiPathUpdate,
  snapshotToArray,
} from './dbService.js'
import { createNotification } from './notificationService.js'
import { requireAuthenticatedUid } from './workflowService.js'
import { isOrganizationApproved } from './verificationService.js'

/**
 * In-flight operation lock to prevent duplicate department creations from rapid repeated clicks or concurrent requests.
 */
const pendingDepartmentCreations = new Set()

export function isDepartmentCreationPending(deptName) {
  return pendingDepartmentCreations.has((deptName || '').trim().toLowerCase())
}

export function resetPendingDepartmentCreations() {
  pendingDepartmentCreations.clear()
}

/**
 * Valid operational regions for electricity departments.
 */
export const VALID_REGIONS = ['Western', 'Northern', 'Southern', 'Eastern']

/**
 * Valid department operational statuses.
 */
export const VALID_DEPARTMENT_STATUSES = ['Active', 'Inactive', 'Pending']

/**
 * Validates that Firebase Realtime Database is configured.
 * @throws {Error} If database instance is null.
 */
function assertDatabase() {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
}

/**
 * Generates a standardized department ID (e.g. ED-005).
 * @param {string} [name]
 * @returns {string}
 */
export function generateDepartmentId(name = '') {
  const code = name ? name.split(/\s+/).map((w) => w[0]?.toUpperCase()).join('').slice(0, 4) : 'ED'
  const rand = Math.floor(100 + Math.random() * 900)
  return `${code || 'ED'}-${rand}`
}

/**
 * Subscribes to the real-time department registry at `/departments`.
 *
 * @param {(departments: Array<Object>) => void} onData - Callback receiving parsed departments.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeDepartments(onData, onError) {
  if (!database) {
    console.warn('[departmentService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const deptsRef = child(ref(database), 'departments')
  const unsubscribe = onValue(
    deptsRef,
    (snapshot) => {
      onData(snapshotToArray(snapshot))
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[departmentService] subscribeDepartments error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Fetches all departments once from `/departments`.
 * @returns {Promise<Array<Object>>}
 */
export async function listDepartments() {
  if (!database) {
    console.warn('[departmentService] Firebase Realtime Database is not configured.')
    return []
  }
  try {
    const deptsRef = child(ref(database), 'departments')
    const snapshot = await get(deptsRef)
    return snapshotToArray(snapshot)
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Retrieves a single department by ID from `/departments/{departmentId}`.
 *
 * @param {string} departmentId - Target department ID.
 * @returns {Promise<Object|null>}
 */
export async function getDepartment(departmentId) {
  if (!departmentId || typeof departmentId !== 'string' || !departmentId.trim()) {
    throw new Error('Valid Department ID is required.')
  }
  assertDatabase()

  try {
    const targetRef = child(ref(database), `departments/${departmentId.trim()}`)
    const snap = await get(targetRef)
    if (!snap.exists()) return null
    return { id: snap.key, ...snap.val() }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Creates and persists a new electricity department record under `/departments/{departmentId}`.
 * Enforces authentication, required schema fields, and duplicate prevention.
 *
 * @param {Object} departmentData - Department attributes.
 * @param {string} [departmentData.id] - Optional ID (e.g. 'ED-005').
 * @param {string} departmentData.name - Official department name.
 * @param {string} departmentData.region - Operational region.
 * @param {string} [departmentData.admin] - Administrator display name.
 * @param {string} [departmentData.adminUid] - Administrator Auth UID.
 * @param {string} [departmentData.status] - Status ('Active' | 'Inactive' | 'Pending').
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} Created department record.
 */
export async function createDepartment(departmentData, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Super Admin'
  const actorRole = (currentUser?.role || 'super_admin').toLowerCase().replace('-', '_')

  if (actorRole !== 'super_admin') {
    const error = new Error('Unauthorized: Only Super Admin can register a new electricity department.')
    error.code = 'permission-denied'
    throw error
  }

  if (!departmentData.name || typeof departmentData.name !== 'string' || !departmentData.name.trim()) {
    throw new Error('Department Name is required.')
  }
  if (!departmentData.region || typeof departmentData.region !== 'string' || !departmentData.region.trim()) {
    throw new Error('Operational Region is required.')
  }

  if (departmentData.status && !VALID_DEPARTMENT_STATUSES.includes(departmentData.status)) {
    throw new Error(`Invalid department status '${departmentData.status}'. Must be one of: ${VALID_DEPARTMENT_STATUSES.join(', ')}`)
  }

  const trimmedName = departmentData.name.trim()
  const opKey = trimmedName.toLowerCase()

  if (pendingDepartmentCreations.has(opKey)) {
    throw new Error(`Registration of department '${trimmedName}' is already in progress. Duplicate operation prevented.`)
  }
  pendingDepartmentCreations.add(opKey)

  const deptId = (departmentData.id || departmentData.departmentId || generateDepartmentId(departmentData.name)).trim()

  if (!database) {
    pendingDepartmentCreations.delete(opKey)
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    // Prevent duplicate department ID check
    const targetRef = child(ref(database), `departments/${deptId}`)
    const existingSnap = await get(targetRef)
    if (existingSnap.exists()) {
      throw new Error(`Department ID '${deptId}' already exists in Department Registry. Duplicates are not allowed.`)
    }

    // Check for duplicate department name
    const allDeptsSnap = await get(child(ref(database), 'departments'))
    if (allDeptsSnap.exists()) {
      const existingDepts = Object.values(allDeptsSnap.val())
      const nameConflict = existingDepts.find((d) =>
        d && d.name && d.name.trim().toLowerCase() === opKey
      )
      if (nameConflict) {
        throw new Error(`Department '${trimmedName}' is already registered (ID: ${nameConflict.id || nameConflict.departmentId}). Duplicates are not allowed.`)
      }
    }

    const now = Date.now()
    const orgId = (departmentData.organizationId || departmentData.orgId || '').trim() || null
    const payload = {
      id: deptId,
      departmentId: deptId,
      departmentCode: departmentData.departmentCode?.trim() || deptId,
      name: trimmedName,
      departmentName: trimmedName,
      region: departmentData.region.trim(),
      organizationId: orgId,
      status: departmentData.status?.trim() || 'Active',
      adminUid: departmentData.adminUid || null,
      admin: departmentData.admin?.trim() || departmentData.adminName?.trim() || 'Pending assignment',
      adminName: departmentData.admin?.trim() || departmentData.adminName?.trim() || 'Pending assignment',
      contactEmail: departmentData.contactEmail?.trim() || '',
      contactPhone: departmentData.contactPhone?.trim() || '',
      officeAddress: departmentData.officeAddress?.trim() || departmentData.address?.trim() || '',
      users: Number(departmentData.users) || 0,
      assets: departmentData.assets || '0',
      createdAt: now,
      updatedAt: now,
      createdByUid: actorUid,
      createdByName: actorName,
    }

    await update(targetRef, payload)

    // Synchronize administrative profile if adminUid is provided during creation
    if (payload.adminUid) {
      try {
        const adminUserRef = child(ref(database), `users/${payload.adminUid}`)
        const adminUpdates = {
          departmentId: deptId,
          department: payload.name,
          updatedAt: now,
        }
        if (payload.organizationId) {
          adminUpdates.organizationId = payload.organizationId
        }
        await update(adminUserRef, adminUpdates)
      } catch (adminSyncErr) {
        console.warn('[departmentService] Admin profile update skipped:', adminSyncErr?.message)
      }
    }

    // Write audit log
    createAuditLog({
      action: 'DEPARTMENT_CREATED',
      targetId: deptId,
      targetType: 'departments',
      details: `Created department '${payload.name}' in ${payload.region} Region`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[departmentService] Audit log write skipped:', e?.message))

    // Dispatch notification to assigned department admin
    if (payload.adminUid && payload.adminUid !== actorUid) {
      createNotification({
        recipientUid: payload.adminUid,
        title: 'Assigned as Department Admin',
        message: `You have been assigned as administrator for department ${deptId}: ${payload.name}.`,
        type: 'department',
        relatedEntityType: 'department',
        relatedEntityId: deptId,
        actionUrl: '/department',
      }, currentUser).catch((e) => console.warn('[departmentService] Notification dispatch skipped:', e?.message))
    }

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  } finally {
    pendingDepartmentCreations.delete(opKey)
  }
}

/**
 * Updates an existing department record at `/departments/{departmentId}`.
 *
 * @param {string} departmentId - Target department ID.
 * @param {Object} updates - Fields to update.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>}
 */
export async function updateDepartment(departmentId, updates, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Super Admin'
  const actorRole = (currentUser?.role || 'super_admin').toLowerCase().replace('-', '_')

  if (!departmentId || typeof departmentId !== 'string' || !departmentId.trim()) {
    throw new Error('Valid Department ID is required.')
  }

  if (actorRole !== 'super_admin' && actorRole !== 'department') {
    const error = new Error('Unauthorized: Only Super Admin or Department Administrators can update department details.')
    error.code = 'permission-denied'
    throw error
  }

  if (actorRole !== 'super_admin') {
    if (updates.adminUid !== undefined || updates.adminName !== undefined || updates.admin !== undefined) {
      const error = new Error('Unauthorized: Only Super Admin can assign or reassign department administrators.')
      error.code = 'permission-denied'
      throw error
    }
  }

  if (updates.status && !VALID_DEPARTMENT_STATUSES.includes(updates.status)) {
    throw new Error(`Invalid department status '${updates.status}'. Must be one of: ${VALID_DEPARTMENT_STATUSES.join(', ')}`)
  }

  assertDatabase()

  const cleanDeptId = departmentId.trim()
  const now = Date.now()
  const pathUpdates = {}

  Object.entries(updates).forEach(([key, val]) => {
    // Protect immutable identity metadata
    if (key !== 'id' && key !== 'departmentId' && key !== 'createdAt' && key !== 'createdByUid') {
      pathUpdates[`departments/${cleanDeptId}/${key}`] = val
    }
  })
  pathUpdates[`departments/${cleanDeptId}/updatedAt`] = now

  // If Super Admin updates organizationId or adminUid, propagate to the department administrator's profile
  let targetAdminUid = updates.adminUid
  try {
    const deptSnap = await get(child(ref(database), `departments/${cleanDeptId}`))
    const currentDept = deptSnap.exists() ? deptSnap.val() : {}
    if (!targetAdminUid && currentDept.adminUid) {
      targetAdminUid = currentDept.adminUid
    }
    const targetOrgId = updates.organizationId !== undefined
      ? (updates.organizationId || '').trim()
      : (currentDept.organizationId || '').trim()
    const targetDeptName = updates.name !== undefined
      ? (updates.name || '').trim()
      : (currentDept.name || '').trim()

    if (actorRole === 'super_admin' && targetAdminUid) {
      pathUpdates[`users/${targetAdminUid}/departmentId`] = cleanDeptId
      if (targetDeptName) {
        pathUpdates[`users/${targetAdminUid}/department`] = targetDeptName
      }
      if (targetOrgId) {
        pathUpdates[`users/${targetAdminUid}/organizationId`] = targetOrgId
      }
      pathUpdates[`users/${targetAdminUid}/updatedAt`] = now
    }
  } catch (syncErr) {
    console.warn('[departmentService] Department admin profile sync resolution warning:', syncErr?.message)
  }

  try {
    await multiPathUpdate(pathUpdates)

    createAuditLog({
      action: 'DEPARTMENT_UPDATED',
      targetId: cleanDeptId,
      targetType: 'departments',
      details: `Updated attributes for ${cleanDeptId}: ${Object.keys(updates).join(', ')}`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[departmentService] Audit log write skipped:', e?.message))

    // Dispatch notification if department details updated
    if (targetAdminUid && targetAdminUid !== actorUid) {
      createNotification({
        recipientUid: targetAdminUid,
        title: 'Department Updated',
        message: `Department ${cleanDeptId} details were updated. Status: ${updates.status || 'Active'}.`,
        type: 'department',
        relatedEntityType: 'department',
        relatedEntityId: cleanDeptId,
        actionUrl: '/department',
      }, currentUser).catch((e) => console.warn('[departmentService] Notification dispatch skipped:', e?.message))
    }

    return { id: cleanDeptId, departmentId: cleanDeptId, ...updates, updatedAt: now }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Authoritatively associates an electricity department with its parent organization.
 * Sets the organizationId relationship on `/departments/{departmentId}` and propagates
 * the authoritative organizationId and departmentId to the department administrator's
 * trusted profile at `/users/{adminUid}`.
 *
 * @param {string} departmentId - Department identifier (e.g. 'ED-001').
 * @param {string} organizationId - Parent organization identifier (e.g. 'ORG-319468').
 * @param {Object} [options]
 * @param {string} [options.adminUid] - Optional department admin Auth UID.
 * @param {Object} [currentUser] - Authenticated Super Admin caller.
 * @returns {Promise<Object>} Updated association details.
 */
export async function associateDepartmentWithOrganization(departmentId, organizationId, { adminUid = null } = {}, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Super Admin'
  const actorRole = (currentUser?.role || 'super_admin').toLowerCase().replace('-', '_')

  if (actorRole !== 'super_admin') {
    const error = new Error('Unauthorized: Only Super Admin can associate departments with organizations.')
    error.code = 'permission-denied'
    throw error
  }

  if (!departmentId || typeof departmentId !== 'string' || !departmentId.trim()) {
    throw new Error('Valid Department ID is required.')
  }
  if (!organizationId || typeof organizationId !== 'string' || !organizationId.trim()) {
    throw new Error('Valid Organization ID is required.')
  }

  assertDatabase()

  const cleanDeptId = departmentId.trim()
  const cleanOrgId = organizationId.trim()
  const now = Date.now()

  // 1. Verify target department exists
  const deptRef = child(ref(database), `departments/${cleanDeptId}`)
  const deptSnap = await get(deptRef)
  if (!deptSnap.exists()) {
    throw new Error(`Department '${cleanDeptId}' not found in registry.`)
  }
  const currentDept = deptSnap.val()
  const targetAdminUid = adminUid || currentDept.adminUid

  // 2. Prepare multi-path atomic update
  const pathUpdates = {
    [`departments/${cleanDeptId}/organizationId`]: cleanOrgId,
    [`departments/${cleanDeptId}/updatedAt`]: now,
  }

  if (adminUid) {
    pathUpdates[`departments/${cleanDeptId}/adminUid`] = adminUid
  }

  // 3. Propagate authoritative organizationId to department admin profile
  if (targetAdminUid) {
    pathUpdates[`users/${targetAdminUid}/organizationId`] = cleanOrgId
    pathUpdates[`users/${targetAdminUid}/departmentId`] = cleanDeptId
    if (currentDept.name) {
      pathUpdates[`users/${targetAdminUid}/department`] = currentDept.name
    }
    pathUpdates[`users/${targetAdminUid}/updatedAt`] = now
  }

  await multiPathUpdate(pathUpdates)

  createAuditLog({
    action: 'DEPARTMENT_ORGANIZATION_ASSOCIATED',
    targetId: cleanDeptId,
    targetType: 'departments',
    details: `Associated department '${cleanDeptId}' (${currentDept.name || ''}) with parent organization '${cleanOrgId}'`,
    actorUid,
    actorName,
    actorRole,
    status: 'Completed',
  }).catch((e) => console.warn('[departmentService] Audit log write skipped:', e?.message))

  if (targetAdminUid && targetAdminUid !== actorUid) {
    createNotification({
      recipientUid: targetAdminUid,
      title: 'Department Organization Updated',
      message: `Your department ${cleanDeptId} is now associated with organization ${cleanOrgId}.`,
      type: 'department',
      relatedEntityType: 'department',
      relatedEntityId: cleanDeptId,
      actionUrl: '/department',
    }, currentUser).catch((e) => console.warn('[departmentService] Notification dispatch skipped:', e?.message))
  }

  return {
    departmentId: cleanDeptId,
    organizationId: cleanOrgId,
    adminUid: targetAdminUid,
    updatedAt: now,
  }
}

/**
 * Activates or deactivates a department.
 *
 * @param {string} departmentId - Target department ID.
 * @param {'Active'|'Inactive'|'Pending'} status - New status.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>}
 */
export async function setDepartmentStatus(departmentId, status, currentUser = null) {
  if (!VALID_DEPARTMENT_STATUSES.includes(status)) {
    throw new Error(`Invalid department status '${status}'. Must be one of: ${VALID_DEPARTMENT_STATUSES.join(', ')}`)
  }
  return updateDepartment(departmentId, { status }, currentUser)
}

/**
 * Filters a list of departments by region, status, and search query.
 *
 * @param {Array<Object>} departments - Department records.
 * @param {Object} filters
 * @param {string} [filters.region] - Region ('All' or specific).
 * @param {string} [filters.status] - Status ('All' or specific).
 * @param {string} [filters.search] - Search text.
 * @returns {Array<Object>} Filtered departments.
 */
export function filterDepartments(departments, { region = 'All', status = 'All', search = '' } = {}) {
  if (!Array.isArray(departments)) return []

  return departments.filter((dept) => {
    const matchesRegion = region === 'All' || (dept.region && dept.region.toLowerCase() === region.toLowerCase())
    const matchesStatus = status === 'All' || (dept.status && dept.status.toLowerCase() === status.toLowerCase())
    const q = search.trim().toLowerCase()
    const matchesSearch = !q ||
      (dept.name && dept.name.toLowerCase().includes(q)) ||
      (dept.id && dept.id.toLowerCase().includes(q)) ||
      (dept.departmentCode && dept.departmentCode.toLowerCase().includes(q)) ||
      (dept.admin && dept.admin.toLowerCase().includes(q)) ||
      (dept.region && dept.region.toLowerCase().includes(q))

    return matchesRegion && matchesStatus && matchesSearch
  })
}

/**
 * Matches an organization record from an array of departments for a specific user.
 * Evaluates strict ID binding, adminUid ownership, and department name equivalence.
 *
 * @param {Array<Object>} departments - List of candidate department records.
 * @param {Object} user - Authenticated user identity.
 * @param {Object} [claims] - Custom claims / profile claims.
 * @returns {Object|null} Matching department record or null.
 */
export function findUserOrganizationInList(departments = [], user = null, claims = {}) {
  if (!Array.isArray(departments) || departments.length === 0 || !user) return null

  const orgId = (
    user.organizationId ||
    claims?.organizationId ||
    user.departmentId ||
    claims?.departmentId ||
    ''
  ).trim()
  const userUid = (user.uid || '').trim()
  const deptName = (
    user.department ||
    claims?.department ||
    user.organizationName ||
    claims?.organizationName ||
    ''
  ).trim().toLowerCase()

  // 1. Strict match by explicit organization / department ID
  if (orgId) {
    const byId = departments.find((d) => (d.id && d.id === orgId) || (d.departmentId && d.departmentId === orgId))
    if (byId) return byId
  }

  // 2. Match by administrator Auth UID
  if (userUid) {
    const byAdmin = departments.find((d) => d.adminUid && d.adminUid === userUid)
    if (byAdmin) return byAdmin
  }

  // 3. Match by department / organization name
  if (deptName) {
    const byName = departments.find((d) =>
      (d.name && d.name.trim().toLowerCase() === deptName) ||
      (d.departmentName && d.departmentName.trim().toLowerCase() === deptName) ||
      (d.id && d.id.trim().toLowerCase() === deptName)
    )
    if (byName) return byName
  }

  return null
}

/**
 * Resolves and retrieves the verified, approved organization associated with an authenticated user.
 * Queries /departments/{orgId} directly or scans /departments by adminUid / department association.
 * Strictly verifies that the organization is approved before returning.
 *
 * @param {Object} user - Authenticated Firebase user object.
 * @param {Object} [claims] - Custom claims / profile claims.
 * @param {Array<Object>} [preloadedDepartments] - In-memory canonical departments list if available.
 * @returns {Promise<{ organization: Object|null, error: string|null }>}
 */
export async function fetchUserApprovedOrganization(user, claims = {}, preloadedDepartments = []) {
  if (!user || !user.uid) {
    return { organization: null, error: 'No authenticated user identity provided.' }
  }

  // 1. Check in preloaded departments first
  let org = findUserOrganizationInList(preloadedDepartments, user, claims)

  // 2. If not found in preloaded departments, query Firebase RTDB directly by organization ID
  if (!org) {
    const targetOrgId = (
      user.organizationId ||
      claims?.organizationId ||
      user.departmentId ||
      claims?.departmentId ||
      ''
    ).trim()

    if (targetOrgId) {
      try {
        org = await getDepartment(targetOrgId)
      } catch (err) {
        console.warn('[fetchUserApprovedOrganization] Failed to fetch department by ID:', err?.message)
      }
    }
  }

  // 3. If still not found, fetch all departments once to match by adminUid or registered name
  if (!org) {
    try {
      const allDepts = await listDepartments()
      org = findUserOrganizationInList(allDepts, user, claims)
    } catch (err) {
      console.warn('[fetchUserApprovedOrganization] Failed to list departments for user match:', err?.message)
    }
  }

  // 4. If no organization record found at all
  if (!org) {
    return {
      organization: null,
      error: `No official organization record found associated with authenticated user (${user.uid}). Ensure an official organization registration exists.`,
    }
  }

  // 5. Verify that the organization record is approved
  if (!isOrganizationApproved(org)) {
    const statusLabel = org.verificationStatus || org.status || 'Pending Verification'
    return {
      organization: null,
      error: `Organization '${org.name || org.id}' is currently ${statusLabel}. Official reports can only be generated for approved and active organizations.`,
    }
  }

  // 6. Return verified organization record
  return { organization: org, error: null }
}

