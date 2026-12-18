import {
  child,
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  set,
} from 'firebase/database'
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
} from 'firebase/storage'
import { auth, database, storage } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import { createAuditLog, snapshotToArray } from './dbService.js'
import { requireAuthenticatedUid } from './workflowService.js'

/**
 * Classifies Firebase Storage errors into human-readable actionable error objects.
 *
 * @param {Error|Object} error
 * @param {Object} [context={}]
 * @param {string} [context.bucket]
 * @param {string} [context.projectId]
 * @returns {Error}
 */
export function classifyStorageError(error, context = {}) {
  const code = String(error?.code || '')
  const msg = error?.message || ''
  const serverResponse = typeof error?.serverResponse === 'string'
    ? error.serverResponse
    : (typeof error?.customData?.serverResponse === 'string' ? error.customData.serverResponse : '')
  const parsedServerStatus = (() => {
    const match = serverResponse.match(/"code"\s*:\s*(\d{3})/)
    return match ? Number(match[1]) : 0
  })()
  const status = Number(error?.status || error?.status_ || parsedServerStatus || 0) || null
  const bucket = context.bucket || error?.customData?.bucket || 'infra-a5e62.firebasestorage.app'
  const projectId = context.projectId || 'infra-a5e62'

  // 0. App Check failure
  if (
    code.startsWith('appCheck/')
    || code.startsWith('app-check/')
    || /app[\s_-]?check|exchangeRecaptchaEnterpriseToken/i.test(`${code}\n${msg}\n${serverResponse}`)
  ) {
    const err = new Error(
      'App Check verification failed before Storage upload could complete. Refresh the page and retry, or confirm App Check configuration for this domain.',
    )
    err.code = code || 'storage/app-check-failed'
    err.status = status || 403
    return err
  }

  // 1. Bucket or Project Not Found / Not Initialized
  if (
    code === 'storage/bucket-not-found'
    || code === 'storage/project-not-found'
    || status === 404
    || msg.includes('bucket-not-found')
    || msg.includes('project-not-found')
    || msg.includes('bucket does not exist')
    || msg.includes('The specified bucket does not exist')
    || serverResponse.includes('The specified bucket does not exist')
    || (status !== 403 && serverResponse.includes('Not Found'))
  ) {
    const err = new Error(
      `Firebase Storage configuration error: The storage bucket "${bucket}" does not exist or has not been initialized in the Firebase project "${projectId}". Open the Firebase Console (Build > Storage) and click "Get Started" to initialize Cloud Storage.`
    )
    err.code = 'storage/bucket-not-found'
    err.status = 404
    return err
  }

  // 2. Browser offline / No connection
  if (
    code === 'storage/no-connection'
    || (typeof navigator !== 'undefined' && navigator.onLine === false)
  ) {
    const err = new Error('No internet connection: Your browser is currently offline. Check your network connection and retry.')
    err.code = 'storage/no-connection'
    return err
  }

  // 3. Initial connection failed (e.g. preflight failure or unreachable host)
  if (code === 'storage/connection-failed') {
    const err = new Error(
      msg || `Storage connection failed: Unable to establish an upload session with Firebase Storage bucket "${bucket}". Verify that Firebase Storage is enabled in project "${projectId}" and that firebasestorage.googleapis.com is reachable.`
    )
    err.code = 'storage/connection-failed'
    return err
  }

  // 4. Stalled upload (upload started, but stopped progressing)
  if (code === 'storage/stalled') {
    const err = new Error(msg || 'Upload stalled: Data transfer stopped responding. Check your connection speed and retry.')
    err.code = 'storage/stalled'
    return err
  }

  // 5. Unauthorized / Permission denied (403)
  if (
    status === 403
    && /UserProjectAccountProblem|billing account.*(absent|disabled)|project to be billed/i.test(`${msg}\n${serverResponse}`)
  ) {
    const err = new Error('Firebase Storage billing is unavailable for this project. Restore or enable its Google Cloud billing account, then retry the upload.')
    err.code = 'storage/billing-account-unavailable'
    err.status = 403
    return err
  }

  if (
    code === 'storage/unauthorized'
    || status === 403
    || msg.includes('unauthorized')
    || msg.includes('permission-denied')
    || msg.includes('Permission denied')
  ) {
    const err = new Error('Permission denied: You do not have permission to upload documents to Firebase Storage.')
    err.code = 'storage/unauthorized'
    err.status = 403
    return err
  }

  // 6. Unauthenticated (401)
  if (code === 'storage/unauthenticated' || status === 401 || msg.includes('unauthenticated')) {
    const err = new Error('Authentication required: Sign in with an authorized account to upload documents.')
    err.code = 'storage/unauthenticated'
    err.status = 401
    return err
  }

  // 7. Storage quota exceeded (402)
  if (code === 'storage/quota-exceeded' || status === 402) {
    const err = new Error('Firebase Storage rejected the request (HTTP 402). Check the bucket quota and project billing plan; Cloud Storage for Firebase requires the Blaze pay-as-you-go plan.')
    err.code = 'storage/quota-exceeded'
    err.status = 402
    return err
  }

  // 8. Canceled
  if (code === 'storage/canceled') {
    const err = new Error('Document upload was cancelled.')
    err.code = 'storage/canceled'
    return err
  }

  // 9. File integrity / corruption
  if (code === 'storage/invalid-checksum' || code === 'storage/cannot-slice-blob') {
    const err = new Error('File integrity error: Uploaded document payload was corrupted. Please re-select the file and retry.')
    err.code = code
    return err
  }

  // 10. Timeout or Max Retry Time exceeded
  if (
    code === 'storage/retry-limit-exceeded'
    || code === 'storage/timeout'
    || msg.includes('timeout')
    || msg.includes('Max retry time')
    || msg.includes('timed out')
  ) {
    const err = new Error(
      `Storage request timed out: Unable to reach Firebase Storage bucket "${bucket}". Verify that Firebase Storage is enabled in project "${projectId}" and that your network allows connections to firebasestorage.googleapis.com.`
    )
    err.code = 'storage/timeout'
    return err
  }

  const err = new Error(msg || 'Failed to upload document to Firebase Storage.')
  err.code = code || 'storage/unknown'
  return err
}

/**
 * Standard supported document categories for INFraVolt.
 */
export const DOCUMENT_CATEGORIES = [
  'Infrastructure Documents',
  'Project Documents',
  'Survey Evidence',
  'Feasibility Reports',
  'Technical Assessments',
  'Safety Documents',
  'Underground Utility Documents',
  'Maintenance Records',
  'General Documents',
]

/**
 * Permitted MIME types and their canonical file extensions.
 */
export const SUPPORTED_DOCUMENT_TYPES = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'application/msword': ['.doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.ms-excel': ['.xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
}

/**
 * Maximum allowed file size: 15 megabytes.
 */
export const MAX_DOCUMENT_FILE_SIZE_BYTES = 15 * 1024 * 1024

/**
 * Validates and sanitizes a file for document management.
 * Validates size, extension, MIME type, and prevents MIME spoofing.
 *
 * @param {File|Object} file
 * @param {Object} [options]
 * @param {number} [options.maxSizeBytes]
 * @returns {{isValid: boolean, sanitizedFilename: string, extension: string, mimeType: string, fileSize: number}}
 */
export function validateDocumentFile(file, options = {}) {
  if (!file) {
    throw new Error('A file object is required for upload.')
  }

  const filename = typeof file.name === 'string' ? file.name.trim() : ''
  if (!filename) {
    throw new Error('File must have a valid filename.')
  }

  // Prevent directory traversal or malformed characters
  const sanitized = filename
    .replace(/[/\\]/g, '_')
    .replace(/\0/g, '')
    .replace(/\.\./g, '_')
    .replace(/[<>:"|?*]/g, '_')

  const lastDot = sanitized.lastIndexOf('.')
  if (lastDot === -1 || lastDot === sanitized.length - 1) {
    throw new Error('File must have a valid file extension.')
  }

  const extension = sanitized.slice(lastDot).toLowerCase()
  const mimeType = (file.type || '').toLowerCase().trim()
  const fileSize = Number(file.size ?? file.length ?? 0)
  const maxBytes = options.maxSizeBytes || MAX_DOCUMENT_FILE_SIZE_BYTES

  if (fileSize <= 0) {
    throw new Error('Uploaded file cannot be empty (0 bytes).')
  }

  if (fileSize > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024))
    throw new Error(`File size (${(fileSize / (1024 * 1024)).toFixed(1)} MB) exceeds maximum allowed limit of ${limitMb} MB.`)
  }

  // Find if extension is in our allowed extensions
  let extensionMatch = false
  let expectedMimeTypes = []

  for (const [validMime, extensions] of Object.entries(SUPPORTED_DOCUMENT_TYPES)) {
    if (extensions.includes(extension)) {
      extensionMatch = true
      expectedMimeTypes.push(validMime)
    }
  }

  if (!extensionMatch) {
    throw new Error(`Unsupported file format "${extension}". Permitted formats: PDF, JPG, PNG, WebP, DOC, DOCX, XLS, XLSX.`)
  }

  // Verify MIME type if provided
  if (mimeType && mimeType !== 'application/octet-stream') {
    if (!expectedMimeTypes.includes(mimeType)) {
      throw new Error(`MIME type mismatch: file extension "${extension}" does not match declared type "${mimeType}".`)
    }
  }

  const finalMime = mimeType && expectedMimeTypes.includes(mimeType)
    ? mimeType
    : expectedMimeTypes[0]

  return {
    isValid: true,
    sanitizedFilename: sanitized,
    extension,
    mimeType: finalMime,
    fileSize,
  }
}

/**
 * Validates document metadata before database persistence.
 *
 * @param {Object} metadata
 * @returns {Object} Validated metadata payload
 */
export function validateDocumentMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') {
    throw new Error('Document metadata must be an object.')
  }

  const entityType = (metadata.relatedEntityType || '').trim()
  if (!entityType) {
    throw new Error('Related entity type (relatedEntityType) is required.')
  }

  const entityId = (metadata.relatedEntityId || '').trim()
  if (!entityId) {
    throw new Error('Related entity ID (relatedEntityId) is required.')
  }

  const category = (metadata.category || 'General Documents').trim()
  if (!DOCUMENT_CATEGORIES.includes(category)) {
    throw new Error(`Invalid category "${category}". Must be one of the recognized categories.`)
  }

  return {
    entityType,
    entityId,
    category,
    description: typeof metadata.description === 'string' ? metadata.description.trim() : '',
  }
}

/**
 * Generates an organized, collision-resistant storage path.
 * Format: documents/{entityType}/{entityId}/{documentId}/{filename}
 *
 * @param {string} entityType
 * @param {string} entityId
 * @param {string} documentId
 * @param {string} filename
 * @returns {string}
 */
export function generateStoragePath(entityType, entityId, documentId, filename) {
  const cleanType = String(entityType || 'general').replace(/[^a-zA-Z0-9_-]/g, '_')
  const cleanEntityId = String(entityId || 'misc').replace(/[^a-zA-Z0-9_-]/g, '_')
  const cleanDocId = String(documentId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '_')
  const cleanFilename = String(filename || 'file').replace(/[/\\]/g, '_').replace(/\.\./g, '_')
  return `documents/${cleanType}/${cleanEntityId}/${cleanDocId}/${cleanFilename}`
}

/**
 * Generates a unique canonical Document ID.
 *
 * @returns {string} e.g. DOC-1732289412345-ABCDEF
 */
export function generateDocumentId() {
  const ts = Date.now()
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase()
  return `DOC-${ts}-${rand}`
}

/**
 * Checks whether a user has permission to upload a document for a given entity.
 *
 * @param {Object} currentUser - Authenticated user profile.
 * @param {string} entityType - Entity type.
 * @returns {boolean}
 */
export function canUserUploadDocument(currentUser, entityType) {
  if (!currentUser) return false
  const status = String(currentUser.accountStatus || currentUser.status || '').toLowerCase()
  if (status === 'suspended' || status === 'rejected' || status === 'pending') return false

  const role = String(currentUser.role || '').toLowerCase().replace(/[\s-]/g, '_')
  if (role === 'super_admin' || role === 'superadmin' || role === 'platform_administrator') return true
  if (!getDocumentOwnershipScope(currentUser)) return false
  if (role === 'department' || role === 'department_admin' || role === 'department_administrator') return true
  if (role === 'engineer' || role === 'electrical_engineer') {
    return String(entityType || '').toLowerCase() !== 'departments'
  }
  if (role === 'field_surveyor' || role === 'surveyor') {
    return ['surveys', 'assignments', 'survey_evidence', 'photos'].includes(entityType.toLowerCase())
  }
  return false
}

function getDocumentOwnershipScope(user) {
  const departmentId = String(user?.departmentId || user?.verification?.departmentId || '').trim()
  const organizationId = String(user?.organizationId || user?.verification?.organizationId || '').trim()
  return departmentId
    ? { departmentId }
    : organizationId
      ? { organizationId }
      : null
}

function getDocumentsQuery(docsRef, currentUser) {
  const role = String(currentUser?.role || '').toLowerCase().replace(/[\s-]/g, '_')
  if (['super_admin', 'superadmin', 'platform_administrator'].includes(role)) return docsRef

  const scope = getDocumentOwnershipScope(currentUser)
  if (scope && ['department', 'department_admin', 'department_administrator', 'engineer', 'electrical_engineer'].includes(role)) {
    const [scopeField, scopeId] = Object.entries(scope)[0]
    return query(docsRef, orderByChild(scopeField), equalTo(scopeId))
  }

  const uid = String(currentUser?.uid || currentUser?.id || '').trim()
  return uid ? query(docsRef, orderByChild('uploadedBy'), equalTo(uid)) : docsRef
}

function documentBelongsToUserScope(document, user) {
  const scope = getDocumentOwnershipScope(user)
  if (!scope) return false
  if (scope.departmentId) {
    return String(document?.departmentId || '').trim() === scope.departmentId
  }
  return String(document?.organizationId || '').trim() === scope.organizationId
}

/**
 * Checks whether a user has permission to read, preview, or download a document.
 *
 * @param {Object} document - Document record.
 * @param {Object} currentUser - Authenticated user profile.
 * @returns {boolean}
 */
export function canUserReadDocument(document, currentUser) {
  if (!currentUser) return false
  const status = String(currentUser.accountStatus || currentUser.status || '').toLowerCase()
  if (status === 'suspended' || status === 'rejected' || status === 'pending') return false

  const role = String(currentUser.role || '').toLowerCase().replace(/[\s-]/g, '_')
  if (role === 'super_admin' || role === 'superadmin' || role === 'platform_administrator') return true

  const callerUid = currentUser.uid || currentUser.id
  if (callerUid && document?.uploadedBy === callerUid) return true
  if (role === 'department' || role === 'department_admin' || role === 'department_administrator') {
    return documentBelongsToUserScope(document, currentUser)
  }

  const entityType = String(document?.relatedEntityType || '').toLowerCase()
  if (role === 'engineer' || role === 'electrical_engineer') {
    return entityType !== 'departments' && documentBelongsToUserScope(document, currentUser)
  }

  return false
}

/**
 * Checks whether a user has permission to delete a document.
 *
 * @param {Object} document - Document record.
 * @param {Object} currentUser - Authenticated user profile.
 * @returns {boolean}
 */
export function canUserDeleteDocument(document, currentUser) {
  if (!document || !currentUser) return false
  const status = String(currentUser.accountStatus || currentUser.status || '').toLowerCase()
  if (status === 'suspended' || status === 'rejected' || status === 'pending') return false

  const role = String(currentUser.role || '').toLowerCase().replace(/[\s-]/g, '_')
  if (role === 'super_admin' || role === 'superadmin') return true

  const callerUid = currentUser.uid || currentUser.id
  if (callerUid && document.uploadedBy === callerUid) return true
  if (role === 'department' || role === 'department_admin' || role === 'department_administrator') {
    return documentBelongsToUserScope(document, currentUser)
  }

  return false
}

/**
 * Comprehensive frontend permission check helper for documents.
 *
 * @param {Object|string} document - Document object or entityType (for upload action).
 * @param {Object} currentUser - Authenticated user profile.
 * @param {'read'|'download'|'preview'|'upload'|'create'|'delete'} [action='read']
 * @returns {{allowed: boolean, reason: string}}
 */
export function checkDocumentPermission(document, currentUser, action = 'read') {
  if (!currentUser) {
    return { allowed: false, reason: 'Authentication required.' }
  }
  const status = String(currentUser.accountStatus || currentUser.status || '').toLowerCase()
  if (status === 'suspended' || status === 'rejected' || status === 'pending') {
    return { allowed: false, reason: `Account status is ${status || 'inactive'}.` }
  }

  const normAction = String(action || 'read').toLowerCase()
  if (normAction === 'read' || normAction === 'download' || normAction === 'preview') {
    const allowed = canUserReadDocument(document, currentUser)
    return {
      allowed,
      reason: allowed ? 'Authorized' : 'You do not have permission to access this document.',
    }
  }

  if (normAction === 'upload' || normAction === 'create') {
    const entityType = typeof document === 'string' ? document : document?.relatedEntityType || 'general'
    const allowed = canUserUploadDocument(currentUser, entityType)
    return {
      allowed,
      reason: allowed ? 'Authorized' : `Your role is not authorized to upload documents for "${entityType}".`,
    }
  }

  if (normAction === 'delete') {
    const allowed = canUserDeleteDocument(document, currentUser)
    return {
      allowed,
      reason: allowed ? 'Authorized' : 'You do not have permission to delete this document.',
    }
  }

  return { allowed: false, reason: `Unknown document action "${action}".` }
}

/**
 * Uploads a document file to Firebase Storage and records its metadata in Realtime Database.
 *
 * @param {Object} params
 * @param {File|Object} params.file - File object or buffer.
 * @param {string} params.entityType - Target entity type (e.g. 'infrastructure', 'projects', 'general').
 * @param {string} params.entityId - Target entity identifier (e.g. 'MH-P-10482', user UID).
 * @param {string} [params.category] - Document category.
 * @param {string} [params.description] - Human-readable description.
 * @param {string} [params.targetUserUid] - Confirmed target user UID when uploading for a user account.
 * @param {Object} [params.currentUser] - Authenticated caller identity.
 * @param {Object} [params.options] - Operational options (e.g. timeoutMs).
 * @param {(progress: {bytesTransferred: number, totalBytes: number, percentage: number}) => void} [params.onProgress]
 * @returns {Promise<Object>} Created document record.
 */
export async function uploadDocument({
  file,
  entityType,
  entityId,
  category = 'General Documents',
  description = '',
  targetUserUid = null,
  currentUser = null,
  options = {},
  onProgress = null,
}) {
  const actorUid = requireAuthenticatedUid(currentUser)
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Authorized User'
  const actorRole = String(currentUser?.role || 'engineer').toLowerCase().replace(/[\s-]/g, '_')

  // Security enforcement: Ordinary users cannot upload documents to another user's account
  const confirmedTargetUid = targetUserUid ? String(targetUserUid).trim() : null

  if (confirmedTargetUid && confirmedTargetUid !== actorUid) {
    const isSuperAdmin = ['super_admin', 'superadmin', 'platform_administrator'].includes(actorRole)
    const isDeptAdmin = ['department', 'department_admin', 'department_administrator'].includes(actorRole)
    if (!isSuperAdmin && !isDeptAdmin) {
      throw new Error(`Unauthorized: User with role "${currentUser?.role || 'engineer'}" cannot upload documents to another user's account.`)
    }
  }

  // Verify caller permissions for the given entity
  if (!canUserUploadDocument(currentUser, entityType)) {
    throw new Error(`User with role "${currentUser?.role || 'engineer'}" is not authorized to upload documents for "${entityType}".`)
  }
  const departmentId = String(currentUser?.departmentId || currentUser?.verification?.departmentId || '').trim()
  const organizationId = String(currentUser?.organizationId || currentUser?.verification?.organizationId || '').trim()
  const ownershipMetadata = {
    ...(departmentId ? { departmentId } : {}),
    ...(organizationId ? { organizationId } : {}),
  }

  const fileValidation = validateDocumentFile(file)
  const metaValidation = validateDocumentMetadata({
    relatedEntityType: entityType,
    relatedEntityId: entityId,
    category,
    description,
  })
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured. Document metadata cannot be persisted.')
  }
  if (!storage) {
    throw new Error('Firebase Storage is not configured. Document files cannot be uploaded.')
  }

  const documentId = generateDocumentId()
  const cleanType = String(metaValidation.entityType || 'general').replace(/[^a-zA-Z0-9_-]/g, '_')
  const cleanEntityId = String(metaValidation.entityId || 'misc').replace(/[^a-zA-Z0-9_-]/g, '_')
  const cleanDocId = String(documentId).replace(/[^a-zA-Z0-9_-]/g, '_')
  const storagePath = generateStoragePath(cleanType, cleanEntityId, cleanDocId, fileValidation.sanitizedFilename)
  const now = Date.now()

  let downloadURL

  // Custom metadata aligned with storage.rules
  const customMetadata = {
    documentId: cleanDocId,
    relatedEntityType: cleanType,
    relatedEntityId: cleanEntityId,
    uploadedBy: actorUid,
    ...ownershipMetadata,
  }
  if (confirmedTargetUid) {
    customMetadata.targetUid = String(confirmedTargetUid).replace(/[^a-zA-Z0-9_-]/g, '_')
  }

  // Initial progress notification (0%)
  if (typeof onProgress === 'function') {
    onProgress({
      bytesTransferred: 0,
      totalBytes: fileValidation.fileSize,
      percentage: 0,
    })
  }

  if (file && (typeof file.arrayBuffer === 'function' || file instanceof Uint8Array || (typeof Blob !== 'undefined' && file instanceof Blob))) {
    const fileRef = storageRef(storage, storagePath)
    const bucketName = storage?.app?.options?.storageBucket || 'infra-a5e62.firebasestorage.app'
    const projectId = storage?.app?.options?.projectId || 'infra-a5e62'
    const errorContext = { bucket: bucketName, projectId }

    downloadURL = await new Promise((resolve, reject) => {
      let isSettled = false

      let uploadTask
      try {
        uploadTask = uploadBytesResumable(fileRef, file, {
          contentType: fileValidation.mimeType,
          customMetadata,
        })
      } catch (initErr) {
        isSettled = true
        reject(classifyStorageError(initErr, errorContext))
        return
      }

      // Stall detection and timeout configuration:
      // - initialConnectTimeoutMs: timeout if initial connection/preflight cannot be established (0 bytes)
      // - stallTimeoutMs: timeout if actively progressing upload freezes for this duration
      // - Actively progressing uploads (bytes transferring) reset the stall timer and are NOT prematurely cancelled
      const initialConnectTimeoutMs = options.initialConnectTimeoutMs || 35000
      const stallTimeoutMs = options.stallTimeoutMs || 30000
      let lastBytesTransferred = 0
      let uploadHasStarted = false
      let timer = null

      const clearAllTimers = () => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
      }

      const resetTimer = () => {
        clearAllTimers()
        if (isSettled) return
        const waitMs = uploadHasStarted ? stallTimeoutMs : initialConnectTimeoutMs
        timer = setTimeout(() => {
          if (!isSettled) {
            isSettled = true
            try {
              if (typeof uploadTask.cancel === 'function') {
                uploadTask.cancel()
              }
            } catch (cancelErr) {
              console.warn('[uploadDocument] uploadTask.cancel() failed:', cancelErr)
            }

            const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
            if (isOffline) {
              reject(classifyStorageError({ code: 'storage/no-connection' }, errorContext))
              return
            }

            if (uploadHasStarted) {
              reject(classifyStorageError({
                code: 'storage/stalled',
                message: `Upload stalled: Data transfer stopped responding after ${lastBytesTransferred} bytes transferred. Check your network connection and retry.`,
              }, errorContext))
            } else {
              reject(classifyStorageError({
                code: 'storage/connection-failed',
                message: `Storage connection failed: No upload session was established with Firebase Storage bucket "${bucketName}" within ${initialConnectTimeoutMs}ms. Verify that the bucket is initialized, project billing is active, and firebasestorage.googleapis.com is reachable.`,
              }, errorContext))
            }
          }
        }, waitMs)
      }

      resetTimer()

      uploadTask.on(
        'state_changed',
        (snapshot) => {
          if (isSettled) return
          const totalBytes = snapshot.totalBytes > 0 ? snapshot.totalBytes : fileValidation.fileSize
          const bytesTransferred = snapshot.bytesTransferred

          // If new bytes were transferred, mark upload as actively progressing and reset stall timer
          if (bytesTransferred > lastBytesTransferred) {
            uploadHasStarted = true
            lastBytesTransferred = bytesTransferred
            resetTimer()
          }

          const rawPercentage = totalBytes > 0 ? Math.round((bytesTransferred / totalBytes) * 100) : 0
          // Progress remains below 100% until complete callback succeeds and downloadURL is confirmed
          const displayPercentage = Math.min(rawPercentage, 99)
          if (typeof onProgress === 'function') {
            onProgress({
              bytesTransferred,
              totalBytes,
              percentage: displayPercentage,
            })
          }
        },
        (storageError) => {
          if (isSettled) return
          isSettled = true
          clearAllTimers()
          reject(classifyStorageError(storageError, errorContext))
        },
        async () => {
          if (isSettled) return
          isSettled = true
          clearAllTimers()
          try {
            const url = await getDownloadURL(fileRef)
            if (typeof onProgress === 'function') {
              onProgress({
                bytesTransferred: fileValidation.fileSize,
                totalBytes: fileValidation.fileSize,
                percentage: 100,
              })
            }
            resolve(url)
          } catch (urlErr) {
            reject(classifyStorageError(urlErr, errorContext))
          }
        }
      )
    })
  } else {
    throw new Error('A valid file object or buffer is required for upload.')
  }

  const documentRecord = {
    documentId,
    id: documentId,
    filename: fileValidation.sanitizedFilename,
    originalFilename: file.name || fileValidation.sanitizedFilename,
    storagePath,
    downloadURL,
    mimeType: fileValidation.mimeType,
    fileSize: fileValidation.fileSize,
    category: metaValidation.category,
    description: metaValidation.description,
    relatedEntityType: metaValidation.entityType,
    relatedEntityId: metaValidation.entityId,
    ...ownershipMetadata,
    ...(confirmedTargetUid ? { targetUserUid: confirmedTargetUid } : {}),
    uploadedBy: actorUid,
    uploadedByName: actorName,
    uploadedAt: now,
    createdAt: now,
    status: 'Active',
    version: 1,
  }

  // Persist metadata in Firebase Realtime Database
  if (database) {
    try {
      const docRef = child(ref(database), `documents/${documentId}`)
      await set(docRef, documentRecord)

      // Also persist document metadata against the target user's record
      if (confirmedTargetUid) {
        try {
          const userDocRef = child(ref(database), `users/${confirmedTargetUid}/documents/${documentId}`)
          await set(userDocRef, {
            documentId,
            filename: documentRecord.filename,
            downloadURL: documentRecord.downloadURL,
            storagePath: documentRecord.storagePath,
            category: documentRecord.category,
            uploadedAt: documentRecord.uploadedAt,
            uploadedBy: documentRecord.uploadedBy,
            uploadedByName: documentRecord.uploadedByName,
            fileSize: documentRecord.fileSize,
            mimeType: documentRecord.mimeType,
          })
        } catch (userDocErr) {
          console.warn('[documentService] Mirroring metadata to user profile warning:', userDocErr?.message || userDocErr)
        }
      }
    } catch (dbErr) {
      if (storage && storagePath) {
        try {
          const fileRef = storageRef(storage, storagePath)
          await deleteObject(fileRef)
        } catch (cleanupErr) {
          console.warn('[documentService] Failed to clean up storage object after database write failure:', cleanupErr)
        }
      }
      throw classifyDatabaseError(dbErr)
    }
  }

  // Append audit trail
  try {
    await createAuditLog({
      action: 'DOCUMENT_UPLOAD',
      targetId: documentId,
      targetType: 'document',
      details: `Document "${fileValidation.sanitizedFilename}" (${(fileValidation.fileSize / 1024).toFixed(0)} KB) uploaded for ${metaValidation.entityType} ${metaValidation.entityId}${confirmedTargetUid ? ` (Target User: ${confirmedTargetUid})` : ''}.`,
      actorUid,
      actorName,
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    })
  } catch (auditErr) {
    console.warn('[documentService] Audit log write warning:', auditErr?.message || auditErr)
  }

  return documentRecord
}

/**
 * Subscribes to real-time document metadata at `/documents`.
 *
 * @param {Object} [filterOptions]
 * @param {string} [filterOptions.entityType]
 * @param {string} [filterOptions.entityId]
 * @param {(docs: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @returns {() => void} Unsubscribe cleanup function.
 */
export function subscribeDocuments(filterOptions, onData, onError) {
  if (typeof filterOptions === 'function') {
    onError = onData
    onData = filterOptions
    filterOptions = {}
  }

  if (!database) {
    const error = new Error('Firebase Realtime Database is not configured. Document records cannot be loaded.')
    if (typeof onError === 'function') onError(error)
    else console.error('[documentService] subscribeDocuments error:', error)
    return () => {}
  }

  const docsRef = child(ref(database), 'documents')
  const docsQuery = getDocumentsQuery(docsRef, filterOptions?.currentUser)
  const unsubscribe = onValue(
    docsQuery,
    (snapshot) => {
      let docs = snapshotToArray(snapshot)
      if (filterOptions?.entityType) {
        docs = docs.filter((d) => d.relatedEntityType === filterOptions.entityType)
      }
      if (filterOptions?.entityId) {
        docs = docs.filter((d) => d.relatedEntityId === filterOptions.entityId)
      }
      if (filterOptions?.currentUser) {
        docs = docs.filter((d) => canUserReadDocument(d, filterOptions.currentUser))
      }
      onData(docs)
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[documentService] subscribeDocuments error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Retrieves all document records from Realtime Database.
 *
 * @param {Object} [options]
 * @param {string} [options.entityType]
 * @param {string} [options.entityId]
 * @param {string} [options.category]
 * @param {Object} [options.currentUser]
 * @returns {Promise<Array<Object>>}
 */
export async function getAllDocuments(options = {}) {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured. Document records cannot be loaded.')
  }

  try {
    const docsRef = child(ref(database), 'documents')
    const docsQuery = getDocumentsQuery(docsRef, options.currentUser)
    const snap = await get(docsQuery)
    let docs = snapshotToArray(snap)

    if (options.entityType) {
      docs = docs.filter((d) => d.relatedEntityType === options.entityType)
    }
    if (options.entityId) {
      docs = docs.filter((d) => d.relatedEntityId === options.entityId)
    }
    if (options.category) {
      docs = docs.filter((d) => d.category === options.category)
    }
    if (options.currentUser) {
      docs = docs.filter((d) => canUserReadDocument(d, options.currentUser))
    }
    return docs
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Retrieves a single document by ID from `/documents/{documentId}`.
 *
 * @param {string} documentId
 * @param {Object} [currentUser=null]
 * @returns {Promise<Object|null>}
 */
export async function getDocument(documentId, currentUser = null) {
  if (!documentId || typeof documentId !== 'string') {
    throw new Error('Valid Document ID is required.')
  }
  if (!database) {
    return null
  }

  try {
    const docRef = child(ref(database), `documents/${documentId.trim()}`)
    const snap = await get(docRef)
    if (!snap.exists()) return null
    const docRecord = { id: snap.key, documentId: snap.key, ...snap.val() }
    if (currentUser && !canUserReadDocument(docRecord, currentUser)) {
      throw new Error(`Unauthorized: You do not have permission to access document "${documentId}".`)
    }
    return docRecord
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Deletes a document file from Firebase Storage and its metadata from Realtime Database.
 *
 * @param {string} documentId
 * @param {Object} currentUser
 * @returns {Promise<{success: boolean, documentId: string}>}
 */
export async function deleteDocument(documentId, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Authorized User'
  const actorRole = currentUser?.role || 'engineer'

  if (!documentId || typeof documentId !== 'string') {
    throw new Error('Valid Document ID is required for deletion.')
  }

  const existing = await getDocument(documentId)
  if (!existing) {
    throw new Error(`Document with ID "${documentId}" was not found.`)
  }

  if (!canUserDeleteDocument(existing, currentUser)) {
    throw new Error(`User with role "${actorRole}" is not authorized to delete this document.`)
  }

  // Attempt Storage file removal
  if (storage && existing.storagePath) {
    try {
      const fileRef = storageRef(storage, existing.storagePath)
      await deleteObject(fileRef)
    } catch (storageErr) {
      if (storageErr?.code === 'storage/unauthorized') {
        throw new Error('Firebase Storage access denied: You are not authorized to delete this file.', { cause: storageErr })
      }
      console.warn('[documentService] Storage file deletion warning (file may not exist):', storageErr?.message || storageErr)
    }
  }

  // Remove metadata from Realtime Database
  if (database) {
    try {
      const docRef = child(ref(database), `documents/${documentId}`)
      await set(docRef, null)

      // Also clean up mirrored user profile reference if present
      const targetUid = existing.targetUserUid
      if (targetUid) {
        try {
          const userDocRef = child(ref(database), `users/${targetUid}/documents/${documentId}`)
          await set(userDocRef, null)
        } catch (mirrorErr) {
          console.warn('[deleteDocument] Mirrored user document cleanup failed:', mirrorErr)
        }
      }
    } catch (dbErr) {
      throw classifyDatabaseError(dbErr)
    }
  }

  // Append audit trail
  try {
    await createAuditLog({
      action: 'DOCUMENT_DELETED',
      targetId: documentId,
      targetType: 'document',
      details: `Document "${existing.filename}" (${existing.category}) was deleted from ${existing.relatedEntityType} ${existing.relatedEntityId}.`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    })
  } catch (auditErr) {
    console.warn('[documentService] Audit log write warning:', auditErr?.message || auditErr)
  }

  return { success: true, documentId }
}

/**
 * Filters a list of documents in memory.
 *
 * @param {Array<Object>} documents
 * @param {Object} [filters]
 * @param {string} [filters.search]
 * @param {string} [filters.category]
 * @param {string} [filters.entityType]
 * @param {string} [filters.entityId]
 * @returns {Array<Object>}
 */
export function filterDocuments(documents = [], filters = {}) {
  if (!Array.isArray(documents)) return []

  const q = (filters.search || '').trim().toLowerCase()
  const cat = (filters.category || 'All').trim()
  const entityType = (filters.entityType || 'All').trim()
  const entityId = (filters.entityId || '').trim()

  return documents.filter((doc) => {
    if (!doc) return false

    if (q) {
      const name = (doc.filename || doc.originalFilename || '').toLowerCase()
      const desc = (doc.description || '').toLowerCase()
      const uploader = (doc.uploadedByName || '').toLowerCase()
      const id = (doc.documentId || doc.id || '').toLowerCase()
      if (!name.includes(q) && !desc.includes(q) && !uploader.includes(q) && !id.includes(q)) {
        return false
      }
    }

    if (cat !== 'All' && doc.category !== cat) {
      return false
    }

    if (entityType !== 'All' && doc.relatedEntityType !== entityType) {
      return false
    }

    if (entityId && doc.relatedEntityId !== entityId) {
      return false
    }

    return true
  })
}
