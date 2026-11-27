import {
  child,
  equalTo,
  get,
  limitToFirst,
  limitToLast,
  off,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  remove,
  set,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'

/**
 * Validates that Firebase Realtime Database is initialized.
 * @throws {Error} If database instance is missing.
 */
function assertDatabase() {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
}

/**
 * Normalizes a database snapshot into an array of objects with an `id` field.
 * @param {import('firebase/database').DataSnapshot} snapshot
 * @returns {Array<Record<string, any>>}
 */
export function snapshotToArray(snapshot) {
  if (!snapshot || !snapshot.exists()) return []
  const val = snapshot.val()
  if (typeof val !== 'object' || val === null) return []

  return Object.entries(val).map(([key, data]) => {
    if (typeof data === 'object' && data !== null) {
      return { id: key, ...data }
    }
    return { id: key, value: data }
  })
}

/**
 * Builds a Firebase RTDB query based on supplied filtering/sorting options.
 * @param {import('firebase/database').DatabaseReference} dbRef
 * @param {Object} [options]
 * @param {string} [options.orderBy] - Child field to order by.
 * @param {any} [options.equalTo] - Exact match value for orderBy field.
 * @param {number} [options.limitToLast] - Limit results to the last N items.
 * @param {number} [options.limitToFirst] - Limit results to the first N items.
 * @returns {import('firebase/database').Query}
 */
export function buildQuery(dbRef, options = {}) {
  let q = dbRef

  if (options.orderBy) {
    q = query(q, orderByChild(options.orderBy))
    if (options.equalTo !== undefined) {
      q = query(q, equalTo(options.equalTo))
    }
  }

  if (typeof options.limitToFirst === 'number' && options.limitToFirst > 0) {
    q = query(q, limitToFirst(options.limitToFirst))
  } else if (typeof options.limitToLast === 'number' && options.limitToLast > 0) {
    q = query(q, limitToLast(options.limitToLast))
  }

  return q
}

/**
 * Subscribes to real-time changes on a collection node with optional filtering.
 * @param {string} nodePath - Top-level or nested path (e.g., 'infrastructure', 'projects').
 * @param {Object} [options] - Filtering and pagination options.
 * @param {(data: Array<any>) => void} onData - Callback receiving array of records.
 * @param {(error: Error) => void} [onError] - Callback receiving classified error.
 * @returns {() => void} Unsubscribe function.
 */
export function subscribeToCollection(nodePath, options = {}, onData, onError) {
  assertDatabase()
  if (typeof options === 'function') {
    onError = onData
    onData = options
    options = {}
  }

  const collRef = child(ref(database), nodePath)
  const q = buildQuery(collRef, options)

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      onData(snapshotToArray(snapshot))
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) {
        onError(classified)
      } else {
        console.error(`[dbService] subscribeToCollection error at ${nodePath}:`, classified)
      }
    },
  )

  return () => {
    try {
      off(q)
    } catch {
      // Fallback
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }
}

/**
 * Fetches a collection once from Firebase Realtime Database.
 * @param {string} nodePath - Path to node.
 * @param {Object} [options] - Query options.
 * @returns {Promise<Array<any>>}
 */
export async function getCollection(nodePath, options = {}) {
  assertDatabase()
  const collRef = child(ref(database), nodePath)
  const q = buildQuery(collRef, options)

  try {
    const snapshot = await get(q)
    return snapshotToArray(snapshot)
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Fetches a single record by its ID.
 * @param {string} nodePath - Node collection path.
 * @param {string} recordId - Unique identifier of the record.
 * @returns {Promise<any|null>} Record data with `id`, or null if not found.
 */
export async function getRecord(nodePath, recordId) {
  assertDatabase()
  if (!recordId) throw new Error('A record ID is required to fetch a record.')

  const recordRef = child(ref(database), `${nodePath}/${recordId}`)
  try {
    const snapshot = await get(recordRef)
    if (!snapshot.exists()) return null
    const val = snapshot.val()
    return typeof val === 'object' && val !== null ? { id: recordId, ...val } : val
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Subscribes to real-time changes on a single record.
 * @param {string} nodePath - Collection path.
 * @param {string} recordId - Record ID.
 * @param {(data: any|null) => void} onData - Callback receiving data.
 * @param {(error: Error) => void} [onError] - Error callback.
 * @returns {() => void} Unsubscribe function.
 */
export function subscribeToRecord(nodePath, recordId, onData, onError) {
  assertDatabase()
  if (!recordId) throw new Error('A record ID is required to subscribe to a record.')

  const recordRef = child(ref(database), `${nodePath}/${recordId}`)
  const unsubscribe = onValue(
    recordRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null)
      } else {
        const val = snapshot.val()
        onData(typeof val === 'object' && val !== null ? { id: recordId, ...val } : val)
      }
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) {
        onError(classified)
      } else {
        console.error(`[dbService] subscribeToRecord error at ${nodePath}/${recordId}:`, classified)
      }
    },
  )

  return () => {
    try {
      off(recordRef)
    } catch {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }
}

/**
 * Creates a new record. If customId is provided, uses that key; otherwise uses a Firebase push ID.
 * Automatically injects `createdAt` and `updatedAt` timestamps.
 * @param {string} nodePath - Target collection path.
 * @param {Object} data - Record payload.
 * @param {string} [customId] - Optional explicit ID (e.g., Asset ID 'MH-P-10482' or 'PRJ-2401').
 * @returns {Promise<{ id: string, [key: string]: any }>}
 */
export async function createRecord(nodePath, data, customId = null) {
  assertDatabase()
  if (!data || typeof data !== 'object') {
    throw new Error('Record data must be a non-null object.')
  }

  const now = Date.now()
  let targetRef
  let id = customId

  if (id) {
    targetRef = child(ref(database), `${nodePath}/${id}`)
  } else {
    targetRef = push(child(ref(database), nodePath))
    id = targetRef.key
  }

  const payload = {
    ...data,
    id,
    createdAt: data.createdAt || now,
    updatedAt: now,
  }

  try {
    await set(targetRef, payload)
    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Updates an existing record by merging new fields and updating the `updatedAt` timestamp.
 * @param {string} nodePath - Target collection path.
 * @param {string} recordId - Record ID.
 * @param {Object} updates - Fields to merge.
 * @returns {Promise<{ id: string, [key: string]: any }>}
 */
export async function updateRecord(nodePath, recordId, updates) {
  assertDatabase()
  if (!recordId) throw new Error('A record ID is required to update a record.')
  if (!updates || typeof updates !== 'object') {
    throw new Error('Updates must be a non-null object.')
  }

  const recordRef = child(ref(database), `${nodePath}/${recordId}`)
  const payload = {
    ...updates,
    updatedAt: Date.now(),
  }

  try {
    await update(recordRef, payload)
    return { id: recordId, ...payload }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Deletes a record from the database.
 * @param {string} nodePath - Target collection path.
 * @param {string} recordId - Record ID.
 * @returns {Promise<boolean>} True if removed.
 */
export async function deleteRecord(nodePath, recordId) {
  assertDatabase()
  if (!recordId) throw new Error('A record ID is required to delete a record.')

  const recordRef = child(ref(database), `${nodePath}/${recordId}`)
  try {
    await remove(recordRef)
    return true
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Performs an atomic multi-path update across multiple nodes simultaneously.
 * @param {Record<string, any>} pathUpdates - Map of absolute or relative paths to values.
 * @returns {Promise<void>}
 */
export async function multiPathUpdate(pathUpdates) {
  assertDatabase()
  if (!pathUpdates || typeof pathUpdates !== 'object') {
    throw new Error('Multi-path updates must be a non-null object.')
  }

  try {
    await update(ref(database), pathUpdates)
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Creates an append-only audit log entry in the `audit_logs` node.
 * @param {Object} logEntry
 * @param {string} logEntry.action - Action name (e.g., 'ASSESSMENT_CREATED', 'STATUS_CHANGE').
 * @param {string} logEntry.targetId - ID of entity affected.
 * @param {string} [logEntry.targetType] - Entity type ('infrastructure', 'survey', etc.).
 * @param {string} [logEntry.details] - Human-readable summary.
 * @param {string} [logEntry.actorUid] - Auth UID of user performing the action.
 * @param {string} [logEntry.actorName] - Display name of actor.
 * @param {string} [logEntry.actorRole] - Role of actor.
 * @param {string} [logEntry.status] - Outcome ('Completed', 'Failed').
 * @returns {Promise<any>}
 */
export async function createAuditLog({
  action,
  targetId,
  targetType = 'general',
  details = '',
  actorUid = auth?.currentUser?.uid || 'system',
  actorName = auth?.currentUser?.displayName || 'System User',
  actorRole = 'user',
  status = 'Completed',
}) {
  assertDatabase()
  const now = Date.now()
  const logRef = push(child(ref(database), 'audit_logs'))
  const id = logRef.key

  const entry = {
    id,
    action,
    targetId,
    targetType,
    details,
    actorUid,
    actorName,
    actorRole,
    status,
    timestamp: now,
    createdAt: now,
  }

  try {
    await set(logRef, entry)
    return entry
  } catch (error) {
    // Non-fatal logging failure warning so user operation does not crash
    console.warn('[dbService] Audit log write failed:', error?.message || error)
    return entry
  }
}

/**
 * Updates a record's status and automatically appends an audit log entry.
 * @param {string} nodePath - Target collection path.
 * @param {string} recordId - Record ID.
 * @param {string} newStatus - New status value.
 * @param {Object} [auditMeta] - Optional contextual metadata for the audit log.
 * @returns {Promise<any>}
 */
export async function updateRecordStatus(nodePath, recordId, newStatus, auditMeta = {}) {
  assertDatabase()
  if (!recordId) throw new Error('A record ID is required to update status.')
  if (!newStatus) throw new Error('A new status value is required.')

  const now = Date.now()
  const logRef = push(child(ref(database), 'audit_logs'))
  const logId = logRef.key

  const pathUpdates = {
    [`${nodePath}/${recordId}/status`]: newStatus,
    [`${nodePath}/${recordId}/updatedAt`]: now,
    [`audit_logs/${logId}`]: {
      id: logId,
      action: 'STATUS_UPDATE',
      targetId: recordId,
      targetType: nodePath,
      details: auditMeta.details || `Status changed to ${newStatus}`,
      actorUid: auditMeta.actorUid || auth?.currentUser?.uid || 'system',
      actorName: auditMeta.actorName || auth?.currentUser?.displayName || 'System User',
      actorRole: auditMeta.actorRole || 'user',
      status: 'Completed',
      timestamp: now,
      createdAt: now,
      ...auditMeta,
    },
  }

  try {
    await update(ref(database), pathUpdates)
    return { id: recordId, status: newStatus, updatedAt: now }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}
