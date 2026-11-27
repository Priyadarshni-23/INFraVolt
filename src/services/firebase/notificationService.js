import {
  child,
  off,
  onValue,
  orderByChild,
  query,
  ref,
  remove,
  set,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import {
  createAuditLog,
  getCollection,
  multiPathUpdate,
  snapshotToArray,
} from './dbService.js'
import { requireAuthenticatedUid } from './workflowService.js'

/**
 * Permissible workflow notification types.
 */
export const VALID_NOTIFICATION_TYPES = [
  'assignment',
  'survey_submitted',
  'survey_approved',
  'survey_revision',
  'project',
  'project_status',
  'project_milestone',
  'department',
  'asset_alert',
  'technical_remark',
  'feasibility',
  'alert',
  'system',
]

/**
 * Short-window duplicate suppression cache (key: `${recipientUid}:${type}:${relatedEntityId}`).
 * TTL: 5000 ms.
 */
const recentNotificationsCache = new Map()

/**
 * Validates that Firebase Realtime Database is initialized.
 * @throws {Error} If database is not configured.
 */
function assertDatabase() {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
}

/**
 * Generates a standardized notification ID (e.g. NTF-98421).
 * @returns {string}
 */
export function generateNotificationId() {
  const rand = Math.floor(100 + Math.random() * 900)
  return `NTF-${Date.now().toString().slice(-4)}${rand}`
}

/**
 * Checks whether a notification is an immediate duplicate within the short TTL window.
 * @param {string} recipientUid
 * @param {string} type
 * @param {string|null} [relatedEntityId]
 * @param {string} [title]
 * @returns {boolean}
 */
export function isDuplicateNotification(recipientUid, type, relatedEntityId = null, title = '') {
  const dedupeKey = relatedEntityId ? String(relatedEntityId).trim() : (title ? String(title).trim() : null)
  if (!dedupeKey) return false
  const key = `${recipientUid}:${type}:${dedupeKey}`
  const now = Date.now()
  const lastTime = recentNotificationsCache.get(key)
  if (lastTime && now - lastTime < 5000) {
    return true
  }
  recentNotificationsCache.set(key, now)

  // Prune cache if it grows large
  if (recentNotificationsCache.size > 200) {
    for (const [k, time] of recentNotificationsCache.entries()) {
      if (now - time > 10000) recentNotificationsCache.delete(k)
    }
  }

  return false
}

/**
 * Verifies that the caller is authorized to access the recipient's notification mailbox.
 * Strictly prevents cross-user notification reading or manipulation.
 *
 * @param {string} recipientUid - Target recipient UID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @throws {Error} If caller is unauthorized or inactive.
 */
export function assertRecipientAuthorization(recipientUid, currentUser = null) {
  const callerUid = requireAuthenticatedUid(currentUser)
  const role = currentUser?.role || currentUser?.rawRole
  const accountStatus = currentUser?.accountStatus || currentUser?.status

  if (accountStatus && accountStatus !== 'active' && accountStatus !== 'Active') {
    const err = new Error('Access denied: Account is not active.')
    err.code = 'permission-denied'
    throw err
  }

  const isSuperAdmin = role === 'super_admin' || role === 'super-admin'
  if (callerUid !== recipientUid && !isSuperAdmin) {
    const err = new Error(`Access denied: User ${callerUid} is not authorized to access notifications for recipient ${recipientUid}.`)
    err.code = 'permission-denied'
    throw err
  }
}

/**
 * Validates mandatory notification payload fields.
 * @param {Object} data
 * @throws {Error} If required fields are missing or invalid.
 */
export function validateNotificationPayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Notification payload must be a non-null object.')
  }
  if (!data.recipientUid || typeof data.recipientUid !== 'string' || !data.recipientUid.trim()) {
    throw new Error('Recipient UID is required for notification dispatch.')
  }
  if (!data.title || typeof data.title !== 'string' || !data.title.trim()) {
    throw new Error('Notification title is required.')
  }
  if (!data.message || typeof data.message !== 'string' || !data.message.trim()) {
    throw new Error('Notification message is required.')
  }
  if (data.type && !VALID_NOTIFICATION_TYPES.includes(data.type)) {
    throw new Error(`Invalid notification type '${data.type}'. Permissible types: ${VALID_NOTIFICATION_TYPES.join(', ')}.`)
  }
}

/**
 * Creates and dispatches a persistent notification under `/notifications/{recipientUid}/{notificationId}`.
 * Appends an audit log entry upon successful dispatch.
 *
 * @param {Object} data - Notification fields.
 * @param {string} data.recipientUid - Target user's Auth UID.
 * @param {string} data.title - Headline message.
 * @param {string} data.message - Detailed explanation.
 * @param {string} [data.type] - Notification classification.
 * @param {string} [data.relatedEntityType] - e.g. 'assignment', 'survey', 'project'.
 * @param {string} [data.relatedEntityId] - Foreign key ID.
 * @param {string} [data.actionUrl] - Route to navigate to on click.
 * @param {string} [data.priority] - 'Critical' | 'High' | 'Normal' | 'Low'.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} The persisted notification record.
 */
export async function createNotification(data, currentUser = null) {
  const callerUid = requireAuthenticatedUid(currentUser)
  validateNotificationPayload(data)

  const role = (currentUser?.role || currentUser?.rawRole || '').toLowerCase().replace('-', '_')
  const recipientUid = data.recipientUid.trim()
  const type = data.type || 'alert'
  const relatedEntityId = data.relatedEntityId || data.targetId || null

  // Security enforcement: Ordinary users cannot fabricate system notifications
  if (type === 'system' && role !== 'super_admin') {
    const err = new Error('Access denied: Ordinary users cannot fabricate system notifications.')
    err.code = 'permission-denied'
    throw err
  }

  // Duplicate suppression
  if (isDuplicateNotification(recipientUid, type, relatedEntityId, data.title)) {
    return {
      id: 'SKIPPED_DUPLICATE',
      notificationId: 'SKIPPED_DUPLICATE',
      recipientUid,
      title: data.title,
      message: data.message,
      type,
      read: false,
      isRead: false,
      skipped: true,
    }
  }

  assertDatabase()

  const id = data.id || data.notificationId || generateNotificationId()
  const now = Date.now()
  const relatedEntityType = data.relatedEntityType || data.targetType || 'general'
  const actorName = currentUser?.displayName || currentUser?.name || currentUser?.fullName || auth?.currentUser?.displayName || 'System'

  const payload = {
    id,
    notificationId: id,
    recipientUid,
    title: data.title.trim(),
    message: data.message.trim(),
    type,
    relatedEntityType,
    targetType: relatedEntityType,
    relatedEntityId,
    targetId: relatedEntityId,
    actionUrl: data.actionUrl || null,
    priority: data.priority || 'Normal',
    read: false,
    isRead: false,
    readAt: null,
    actorUid: callerUid,
    senderUid: callerUid,
    actorName,
    createdAt: now,
  }

  try {
    const targetRef = child(ref(database), `notifications/${recipientUid}/${id}`)
    await set(targetRef, payload)

    createAuditLog({
      action: 'NOTIFICATION_CREATED',
      targetId: id,
      targetType: 'notifications',
      details: `Notification '${payload.title}' dispatched to recipient ${recipientUid} [${type}]`,
      actorUid: callerUid,
      actorName,
      actorRole: currentUser?.role || 'user',
      status: 'Completed',
    }).catch((e) => console.warn('[notificationService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Subscribes to real-time notifications for the authenticated user under `/notifications/{recipientUid}`.
 * Enforces recipient authorization and returns an unsubscribe cleanup function.
 *
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {(notifications: Array<Object>) => void} onData - Callback receiving sorted notification array.
 * @param {(err: Error) => void} [onError] - Callback receiving classified error.
 * @param {Object} [currentUser] - Authenticated user context.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeNotifications(recipientUid, onData, onError, currentUser = null) {
  if (!database) {
    console.warn('[notificationService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  if (!recipientUid) {
    console.warn('[notificationService] subscribeNotifications missing recipientUid.')
    return () => {}
  }

  try {
    assertRecipientAuthorization(recipientUid, currentUser)
  } catch (authErr) {
    if (onError) onError(authErr)
    else console.error('[notificationService] subscribeNotifications authorization failed:', authErr)
    return () => {}
  }

  const notifRef = child(ref(database), `notifications/${recipientUid}`)
  const q = query(notifRef, orderByChild('createdAt'))

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      const list = snapshotToArray(snapshot)
      // Sort newest first
      list.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      onData(list)
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[notificationService] subscribeNotifications error:', classified)
    },
  )

  return () => {
    try {
      off(q)
    } catch {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }
}

/**
 * Fetches all notifications once for a recipient.
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Array<Object>>}
 */
export async function getNotifications(recipientUid, currentUser = null) {
  if (!recipientUid) throw new Error('Recipient UID is required.')
  assertRecipientAuthorization(recipientUid, currentUser)
  assertDatabase()

  try {
    const list = await getCollection(`notifications/${recipientUid}`)
    list.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
    return list
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Fetches only unread notifications for a recipient.
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Array<Object>>}
 */
export async function getUnreadNotifications(recipientUid, currentUser = null) {
  const all = await getNotifications(recipientUid, currentUser)
  return all.filter((n) => !n.read && !n.isRead)
}

/**
 * Calculates the current unread notification count for a recipient.
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<number>}
 */
export async function getUnreadCount(recipientUid, currentUser = null) {
  const unread = await getUnreadNotifications(recipientUid, currentUser)
  return unread.length
}

/**
 * Marks an individual notification as read.
 * Enforces that only the recipient (or Super Admin) can update read status.
 *
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {string} notificationId - Notification ID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} Updated notification details.
 */
export async function markNotificationAsRead(recipientUid, notificationId, currentUser = null) {
  if (!recipientUid) throw new Error('Recipient UID is required.')
  if (!notificationId) throw new Error('Notification ID is required.')
  assertRecipientAuthorization(recipientUid, currentUser)
  assertDatabase()

  const now = Date.now()
  const updates = {
    read: true,
    isRead: true,
    readAt: now,
  }

  try {
    const targetRef = child(ref(database), `notifications/${recipientUid}/${notificationId}`)
    await update(targetRef, updates)

    createAuditLog({
      action: 'NOTIFICATION_READ',
      targetId: notificationId,
      targetType: 'notifications',
      details: `Notification ${notificationId} marked as read by ${currentUser?.displayName || recipientUid}`,
      actorUid: currentUser?.uid || recipientUid,
      actorName: currentUser?.displayName || 'User',
      actorRole: currentUser?.role || 'user',
      status: 'Completed',
    }).catch((e) => console.warn('[notificationService] Audit log write skipped:', e?.message))

    return { id: notificationId, recipientUid, ...updates }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Marks all unread notifications for a recipient as read in an atomic multi-path update.
 *
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<number>} Count of marked notifications.
 */
export async function markAllNotificationsAsRead(recipientUid, currentUser = null) {
  if (!recipientUid) throw new Error('Recipient UID is required.')
  assertRecipientAuthorization(recipientUid, currentUser)
  assertDatabase()

  const unread = await getUnreadNotifications(recipientUid, currentUser)
  if (unread.length === 0) return 0

  const now = Date.now()
  const pathUpdates = {}

  for (const item of unread) {
    pathUpdates[`notifications/${recipientUid}/${item.id}/read`] = true
    pathUpdates[`notifications/${recipientUid}/${item.id}/isRead`] = true
    pathUpdates[`notifications/${recipientUid}/${item.id}/readAt`] = now
  }

  try {
    await multiPathUpdate(pathUpdates)

    createAuditLog({
      action: 'NOTIFICATIONS_ALL_READ',
      targetId: recipientUid,
      targetType: 'notifications',
      details: `All ${unread.length} notifications marked as read for recipient ${recipientUid}`,
      actorUid: currentUser?.uid || recipientUid,
      actorName: currentUser?.displayName || 'User',
      actorRole: currentUser?.role || 'user',
      status: 'Completed',
    }).catch((e) => console.warn('[notificationService] Audit log write skipped:', e?.message))

    return unread.length
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Deletes a notification from the recipient's mailbox.
 *
 * @param {string} recipientUid - Recipient Auth UID.
 * @param {string} notificationId - Notification ID.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<boolean>} True if removed.
 */
export async function deleteNotification(recipientUid, notificationId, currentUser = null) {
  if (!recipientUid) throw new Error('Recipient UID is required.')
  if (!notificationId) throw new Error('Notification ID is required.')
  assertRecipientAuthorization(recipientUid, currentUser)
  assertDatabase()

  try {
    const targetRef = child(ref(database), `notifications/${recipientUid}/${notificationId}`)
    await remove(targetRef)

    createAuditLog({
      action: 'NOTIFICATION_DELETED',
      targetId: notificationId,
      targetType: 'notifications',
      details: `Notification ${notificationId} deleted by ${currentUser?.displayName || recipientUid}`,
      actorUid: currentUser?.uid || recipientUid,
      actorName: currentUser?.displayName || 'User',
      actorRole: currentUser?.role || 'user',
      status: 'Completed',
    }).catch((e) => console.warn('[notificationService] Audit log write skipped:', e?.message))

    return true
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Formats a notification timestamp into a friendly human-readable relative time string.
 * @param {number|string|Date} timestamp
 * @param {number} [referenceTime] - Optional reference timestamp to maintain purity.
 * @returns {string} e.g. "Just now", "5m ago", "2h ago", "3d ago", or "Nov 24"
 */
export function formatNotificationTime(timestamp, referenceTime = null) {
  if (!timestamp) return 'Recently'
  const time = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime()
  if (Number.isNaN(time) || time <= 0) return 'Recently'

  const now = typeof referenceTime === 'number' ? referenceTime : Date.now()
  const elapsedMs = Math.max(0, now - time)
  const seconds = Math.floor(elapsedMs / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (hours < 24) return `${hours}h ago`
  if (days < 7) return `${days}d ago`

  const date = new Date(time)
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/**
 * Dispatches a notification to a specific user upon account status update (Approval, Rejection, Suspension).
 *
 * @param {string} targetUid
 * @param {Object} details
 * @param {string} details.status - 'active' | 'rejected' | 'suspended'
 * @param {string} [details.role]
 * @param {string} [details.notes]
 * @param {Object} [currentUser]
 */
export async function dispatchAccountStatusNotification(targetUid, { status, role, notes = '' }, currentUser = null) {
  if (!targetUid) return null
  const isApproved = status === 'active' || status === 'Active'
  const title = isApproved ? 'Account Approved' : 'Account Status Updated'
  const message = isApproved
    ? `Your INFraVolt account has been approved with role '${role || 'User'}'. You now have portal access.`
    : `Your INFraVolt account status is now '${status}'. ${notes ? 'Notes: ' + notes : ''}`

  return createNotification({
    recipientUid: targetUid,
    title,
    message,
    type: 'system',
    priority: isApproved ? 'Normal' : 'High',
    actionUrl: isApproved ? '/login' : '/access-denied',
  }, currentUser).catch((e) => {
    console.warn('[notificationService] Account status notification skipped:', e?.message)
    return null
  })
}

/**
 * Dispatches an event notification to Super Admin regarding new department or organization registration or approval request.
 *
 * @param {string} adminUid
 * @param {Object} data
 * @param {string} data.title
 * @param {string} data.message
 * @param {string} [data.relatedEntityType]
 * @param {string} [data.relatedEntityId]
 * @param {Object} [currentUser]
 */
export async function dispatchSuperAdminNotification(adminUid, data, currentUser = null) {
  if (!adminUid) return null
  return createNotification({
    recipientUid: adminUid,
    title: data.title || 'Administrative Event',
    message: data.message || 'New administrative action required.',
    type: data.type || 'alert',
    relatedEntityType: data.relatedEntityType || 'approvals',
    relatedEntityId: data.relatedEntityId || null,
    actionUrl: '/super-admin',
    priority: data.priority || 'Normal',
  }, currentUser).catch((e) => {
    console.warn('[notificationService] Super Admin notification skipped:', e?.message)
    return null
  })
}
