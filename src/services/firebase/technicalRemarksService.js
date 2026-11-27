import {
  child,
  equalTo,
  onValue,
  orderByChild,
  query,
  ref,
  set,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import {
  createAuditLog,
  getCollection,
  getRecord,
  snapshotToArray,
} from './dbService.js'
import { requireAuthenticatedUid } from './workflowService.js'
import { createNotification } from './notificationService.js'

/**
 * Permissible engineering directive categories.
 */
export const VALID_REMARK_CATEGORIES = [
  'Safety Violation & Hazard',
  'Safety Violation & Structural Hazard',
  'Maintenance Directive',
  'Clearance Notice',
  'Design Deviation Approval',
  'Overload & Thermal Stress',
  'Vegetation Hazard',
  'General Maintenance',
]

/**
 * Permissible priority / severity levels.
 */
export const VALID_REMARK_PRIORITIES = [
  'Critical',
  'High',
  'Medium',
  'Low',
]

/**
 * Permissible remark operational statuses.
 */
export const VALID_REMARK_STATUSES = [
  'Active Directive',
  'Immediate Action Needed',
  'Under Investigation',
  'Scheduled',
  'Under Coordination',
  'Resolved',
  'Dismissed',
]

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
 * Generates a standardized technical remark ID (e.g. TR-5401).
 * @returns {string}
 */
export function generateRemarkId() {
  const rand = Math.floor(100 + Math.random() * 900)
  return `TR-${Date.now().toString().slice(-4)}${rand}`
}

/**
 * Verifies that the caller has engineer or super_admin privileges.
 * @param {Object} currentUser
 * @throws {Error} If caller is unauthorized.
 */
export function assertEngineerOrAdmin(currentUser) {
  const role = currentUser?.role || currentUser?.rawRole
  const accountStatus = currentUser?.accountStatus || currentUser?.status

  if (accountStatus && accountStatus !== 'active' && accountStatus !== 'Active') {
    const err = new Error('Access denied: Account is not active.')
    err.code = 'permission-denied'
    throw err
  }

  if (role !== 'engineer' && role !== 'super_admin' && role !== 'super-admin') {
    const err = new Error('Access denied: Only certified Engineers or Super Admins can log formal technical remarks.')
    err.code = 'permission-denied'
    throw err
  }
}

/**
 * Validates technical remark input fields.
 * @param {Object} data
 * @throws {Error} If any required field is missing or invalid.
 */
export function validateTechnicalRemarkPayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Remark payload must be a non-null object.')
  }
  if (!data.assetId || typeof data.assetId !== 'string' || !data.assetId.trim()) {
    throw new Error('Target Infrastructure Asset ID is required.')
  }
  if (!data.text || typeof data.text !== 'string' || !data.text.trim()) {
    throw new Error('Technical remark observation text is required.')
  }
  if (data.category && !VALID_REMARK_CATEGORIES.some((c) => data.category.toLowerCase().includes(c.toLowerCase()))) {
    throw new Error(`Invalid directive category '${data.category}'.`)
  }
  if (data.priority && !VALID_REMARK_PRIORITIES.includes(data.priority)) {
    throw new Error(`Invalid priority '${data.priority}'. Permissible values: ${VALID_REMARK_PRIORITIES.join(', ')}.`)
  }
  if (data.status && !VALID_REMARK_STATUSES.includes(data.status)) {
    throw new Error(`Invalid remark status '${data.status}'. Permissible values: ${VALID_REMARK_STATUSES.join(', ')}.`)
  }
}

/**
 * Subscribes to real-time technical remarks at `/technical_remarks`.
 * Supports query-scoped filtering by authorUid or assetId.
 *
 * @param {(remarks: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @param {Object} [options] - Filter options.
 * @param {string} [options.authorUid] - Filter remarks by author.
 * @param {string} [options.assetId] - Filter remarks by target asset.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeTechnicalRemarks(onData, onError, options = {}) {
  if (!database) {
    console.warn('[technicalRemarksService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const remarksRef = child(ref(database), 'technical_remarks')
  let q = remarksRef

  if (options.authorUid) {
    q = query(remarksRef, orderByChild('authorUid'), equalTo(options.authorUid))
  } else if (options.assetId) {
    q = query(remarksRef, orderByChild('assetId'), equalTo(options.assetId))
  }

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      let list = snapshotToArray(snapshot)
      if (options.assetId && !options.authorUid) {
        list = list.filter((item) => item.assetId === options.assetId)
      }
      onData(list)
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[technicalRemarksService] subscribeTechnicalRemarks error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Creates and persists a new technical remark at `/technical_remarks/{id}`.
 * Appends an audit log entry upon successful creation.
 *
 * @param {Object} data - Remark payload.
 * @param {Object} currentUser - Current authenticated user context.
 * @returns {Promise<Object>} Created remark record.
 */
export async function createTechnicalRemark(data, currentUser = null) {
  const authorUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)
  validateTechnicalRemarkPayload(data)

  assertDatabase()

  const authorName = currentUser?.displayName || currentUser?.name || currentUser?.fullName || auth?.currentUser?.displayName || 'Lead Distribution Engineer'
  const now = Date.now()
  const id = data.id || generateRemarkId()
  const formattedDate = data.date || `${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`

  const payload = {
    id,
    assetId: data.assetId.trim(),
    category: data.category || 'Safety Violation & Hazard',
    text: data.text.trim(),
    priority: data.priority || 'Critical',
    status: data.status || 'Immediate Action Needed',
    author: `${authorName} (Lead Distribution Engineer)`,
    authorUid,
    authorName,
    date: formattedDate,
    projectId: data.projectId ? String(data.projectId).trim() : null,
    surveyId: data.surveyId ? String(data.surveyId).trim() : null,
    createdByUid: authorUid,
    createdAt: now,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `technical_remarks/${id}`)
    await set(targetRef, payload)

    createAuditLog({
      action: 'TECHNICAL_REMARK_CREATED',
      targetId: id,
      targetType: 'technical_remarks',
      details: `Technical Remark ${id} logged for asset ${payload.assetId} [${payload.priority}]: ${payload.text.slice(0, 80)}`,
      actorUid: authorUid,
      actorName: authorName,
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[technicalRemarksService] Audit log write skipped:', e?.message))

    const remarkRecipientUid = data.recipientUid || data.assignedToUid
    if (remarkRecipientUid && remarkRecipientUid !== authorUid) {
      createNotification(
        {
          recipientUid: remarkRecipientUid,
          title: `Technical Directive: ${payload.category}`,
          message: `Priority [${payload.priority}] remark for asset ${payload.assetId}: ${payload.text.slice(0, 90)}`,
          type: 'technical_remark',
          relatedEntityType: 'technical_remarks',
          relatedEntityId: id,
        },
        currentUser,
      ).catch((e) => console.warn('[technicalRemarksService] Notification dispatch skipped:', e?.message))
    }

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Retrieves a single technical remark by ID.
 * @param {string} id - Remark ID.
 * @returns {Promise<Object|null>}
 */
export async function getTechnicalRemark(id) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Technical Remark ID is required.')
  }
  assertDatabase()
  return getRecord('technical_remarks', id.trim())
}

/**
 * Retrieves all technical remarks once.
 * @param {Object} [options]
 * @returns {Promise<Array<Object>>}
 */
export async function getAllTechnicalRemarks(options = {}) {
  assertDatabase()
  return getCollection('technical_remarks', options)
}

/**
 * Updates an existing technical remark.
 * Enforces ownership check: only the author engineer or super_admin can update.
 * Prevents alteration of immutable fields (id, authorUid, createdAt).
 *
 * @param {string} id - Remark ID.
 * @param {Object} updates - Updated fields.
 * @param {Object} currentUser - Authenticated user context.
 * @returns {Promise<Object>} Updated remark record.
 */
export async function updateTechnicalRemark(id, updates, currentUser = null) {
  const callerUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)

  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Technical Remark ID is required.')
  }
  if (!updates || typeof updates !== 'object') {
    throw new Error('Updates must be a non-null object.')
  }

  // Immutable identity checks
  if (updates.id && updates.id !== id) {
    const err = new Error('Remark ID cannot be modified.')
    err.code = 'permission-denied'
    throw err
  }
  if (updates.authorUid && updates.authorUid !== callerUid && currentUser?.role !== 'super_admin' && currentUser?.role !== 'super-admin') {
    const err = new Error('Author identity cannot be modified.')
    err.code = 'permission-denied'
    throw err
  }
  if (updates.createdAt) {
    const err = new Error('Record creation timestamp cannot be modified.')
    err.code = 'permission-denied'
    throw err
  }

  assertDatabase()

  // Fetch current record to verify ownership
  const existing = await getRecord('technical_remarks', id.trim())
  if (!existing) {
    throw new Error(`Technical Remark ${id} not found.`)
  }

  const isSuperAdmin = currentUser?.role === 'super_admin' || currentUser?.role === 'super-admin'
  if (!isSuperAdmin && existing.authorUid && existing.authorUid !== callerUid) {
    const err = new Error(`Unauthorized modification: Remark ${id} belongs to another engineer (${existing.authorUid}).`)
    err.code = 'permission-denied'
    throw err
  }

  const now = Date.now()
  const payload = {
    ...existing,
    ...updates,
    id: id.trim(),
    authorUid: existing.authorUid,
    createdAt: existing.createdAt,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `technical_remarks/${id.trim()}`)
    await update(targetRef, payload)

    createAuditLog({
      action: 'TECHNICAL_REMARK_UPDATED',
      targetId: id.trim(),
      targetType: 'technical_remarks',
      details: `Technical Remark ${id.trim()} updated by ${currentUser?.displayName || 'Engineer'}`,
      actorUid: callerUid,
      actorName: currentUser?.displayName || currentUser?.name || 'Lead Engineer',
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[technicalRemarksService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Client-side filter helper for technical remarks.
 * @param {Array<Object>} list
 * @param {Object} filters
 * @returns {Array<Object>}
 */
export function filterTechnicalRemarks(list = [], filters = {}) {
  let result = [...list]
  if (filters.query) {
    const q = filters.query.toLowerCase()
    result = result.filter(
      (item) =>
        item.id?.toLowerCase().includes(q) ||
        item.assetId?.toLowerCase().includes(q) ||
        item.category?.toLowerCase().includes(q) ||
        item.text?.toLowerCase().includes(q) ||
        item.author?.toLowerCase().includes(q),
    )
  }
  if (filters.priority) {
    result = result.filter((item) => item.priority === filters.priority)
  }
  if (filters.status) {
    result = result.filter((item) => item.status === filters.status)
  }
  if (filters.assetId) {
    result = result.filter((item) => item.assetId === filters.assetId)
  }
  return result
}
