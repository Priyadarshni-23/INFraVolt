import {
  child,
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  serverTimestamp,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import { snapshotToArray } from './dbService.js'
import { isOrganizationApproved } from './verificationService.js'
import { logDiagnostic } from '../../utils/diagnosticLogger.js'
import { getReferenceImageIdForCategory } from '../../utils/complaintReferenceImages.js'
import { isComplaintWorkOrderCompleted } from './complaintWorkOrderService.js'

export const COMPLAINT_CATEGORIES = Object.freeze([
  'Damaged electric pole',
  'Fallen electric pole',
  'Transformer problem',
  'Exposed electrical wires',
  'Damaged distribution box',
  'Underground cable problem',
  'Other electricity infrastructure issues',
])

export const COMPLAINT_STATUSES = Object.freeze({
  SUBMITTED: 'Submitted',
  UNDER_ADMIN_REVIEW: 'Under Admin Review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  FORWARDED_TO_DEPARTMENT: 'Forwarded to Department',
  IN_PROGRESS: 'In Progress',
  RESOLVED: 'Resolved',
})

export const SUBMISSION_COOLDOWN_MS = 60_000

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const POSTAL_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\s-]{2,11}$/
const REF_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const SESSION_COOLDOWN_KEY = 'infravolt-citizen-last-complaint-at'

const pendingAdminOperations = new Set()
const pendingDepartmentOperations = new Set()

function cleanText(value, maxLength = 500) {
  if (typeof value !== 'string') return ''
  return Array.from(value, (char) => {
    const code = char.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : char
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

function cleanMultilineText(value, maxLength = 2000) {
  if (typeof value !== 'string') return ''
  return Array.from(value, (char) => {
    const code = char.charCodeAt(0)
    if (char === '\n' || char === '\r') return '\n'
    return code < 32 || code === 127 ? ' ' : char
  })
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength)
}

function getRandomBytes(length) {
  const bytes = new Uint8Array(length)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
    return bytes
  }
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256)
  }
  return bytes
}

export function generateComplaintId() {
  const bytes = getRandomBytes(8)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `CMP-${Date.now().toString(36).toUpperCase()}-${hex.toUpperCase()}`
}

export function generateComplaintReferenceNumber(date = new Date()) {
  const year = date instanceof Date ? date.getFullYear() : new Date().getFullYear()
  const bytes = getRandomBytes(6)
  let suffix = ''
  for (let i = 0; i < 6; i += 1) {
    suffix += REF_ALPHABET[bytes[i] % REF_ALPHABET.length]
  }
  return `IVC-${year}-${suffix}`
}

export function normalizeReferenceNumber(referenceNumber) {
  return String(referenceNumber || '').trim().toUpperCase()
}

export function normalizeContactPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '')
  if (digits.length > 10) return digits.slice(-10)
  return digits
}

export function normalizeContactEmail(email) {
  return String(email || '').trim().toLowerCase()
}

export async function sha256Hex(input) {
  const encoded = new TextEncoder().encode(String(input || ''))
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error('Secure Web Crypto hashing is unavailable in this environment.')
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function computeTrackingLookupKeys(referenceNumber, { phone = '', email = '' } = {}) {
  const cleanRef = normalizeReferenceNumber(referenceNumber)
  const cleanPhone = normalizeContactPhone(phone)
  const cleanEmail = normalizeContactEmail(email)
  if (!cleanRef) {
    throw new Error('Complaint reference number is required.')
  }
  const phoneKey = cleanPhone
    ? await sha256Hex(`infravolt-track:v1:phone:${cleanRef}:${cleanPhone}`)
    : ''
  const emailKey = cleanEmail
    ? await sha256Hex(`infravolt-track:v1:email:${cleanRef}:${cleanEmail}`)
    : ''
  return { phoneKey, emailKey }
}

export async function computeRateLimitKey(email, phone) {
  const cleanEmail = normalizeContactEmail(email)
  const cleanPhone = normalizeContactPhone(phone)
  return sha256Hex(`infravolt-rl:v1:${cleanEmail}:${cleanPhone}`)
}

export async function computeDedupeKey(sanitized, nowMs = Date.now()) {
  const hourBucket = Math.floor(nowMs / (60 * 60 * 1000))
  const latBucket = Number(sanitized.coordinates.latitude).toFixed(3)
  const lngBucket = Number(sanitized.coordinates.longitude).toFixed(3)
  const raw = [
    normalizeContactEmail(sanitized.citizenEmail),
    sanitized.category,
    sanitized.title.toLowerCase(),
    `${latBucket},${lngBucket}`,
    String(hourBucket),
  ].join('|')
  return sha256Hex(`infravolt-dedupe:v1:${raw}`)
}

export function validateCitizenComplaintInput(payload = {}) {
  const errors = {}

  if (typeof payload.honeypot === 'string' && payload.honeypot.trim().length > 0) {
    errors.form = 'Submission rejected by automated spam protection.'
    return { errors, sanitized: null }
  }

  const citizenName = cleanText(payload.citizenName, 120)
  const citizenPhone = cleanText(payload.citizenPhone, 25)
  const phoneDigits = normalizeContactPhone(citizenPhone)
  const citizenEmail = normalizeContactEmail(cleanText(payload.citizenEmail, 160))

  if (citizenName.length < 2) {
    errors.citizenName = 'Enter your full name (at least 2 characters).'
  }
  if (!/^\+?[\d\s().-]{8,25}$/.test(citizenPhone) || phoneDigits.length < 8 || phoneDigits.length > 15) {
    errors.citizenPhone = 'Enter a valid contact number with 8 to 15 digits.'
  }
  if (!EMAIL_PATTERN.test(citizenEmail)) {
    errors.citizenEmail = 'Enter a valid email address.'
  }

  const title = cleanText(payload.title, 150)
  const category = cleanText(payload.category, 80)
  const description = cleanMultilineText(payload.description, 2000)
  const noticedAt = cleanText(payload.noticedAt, 40)

  if (title.length < 5) {
    errors.title = 'Enter a clear complaint title (at least 5 characters).'
  }
  if (!COMPLAINT_CATEGORIES.includes(category)) {
    errors.category = 'Select one of the valid electricity infrastructure categories.'
  }
  if (description.length < 15) {
    errors.description = 'Provide a detailed description (at least 15 characters).'
  }
  if (!noticedAt) {
    errors.noticedAt = 'Select the date and time when the issue was noticed.'
  } else {
    const parsedTime = Date.parse(noticedAt)
    if (!Number.isFinite(parsedTime)) {
      errors.noticedAt = 'Enter a valid date and time.'
    } else if (parsedTime > Date.now() + 15 * 60 * 1000) {
      errors.noticedAt = 'The noticed date and time cannot be in the future.'
    }
  }

  const rawAddress = payload.address || {}
  const houseNumber = cleanText(rawAddress.houseNumber, 60)
  const street = cleanText(rawAddress.street, 200)
  const area = cleanText(rawAddress.area, 120)
  const city = cleanText(rawAddress.city, 100)
  const district = cleanText(rawAddress.district, 100)
  const state = cleanText(rawAddress.state, 100)
  const postalCode = cleanText(rawAddress.postalCode, 12)

  if (street.length < 2) errors.street = 'Enter the street or road name.'
  if (area.length < 2) errors.area = 'Enter the area or locality.'
  if (city.length < 2) errors.city = 'Enter the city or town.'
  if (district.length < 2) errors.district = 'Enter the district.'
  if (state.length < 2) errors.state = 'Enter the state.'
  if (!POSTAL_CODE_PATTERN.test(postalCode)) {
    errors.postalCode = 'Enter a valid postal code.'
  }

  const rawCoords = payload.coordinates || {}
  const latStr = String(rawCoords.latitude ?? '').trim()
  const lngStr = String(rawCoords.longitude ?? '').trim()
  const latitude = latStr === '' ? NaN : Number(latStr)
  const longitude = lngStr === '' ? NaN : Number(lngStr)

  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    errors.latitude = 'Enter a valid latitude between -90 and 90, or pick a point on the map.'
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    errors.longitude = 'Enter a valid longitude between -180 and 180, or pick a point on the map.'
  }

  if (Object.keys(errors).length > 0) {
    return { errors, sanitized: null }
  }

  return {
    errors: {},
    sanitized: {
      citizenName,
      citizenPhone,
      citizenEmail,
      title,
      category,
      description,
      noticedAt,
      address: {
        houseNumber,
        street,
        area,
        city,
        district,
        state,
        postalCode,
      },
      coordinates: {
        latitude: Number(latitude.toFixed(6)),
        longitude: Number(longitude.toFixed(6)),
      },
    },
  }
}

export function buildPublicTrackingProjection({
  referenceNumber,
  category,
  status,
  resolutionStatus,
  publicRemarks,
  rejectionReason = '',
  departmentProgress = '',
  submittedAt,
  updatedAt,
  statusHistory = {},
}) {
  return {
    referenceNumber,
    category,
    status,
    resolutionStatus,
    publicRemarks,
    rejectionReason: rejectionReason || '',
    departmentProgress: departmentProgress || '',
    submittedAt,
    updatedAt,
    statusHistory,
  }
}

function getSessionCooldownRemainingMs() {
  try {
    const raw = globalThis.sessionStorage?.getItem(SESSION_COOLDOWN_KEY)
    const lastAt = Number(raw)
    if (!Number.isFinite(lastAt) || lastAt <= 0) return 0
    const elapsed = Date.now() - lastAt
    return elapsed < SUBMISSION_COOLDOWN_MS ? SUBMISSION_COOLDOWN_MS - elapsed : 0
  } catch {
    return 0
  }
}

function recordSessionSubmissionTime() {
  try {
    globalThis.sessionStorage?.setItem(SESSION_COOLDOWN_KEY, String(Date.now()))
  } catch {
    // Ignore storage unavailability
  }
}

export async function submitCitizenComplaint(payload, {
  complaintId: providedComplaintId,
  referenceNumber: providedReferenceNumber,
  db = database,
  refFn = ref,
  updateFn = update,
} = {}) {
  if (!db) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  const remainingCooldownMs = getSessionCooldownRemainingMs()
  if (remainingCooldownMs > 0) {
    const waitSeconds = Math.ceil(remainingCooldownMs / 1000)
    throw new Error(`Please wait ${waitSeconds} seconds before submitting another complaint.`)
  }

  const { errors, sanitized } = validateCitizenComplaintInput(payload)
  if (!sanitized) {
    const firstMsg = Object.values(errors)[0] || 'Please correct the highlighted form errors.'
    const err = new Error(firstMsg)
    err.validationErrors = errors
    throw err
  }

  const complaintId = (typeof providedComplaintId === 'string' && /^CMP-[A-Za-z0-9_-]{8,64}$/.test(providedComplaintId))
    ? providedComplaintId
    : generateComplaintId()
  const referenceNumber = (typeof providedReferenceNumber === 'string' && /^IVC-\d{4}-[A-Z0-9]{6}$/.test(providedReferenceNumber))
    ? providedReferenceNumber
    : generateComplaintReferenceNumber()

  const [trackingKeys, rateLimitKey, dedupeKey] = await Promise.all([
    computeTrackingLookupKeys(referenceNumber, {
      phone: sanitized.citizenPhone,
      email: sanitized.citizenEmail,
    }),
    computeRateLimitKey(sanitized.citizenEmail, sanitized.citizenPhone),
    computeDedupeKey(sanitized),
  ])

  const clientTimestamp = Date.now()
  const initialHistoryEventId = 'evt-01-submitted'
  const initialHistory = {
    [initialHistoryEventId]: {
      id: initialHistoryEventId,
      status: COMPLAINT_STATUSES.SUBMITTED,
      timestamp: clientTimestamp,
      publicRemark: 'Complaint submitted and queued for Super Admin verification.',
      actorRoleLabel: 'Citizen Portal',
    },
  }

  const referenceImageId = getReferenceImageIdForCategory(sanitized.category)

  const complaintRecord = {
    id: complaintId,
    referenceNumber,
    citizenName: sanitized.citizenName,
    citizenPhone: sanitized.citizenPhone,
    citizenEmail: sanitized.citizenEmail,
    title: sanitized.title,
    category: sanitized.category,
    referenceImageId,
    description: sanitized.description,
    noticedAt: sanitized.noticedAt,
    address: sanitized.address,
    coordinates: sanitized.coordinates,
    status: COMPLAINT_STATUSES.SUBMITTED,
    reviewStatus: 'Pending',
    isForwardedToDepartment: false,
    publicRemarks: 'Complaint received and awaiting Super Admin verification.',
    resolutionStatus: 'Pending Verification',
    departmentProgress: '',
    trackingKeys,
    rateLimitKey,
    dedupeKey,
    statusHistory: initialHistory,
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }

  const trackingProjection = buildPublicTrackingProjection({
    referenceNumber,
    category: sanitized.category,
    status: COMPLAINT_STATUSES.SUBMITTED,
    resolutionStatus: 'Pending Verification',
    publicRemarks: 'Complaint received and awaiting Super Admin verification.',
    departmentProgress: '',
    rejectionReason: '',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    statusHistory: initialHistory,
  })

  const pathUpdates = {
    [`citizen_complaints/${complaintId}`]: complaintRecord,
    [`citizen_complaint_tracking/${trackingKeys.phoneKey}`]: trackingProjection,
    [`citizen_complaint_tracking/${trackingKeys.emailKey}`]: trackingProjection,
    [`citizen_complaint_rate_limits/${rateLimitKey}`]: {
      lastSubmittedAt: serverTimestamp(),
    },
    [`citizen_complaint_dedupe/${dedupeKey}`]: {
      createdAt: serverTimestamp(),
    },
  }

  try {
    await updateFn(refFn(db), pathUpdates)
    recordSessionSubmissionTime()
    return {
      complaintId,
      referenceNumber,
      referenceImageId,
      submittedAt: clientTimestamp,
    }
  } catch (error) {
    const rawText = String(`${error?.code || ''} ${error?.message || ''}`)
    const attemptedRootPaths = [
      `citizen_complaints/${complaintId}`,
      'citizen_complaint_tracking/*',
      'citizen_complaint_rate_limits/*',
      'citizen_complaint_dedupe/*',
    ]
    let finalError
    if (/too large|max_size|payload/i.test(rawText)) {
      finalError = new Error(
        'Complaint payload exceeded Firebase Realtime Database size limits. Please check your form details and retry.',
        { cause: error },
      )
      finalError.code = error?.code || 'database/payload-too-large'
    } else if (/quota|resource-exhausted/i.test(rawText)) {
      finalError = new Error(
        'Firebase Realtime Database quota limit reached. Try again later or contact support.',
        { cause: error },
      )
      finalError.code = error?.code || 'database/quota-exceeded'
    } else if (/network|disconnected|offline|unavailable|failed to fetch/i.test(rawText)) {
      finalError = new Error(
        'Network interruption while saving your complaint. Your details are preserved—please retry.',
        { cause: error },
      )
      finalError.code = error?.code || 'database/network-failed'
    } else if (/permission_denied|permission[- ]denied|client doesn't have permission/i.test(rawText)) {
      const fbCode = error?.code || 'PERMISSION_DENIED'
      const fbMsg = error?.message || 'Permission denied'
      finalError = new Error(
        `Realtime Database rejected the submission (${fbCode}: ${fbMsg}) at citizen_complaints/${complaintId}. Wait 60 seconds if you recently submitted a matching report, or confirm database.rules.json is deployed.`,
        { cause: error },
      )
      finalError.code = 'database/permission-denied'
      finalError.originalFirebaseErrorCode = fbCode
      finalError.originalFirebaseErrorMessage = fbMsg
    } else {
      finalError = classifyDatabaseError(error, { path: 'citizen_complaints', resourceLabel: 'citizen complaint submission' })
    }

    finalError.attemptedPaths = attemptedRootPaths
    logDiagnostic('CITIZEN_COMPLAINT_SUBMIT_ERROR', {
      errorCode: finalError.code || 'unknown',
      originalFirebaseErrorCode: error?.code || null,
      originalFirebaseErrorMessage: String(error?.message || '').slice(0, 240),
      attemptedPaths: attemptedRootPaths,
    })

    throw finalError
  }
}

export async function trackCitizenComplaint({
  referenceNumber,
  verificationType = 'phone',
  verificationValue = '',
} = {}, { db = database } = {}) {
  if (!db) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  const cleanRef = normalizeReferenceNumber(referenceNumber)
  if (!/^IVC-\d{4}-[A-Z0-9]{6}$/.test(cleanRef)) {
    throw new Error('Enter a valid complaint reference number (for example, IVC-2026-8K4M2P).')
  }

  const mode = verificationType === 'email' ? 'email' : 'phone'
  const cleanVerification = String(verificationValue || '').trim()
  if (!cleanVerification) {
    throw new Error(
      mode === 'email'
        ? 'Enter the email address used when submitting the complaint.'
        : 'Enter the contact number used when submitting the complaint.',
    )
  }

  if (mode === 'email' && !EMAIL_PATTERN.test(normalizeContactEmail(cleanVerification))) {
    throw new Error('Enter a valid email address.')
  }
  if (mode === 'phone' && normalizeContactPhone(cleanVerification).length < 8) {
    throw new Error('Enter a valid contact number with at least 8 digits.')
  }

  const keys = await computeTrackingLookupKeys(cleanRef, {
    phone: mode === 'phone' ? cleanVerification : '',
    email: mode === 'email' ? cleanVerification : '',
  })
  const lookupKey = mode === 'email' ? keys.emailKey : keys.phoneKey

  try {
    const snap = await get(child(ref(db), `citizen_complaint_tracking/${lookupKey}`))
    if (!snap.exists()) {
      throw new Error('No complaint matched that reference number and verification detail. Check both values and try again.')
    }
    const record = snap.val()
    return sanitizePublicTrackingRecord(record)
  } catch (error) {
    if (error?.message?.startsWith('No complaint matched')) throw error
    throw classifyDatabaseError(error, { path: 'citizen_complaint_tracking', resourceLabel: 'complaint tracking' })
  }
}

export function sanitizePublicTrackingRecord(record) {
  if (!record || typeof record !== 'object') return null
  const historyList = record.statusHistory && typeof record.statusHistory === 'object'
    ? Object.values(record.statusHistory)
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry) => ({
        id: entry.id || '',
        status: entry.status || '',
        timestamp: entry.timestamp || null,
        publicRemark: entry.publicRemark || '',
        actorRoleLabel: entry.actorRoleLabel || '',
      }))
      .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0))
    : []

  return {
    referenceNumber: record.referenceNumber || '',
    category: record.category || '',
    submittedAt: record.submittedAt || null,
    status: record.status || COMPLAINT_STATUSES.SUBMITTED,
    publicRemarks: record.publicRemarks || '',
    rejectionReason: record.status === COMPLAINT_STATUSES.REJECTED ? (record.rejectionReason || '') : '',
    departmentProgress: record.departmentProgress || '',
    resolutionStatus: record.resolutionStatus || '',
    updatedAt: record.updatedAt || null,
    statusHistory: historyList,
  }
}

function assertActiveSuperAdmin(currentUser) {
  const uid = currentUser?.uid || auth?.currentUser?.uid || ''
  const role = String(currentUser?.role || currentUser?.claims?.role || '').trim().toLowerCase()
  const status = String(currentUser?.accountStatus || currentUser?.status || currentUser?.claims?.accountStatus || '').trim().toLowerCase()
  if (!uid || role !== 'super_admin' || (status && status !== 'active')) {
    const err = new Error('Only an active Super Admin can review or forward citizen complaints.')
    err.code = 'permission-denied'
    throw err
  }
  return uid
}

function assertActiveDepartmentUser(currentUser, complaint) {
  const uid = currentUser?.uid || auth?.currentUser?.uid || ''
  const role = String(currentUser?.role || currentUser?.claims?.role || '').trim().toLowerCase()
  const status = String(currentUser?.accountStatus || currentUser?.status || currentUser?.claims?.accountStatus || '').trim().toLowerCase()
  const userDeptId = String(
    currentUser?.departmentId || currentUser?.organizationId || currentUser?.claims?.departmentId || currentUser?.claims?.organizationId || '',
  ).trim()

  if (!uid || (role !== 'department' && role !== 'department_admin' && role !== 'electricity_department') || (status && status !== 'active')) {
    const err = new Error('Only an active Electricity Department administrator can update complaint progress.')
    err.code = 'permission-denied'
    throw err
  }

  const assignedDept = String(complaint?.assignedDepartmentId || '').trim()
  const assignedOrg = String(complaint?.assignedOrganizationId || '').trim()
  if (!userDeptId || (!assignedDept && !assignedOrg) || (userDeptId !== assignedDept && userDeptId !== assignedOrg)) {
    const err = new Error('You do not have permission to update complaints assigned to another department.')
    err.code = 'permission-denied'
    throw err
  }
  return uid
}

function normalizeComplaintRecord(raw) {
  if (!raw || typeof raw !== 'object') return null
  const statusHistory = raw.statusHistory && typeof raw.statusHistory === 'object'
    ? Object.values(raw.statusHistory).sort((a, b) => Number(a?.timestamp || 0) - Number(b?.timestamp || 0))
    : []
  return {
    ...raw,
    referenceImageId: raw.referenceImageId || getReferenceImageIdForCategory(raw.category),
    statusHistoryList: statusHistory,
  }
}

export function subscribeAllCitizenComplaints(onData, onError, { db = database } = {}) {
  if (!db) {
    onData([])
    return () => {}
  }
  const complaintsRef = child(ref(db), 'citizen_complaints')
  return onValue(
    complaintsRef,
    (snapshot) => {
      const items = snapshotToArray(snapshot)
        .map(normalizeComplaintRecord)
        .filter(Boolean)
        .sort((a, b) => Number(b.submittedAt || b.createdAt || 0) - Number(a.submittedAt || a.createdAt || 0))
      onData(items)
    },
    (error) => {
      const classified = classifyDatabaseError(error, { path: 'citizen_complaints', resourceLabel: 'citizen complaints' })
      if (onError) onError(classified)
      else console.error('[citizenComplaintService] Super Admin subscription error:', classified)
    },
  )
}

export function subscribeDepartmentCitizenComplaints(departmentId, onData, onError, { db = database } = {}) {
  if (!db || !departmentId) {
    onData([])
    return () => {}
  }
  const cleanDeptId = String(departmentId).trim()
  const q = query(
    child(ref(db), 'citizen_complaints'),
    orderByChild('assignedDepartmentId'),
    equalTo(cleanDeptId),
  )

  return onValue(
    q,
    (snapshot) => {
      const items = snapshotToArray(snapshot)
        .map(normalizeComplaintRecord)
        .filter((item) => (
          item
          && item.reviewStatus === 'Approved'
          && item.isForwardedToDepartment === true
          && [
            COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT,
            COMPLAINT_STATUSES.IN_PROGRESS,
            COMPLAINT_STATUSES.RESOLVED,
          ].includes(item.status)
        ))
        .sort((a, b) => Number(b.forwardedAt || b.updatedAt || 0) - Number(a.forwardedAt || a.updatedAt || 0))
      onData(items)
    },
    (error) => {
      const classified = classifyDatabaseError(error, { path: 'citizen_complaints', resourceLabel: 'department citizen complaints' })
      if (onError) onError(classified)
      else console.error('[citizenComplaintService] Department subscription error:', classified)
    },
  )
}

export function subscribeComplaintAuditLogs(complaintId, onData, onError, { db = database } = {}) {
  if (!db || !complaintId) {
    onData([])
    return () => {}
  }
  const logRef = child(ref(db), `citizen_complaint_audit_logs/${complaintId}`)
  return onValue(
    logRef,
    (snapshot) => {
      const items = snapshotToArray(snapshot)
        .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
      onData(items)
    },
    (error) => {
      const classified = classifyDatabaseError(error, {
        path: `citizen_complaint_audit_logs/${complaintId}`,
        resourceLabel: 'complaint audit logs',
      })
      if (onError) onError(classified)
      else console.warn('[citizenComplaintService] Audit log subscription error:', classified)
    },
  )
}

function buildTrackingSyncUpdates(complaint, nextFields) {
  const keys = complaint?.trackingKeys || {}
  const updates = {}
  const targetKeys = [keys.phoneKey, keys.emailKey].filter((k) => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k))
  for (const key of targetKeys) {
    for (const [field, value] of Object.entries(nextFields)) {
      updates[`citizen_complaint_tracking/${key}/${field}`] = value
    }
  }
  return updates
}

function makeHistoryEventKey(prefix) {
  const bytes = getRandomBytes(3)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `evt-${Date.now()}-${prefix}-${hex}`
}

async function applyAdminComplaintTransition(complaint, currentUser, {
  allowedFrom,
  action,
  nextStatus,
  nextReviewStatus,
  publicRemarks,
  adminPrivateRemarks = '',
  rejectionReason = '',
  resolutionStatus,
  department = null,
  db = database,
}) {
  if (!db) throw new Error('Firebase Realtime Database is not configured.')
  const adminUid = assertActiveSuperAdmin(currentUser)
  const complaintId = String(complaint?.id || '').trim()
  if (!complaintId) throw new Error('A valid complaint ID is required.')

  const lockKey = `${complaintId}:${action}`
  if (pendingAdminOperations.has(lockKey)) {
    throw new Error('This complaint action is already in progress. Duplicate requests are prevented.')
  }
  pendingAdminOperations.add(lockKey)

  try {
    const snap = await get(child(ref(db), `citizen_complaints/${complaintId}`))
    if (!snap.exists()) throw new Error('Complaint record was not found.')
    const live = snap.val()
    const previousStatus = live.status

    if (!allowedFrom.includes(previousStatus)) {
      if (nextStatus === COMPLAINT_STATUSES.APPROVED && (
        previousStatus === COMPLAINT_STATUSES.APPROVED
        || previousStatus === COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT
        || previousStatus === COMPLAINT_STATUSES.IN_PROGRESS
        || previousStatus === COMPLAINT_STATUSES.RESOLVED
      )) {
        throw new Error('This complaint has already been approved. Duplicate approval is not permitted.')
      }
      if (nextStatus === COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT && (
        previousStatus === COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT
        || previousStatus === COMPLAINT_STATUSES.IN_PROGRESS
        || previousStatus === COMPLAINT_STATUSES.RESOLVED
      )) {
        throw new Error('This complaint has already been forwarded to an Electricity Department.')
      }
      throw new Error(`Cannot perform '${action}' while complaint status is '${previousStatus}'.`)
    }

    const nowMs = Date.now()
    const eventKey = makeHistoryEventKey(action.toLowerCase())
    const auditKey = `aud-${nowMs}-${action.toLowerCase()}`
    const cleanPublicRemark = cleanText(publicRemarks, 400)
    const cleanPrivateRemark = cleanText(adminPrivateRemarks, 600)
    const cleanRejectionReason = cleanText(rejectionReason, 500)

    const historyEntry = {
      id: eventKey,
      status: nextStatus,
      timestamp: nowMs,
      publicRemark: cleanPublicRemark,
      actorRoleLabel: 'Super Admin',
    }

    const complaintPatch = {
      status: nextStatus,
      reviewStatus: nextReviewStatus,
      publicRemarks: cleanPublicRemark,
      resolutionStatus,
      updatedAt: serverTimestamp(),
      lastActionByUid: adminUid,
      lastActionAt: serverTimestamp(),
      [`statusHistory/${eventKey}`]: historyEntry,
    }

    if (cleanPrivateRemark) {
      complaintPatch.adminPrivateRemarks = cleanPrivateRemark
    }

    if (action === 'APPROVE') {
      complaintPatch.approvedBy = adminUid
      complaintPatch.approvedAt = serverTimestamp()
    } else if (action === 'REJECT') {
      complaintPatch.rejectedBy = adminUid
      complaintPatch.rejectedAt = serverTimestamp()
      complaintPatch.rejectionReason = cleanRejectionReason
    } else if (action === 'FORWARD') {
      if (!department?.id || !isOrganizationApproved(department)) {
        throw new Error('Select an active, approved Electricity Department before forwarding.')
      }
      complaintPatch.isForwardedToDepartment = true
      complaintPatch.assignedDepartmentId = String(department.id).trim()
      complaintPatch.assignedOrganizationId = String(department.organizationId || department.id).trim()
      complaintPatch.assignedDepartmentName = String(department.name || department.departmentName || department.id).trim()
      complaintPatch.forwardedBy = adminUid
      complaintPatch.forwardedAt = serverTimestamp()
      complaintPatch.departmentProgress = `Forwarded to ${complaintPatch.assignedDepartmentName}`
    }

    const pathUpdates = {}
    for (const [k, v] of Object.entries(complaintPatch)) {
      pathUpdates[`citizen_complaints/${complaintId}/${k}`] = v
    }

    const trackingSync = buildTrackingSyncUpdates(live, {
      status: nextStatus,
      publicRemarks: cleanPublicRemark,
      resolutionStatus,
      updatedAt: serverTimestamp(),
      ...(action === 'REJECT' ? { rejectionReason: cleanRejectionReason } : {}),
      ...(action === 'FORWARD' ? { departmentProgress: `Assigned to ${complaintPatch.assignedDepartmentName}` } : {}),
      [`statusHistory/${eventKey}`]: historyEntry,
    })
    Object.assign(pathUpdates, trackingSync)

    pathUpdates[`citizen_complaint_audit_logs/${complaintId}/${auditKey}`] = {
      id: auditKey,
      complaintId,
      referenceNumber: live.referenceNumber || '',
      adminUid,
      actorUid: adminUid,
      actorRole: 'super_admin',
      action,
      previousStatus,
      newStatus: nextStatus,
      remarks: cleanPrivateRemark || cleanPublicRemark || cleanRejectionReason || '',
      publicRemarks: cleanPublicRemark,
      timestamp: serverTimestamp(),
      recordedAtMs: nowMs,
    }

    await update(ref(db), pathUpdates)

    return { status: nextStatus, reviewStatus: nextReviewStatus }
  } catch (error) {
    throw classifyDatabaseError(error, { path: `citizen_complaints/${complaintId}`, resourceLabel: 'citizen complaint' })
  } finally {
    pendingAdminOperations.delete(lockKey)
  }
}

export function markComplaintUnderReview(complaint, currentUser, remarks = '', options = {}) {
  return applyAdminComplaintTransition(complaint, currentUser, {
    allowedFrom: [COMPLAINT_STATUSES.SUBMITTED],
    action: 'MARK_UNDER_REVIEW',
    nextStatus: COMPLAINT_STATUSES.UNDER_ADMIN_REVIEW,
    nextReviewStatus: 'Under Review',
    publicRemarks: remarks || 'Your complaint is currently under verification by the Super Admin.',
    adminPrivateRemarks: remarks,
    resolutionStatus: 'Under Admin Review',
    ...options,
  })
}

export function approveCitizenComplaint(complaint, currentUser, {
  publicRemarks = '',
  adminPrivateRemarks = '',
} = {}, options = {}) {
  return applyAdminComplaintTransition(complaint, currentUser, {
    allowedFrom: [COMPLAINT_STATUSES.SUBMITTED, COMPLAINT_STATUSES.UNDER_ADMIN_REVIEW],
    action: 'APPROVE',
    nextStatus: COMPLAINT_STATUSES.APPROVED,
    nextReviewStatus: 'Approved',
    publicRemarks: publicRemarks || 'Complaint verified and approved by Super Admin. Ready for Electricity Department assignment.',
    adminPrivateRemarks,
    resolutionStatus: 'Approved for Department Action',
    ...options,
  })
}

export function rejectCitizenComplaint(complaint, currentUser, {
  rejectionReason = '',
  publicRemarks = '',
  adminPrivateRemarks = '',
} = {}, options = {}) {
  const cleanReason = cleanText(rejectionReason, 500)
  if (!cleanReason || cleanReason.length < 5) {
    return Promise.reject(new Error('Provide a clear rejection reason (at least 5 characters).'))
  }
  return applyAdminComplaintTransition(complaint, currentUser, {
    allowedFrom: [COMPLAINT_STATUSES.SUBMITTED, COMPLAINT_STATUSES.UNDER_ADMIN_REVIEW],
    action: 'REJECT',
    nextStatus: COMPLAINT_STATUSES.REJECTED,
    nextReviewStatus: 'Rejected',
    rejectionReason: cleanReason,
    publicRemarks: publicRemarks || `Complaint was not approved: ${cleanReason}`,
    adminPrivateRemarks,
    resolutionStatus: 'Rejected',
    ...options,
  })
}

export function forwardComplaintToDepartment(complaint, department, currentUser, {
  publicRemarks = '',
  adminPrivateRemarks = '',
} = {}, options = {}) {
  if (!department?.id) {
    return Promise.reject(new Error('Select an approved Electricity Department to forward this complaint.'))
  }
  const deptName = String(department.name || department.departmentName || department.id).trim()
  return applyAdminComplaintTransition(complaint, currentUser, {
    allowedFrom: [COMPLAINT_STATUSES.APPROVED],
    action: 'FORWARD',
    nextStatus: COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT,
    nextReviewStatus: 'Approved',
    department,
    publicRemarks: publicRemarks || `Complaint approved and forwarded to ${deptName} for field action.`,
    adminPrivateRemarks,
    resolutionStatus: 'Forwarded to Department',
    ...options,
  })
}

export async function updateDepartmentComplaintProgress(complaint, currentUser, {
  nextStatus,
  departmentRemarks = '',
  publicRemarks = '',
} = {}, { db = database } = {}) {
  if (!db) throw new Error('Firebase Realtime Database is not configured.')
  const actorUid = assertActiveDepartmentUser(currentUser, complaint)
  const complaintId = String(complaint?.id || '').trim()
  if (!complaintId) throw new Error('A valid complaint ID is required.')

  const allowedTargetStatuses = [
    COMPLAINT_STATUSES.IN_PROGRESS,
    COMPLAINT_STATUSES.RESOLVED,
  ]
  if (!allowedTargetStatuses.includes(nextStatus)) {
    throw new Error('Department status updates must be In Progress or Resolved.')
  }

  const cleanRemark = cleanText(departmentRemarks || publicRemarks, 500)
  if (!cleanRemark || cleanRemark.length < 3) {
    throw new Error('Enter progress remarks describing the department action.')
  }

  const lockKey = `${complaintId}:${nextStatus}`
  if (pendingDepartmentOperations.has(lockKey)) {
    throw new Error('A department update for this complaint is already in progress.')
  }
  pendingDepartmentOperations.add(lockKey)

  try {
    const snap = await get(child(ref(db), `citizen_complaints/${complaintId}`))
    if (!snap.exists()) throw new Error('Complaint record was not found.')
    const live = snap.val()

    if (live.reviewStatus !== 'Approved' || live.isForwardedToDepartment !== true) {
      throw new Error('Only Super Admin-approved and forwarded complaints can be updated by the department.')
    }
    if (![COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT, COMPLAINT_STATUSES.IN_PROGRESS].includes(live.status)) {
      throw new Error(`Complaint in status '${live.status}' cannot transition to '${nextStatus}'.`)
    }
    if (
      nextStatus === COMPLAINT_STATUSES.RESOLVED
      && live.fieldWorkOrderId
      && !await isComplaintWorkOrderCompleted(live.fieldWorkOrderId, {
        complaintId,
        organizationId: live.assignedOrganizationId,
        db,
      })
    ) {
      throw new Error('Complete the linked Surveyor work order before resolving this complaint.')
    }

    const nowMs = Date.now()
    const eventKey = makeHistoryEventKey('dept')
    const auditKey = `aud-${nowMs}-dept`
    const deptName = live.assignedDepartmentName || 'Electricity Department'
    const cleanPublicRemark = cleanText(publicRemarks || departmentRemarks, 400)
    const resolutionStatus = nextStatus === COMPLAINT_STATUSES.RESOLVED ? 'Resolved' : 'In Progress'
    const departmentProgress = nextStatus === COMPLAINT_STATUSES.RESOLVED
      ? `Resolved by ${deptName}`
      : `In progress with ${deptName}`

    const historyEntry = {
      id: eventKey,
      status: nextStatus,
      timestamp: nowMs,
      publicRemark: cleanPublicRemark,
      actorRoleLabel: deptName,
    }

    const pathUpdates = {
      [`citizen_complaints/${complaintId}/status`]: nextStatus,
      [`citizen_complaints/${complaintId}/departmentRemarks`]: cleanRemark,
      [`citizen_complaints/${complaintId}/publicRemarks`]: cleanPublicRemark,
      [`citizen_complaints/${complaintId}/departmentProgress`]: departmentProgress,
      [`citizen_complaints/${complaintId}/resolutionStatus`]: resolutionStatus,
      [`citizen_complaints/${complaintId}/departmentUpdatedBy`]: actorUid,
      [`citizen_complaints/${complaintId}/departmentUpdatedAt`]: serverTimestamp(),
      [`citizen_complaints/${complaintId}/updatedAt`]: serverTimestamp(),
      [`citizen_complaints/${complaintId}/statusHistory/${eventKey}`]: historyEntry,
      ...(nextStatus === COMPLAINT_STATUSES.RESOLVED
        ? {
          [`citizen_complaints/${complaintId}/resolvedBy`]: actorUid,
          [`citizen_complaints/${complaintId}/resolvedAt`]: serverTimestamp(),
        }
        : {}),
      ...buildTrackingSyncUpdates(live, {
        status: nextStatus,
        publicRemarks: cleanPublicRemark,
        departmentProgress,
        resolutionStatus,
        updatedAt: serverTimestamp(),
        [`statusHistory/${eventKey}`]: historyEntry,
      }),
      [`citizen_complaint_audit_logs/${complaintId}/${auditKey}`]: {
        id: auditKey,
        complaintId,
        referenceNumber: live.referenceNumber || '',
        adminUid: actorUid,
        actorUid,
        actorRole: 'department',
        action: nextStatus === COMPLAINT_STATUSES.RESOLVED ? 'DEPARTMENT_RESOLVED' : 'DEPARTMENT_IN_PROGRESS',
        previousStatus: live.status,
        newStatus: nextStatus,
        remarks: cleanRemark,
        publicRemarks: cleanPublicRemark,
        timestamp: serverTimestamp(),
        recordedAtMs: nowMs,
      },
    }

    await update(ref(db), pathUpdates)
    return { status: nextStatus, resolutionStatus }
  } catch (error) {
    throw classifyDatabaseError(error, { path: `citizen_complaints/${complaintId}`, resourceLabel: 'department complaint update' })
  } finally {
    pendingDepartmentOperations.delete(lockKey)
  }
}
