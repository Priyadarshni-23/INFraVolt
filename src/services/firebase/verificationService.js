/**
 * INFraVolt — Organization, Employment & Engineering Qualification Verification System
 * Production service module implementing multi-axis verification for organizations and technical workforce.
 * Separates Identity, Engineering Qualification, and Employment Verification into distinct lifecycles.
 */

import {
  child,
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import { createAuditLog, snapshotToArray } from './dbService.js'
import { createNotification } from './notificationService.js'
import { requireAuthenticatedUid } from './workflowService.js'
import {
  CUSTOMER_CATEGORIES,
  SUBSCRIPTION_STATUS,
  createOrganizationSubscription,
} from './subscriptionService.js'

// ============================================================================
// 1. STATUS MODELS & CONSTANTS
// ============================================================================

/**
 * Organization verification status lifecycle.
 */
export const ORGANIZATION_VERIFICATION_STATUS = Object.freeze({
  PENDING: 'PENDING',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  UNDER_REVIEW: 'UNDER_REVIEW',
  NEEDS_INFORMATION: 'NEEDS_INFORMATION',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  SUSPENDED: 'SUSPENDED',
})

/**
 * Individual verification statuses for Identity, Engineering Qualification, and Employment.
 */
export const VERIFICATION_STATUS = Object.freeze({
  NOT_SUBMITTED: 'NOT_SUBMITTED',
  PENDING: 'PENDING',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  UNDER_REVIEW: 'UNDER_REVIEW',
  VERIFIED: 'VERIFIED',
  REJECTED: 'REJECTED',
  NEEDS_INFORMATION: 'NEEDS_INFORMATION',
})

/**
 * Normalizes a verification status string to a standard canonical uppercase value.
 * Maps variations (e.g. 'Pending', 'pending', 'pending_verification') to canonical keys.
 *
 * @param {string|null|undefined} status
 * @returns {string} Normalized status
 */
export function normalizeVerificationStatus(status) {
  if (!status) return VERIFICATION_STATUS.NOT_SUBMITTED
  const s = String(status).trim().toUpperCase()
  if (s === 'PENDING' || s === 'PENDING_VERIFICATION' || s === 'SUBMITTED') {
    return VERIFICATION_STATUS.PENDING
  }
  if (s === 'UNDER_REVIEW') {
    return VERIFICATION_STATUS.UNDER_REVIEW
  }
  if (s === 'VERIFIED' || s === 'APPROVED' || s === 'ACTIVE') {
    return VERIFICATION_STATUS.VERIFIED
  }
  if (s === 'REJECTED') {
    return VERIFICATION_STATUS.REJECTED
  }
  if (s === 'NEEDS_INFORMATION' || s === 'NEEDS_INFO' || s === 'INFO_REQUESTED') {
    return VERIFICATION_STATUS.NEEDS_INFORMATION
  }
  if (s === 'NOT_SUBMITTED' || s === 'UNSUBMITTED') {
    return VERIFICATION_STATUS.NOT_SUBMITTED
  }
  if (s === 'SUSPENDED') {
    return 'SUSPENDED'
  }
  return s
}

/**
 * Checks if a status represents a pending verification state.
 * Recognizes PENDING, PENDING_VERIFICATION, and UNDER_REVIEW.
 *
 * @param {string|null|undefined} status
 * @returns {boolean}
 */
export function isPendingStatus(status) {
  if (!status) return false
  const s = String(status).trim().toUpperCase()
  return (
    s === VERIFICATION_STATUS.PENDING ||
    s === VERIFICATION_STATUS.PENDING_VERIFICATION ||
    s === VERIFICATION_STATUS.UNDER_REVIEW ||
    s === 'PENDING' ||
    s === 'PENDING_VERIFICATION' ||
    s === 'UNDER_REVIEW' ||
    s === 'SUBMITTED'
  )
}

/**
 * Checks if a status represents an approved / verified state.
 *
 * @param {string|null|undefined} status
 * @returns {boolean}
 */
export function isVerifiedStatus(status) {
  if (!status) return false
  const s = String(status).trim().toUpperCase()
  return (
    s === VERIFICATION_STATUS.VERIFIED ||
    s === 'VERIFIED' ||
    s === 'APPROVED' ||
    s === 'ACTIVE'
  )
}

/**
 * Resolves the authoritative organization for an engineer against the organization registry.
 * Uses authoritative IDs (organizationId, departmentId) instead of guessing display names.
 *
 * @param {Object|null} engineer
 * @param {Array<Object>} [departments=[]]
 * @returns {{ orgId: string|null, organization: Object|null, isApproved: boolean, error: string|null }}
 */
export function resolveEngineerOrganization(engineer, departments = []) {
  if (!engineer || typeof engineer !== 'object') {
    return { orgId: null, organization: null, isApproved: false, error: 'No engineer record provided.' }
  }
  const v = engineer.verification || {}
  const orgId = String(v.organizationId || engineer.organizationId || engineer.departmentId || '').trim()

  if (!orgId) {
    return {
      orgId: null,
      organization: null,
      isApproved: false,
      error: 'No organization ID associated with this engineer profile.',
    }
  }

  const organization = (Array.isArray(departments) ? departments : []).find(
    (d) => d && (d.id === orgId || d.departmentId === orgId || (d.code && d.code === orgId))
  )

  if (!organization) {
    return {
      orgId,
      organization: null,
      isApproved: false,
      error: `Associated organization ID '${orgId}' was not found in the approved organization registry.`,
    }
  }

  const isApproved = isOrganizationApproved(organization)
  return {
    orgId,
    organization,
    isApproved,
    error: null,
  }
}

/**
 * Permissible customer organization categories.
 */
export const ORGANIZATION_CATEGORIES = Object.freeze({
  ELECTRICITY_DEPARTMENT: 'electricity_department',
  PRIVATE_ORGANIZATION: 'private_organization',
  GOVERNMENT: 'GOVERNMENT',
  PRIVATE_UTILITY: 'PRIVATE_UTILITY',
})

/**
 * Supported engineering branches.
 */
export const ENGINEERING_BRANCHES = Object.freeze([
  'Electrical Engineering',
  'Electrical & Electronics Engineering (EEE)',
  'Power Engineering',
  'Power Systems Engineering',
  'Power Electronics & Drives',
  'Control & Instrumentation Engineering',
  'Civil Engineering (Power Infrastructure)',
  'Civil Engineering (Substation & Transmission Infrastructure)',
  'Mechanical Engineering (Power Utilities)',
  'Energy Engineering',
  'Other Engineering Discipline',
])

/**
 * Supported engineering qualifications.
 */
export const QUALIFICATION_TYPES = Object.freeze([
  'B.E. (Bachelor of Engineering)',
  'B.Tech (Bachelor of Technology)',
  'M.E. (Master of Engineering)',
  'M.Tech (Master of Technology)',
  'Diploma in Engineering (Polytechnic)',
  'Diploma in Electrical Engineering',
  'Postgraduate Diploma in Power Distribution',
  'Ph.D. in Power / Energy Engineering',
  'Other Approved Technical Qualification',
])

export const SUPPORTED_QUALIFICATIONS = QUALIFICATION_TYPES

/**
 * Supported identity document types for Field Surveyor verification.
 */
export const IDENTITY_DOCUMENT_TYPES = Object.freeze([
  'National ID / Aadhaar Card',
  'Voter ID Card',
  'Passport',
  'Driving Licence',
  'Government Issued Photo ID',
])

/**
 * Permissible document file formats and MIME types.
 */
export const ALLOWED_DOCUMENT_MIME_TYPES = Object.freeze({
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
})

/**
 * Max verification document file size (15 MB).
 */
export const MAX_VERIFICATION_FILE_SIZE_BYTES = 15 * 1024 * 1024

// ============================================================================
// 2. DOCUMENT VALIDATION & FILE INTEGRITY
// ============================================================================

/**
 * Validates verification document file metadata and content constraints.
 * Checks file presence, extension, MIME type, and size limits.
 *
 * @param {File|Object} file
 * @param {Object} [options]
 * @param {number} [options.maxSizeBytes]
 * @returns {{isValid: boolean, sanitizedFilename: string, extension: string, mimeType: string, fileSize: number}}
 */
export function validateVerificationFile(file, options = {}) {
  if (!file) {
    throw new Error('A file object is required for verification upload.')
  }

  const filename = typeof file.name === 'string' ? file.name.trim() : ''
  if (!filename) {
    throw new Error('Verification document must have a valid filename.')
  }

  // Prevent directory traversal or malicious filename characters
  const sanitized = filename
    .replace(/[/\\]/g, '_')
    .replace(/\0/g, '')
    .replace(/\.\./g, '_')
    .replace(/[<>:"|?*]/g, '_')

  const lastDot = sanitized.lastIndexOf('.')
  if (lastDot === -1 || lastDot === sanitized.length - 1) {
    throw new Error('Verification document must have a valid file extension (.pdf, .jpg, .jpeg, .png, .webp).')
  }

  const extension = sanitized.slice(lastDot).toLowerCase()
  const mimeType = (file.type || '').toLowerCase().trim()
  const fileSize = Number(file.size ?? file.length ?? 0)
  const maxBytes = options.maxSizeBytes || MAX_VERIFICATION_FILE_SIZE_BYTES

  if (fileSize <= 0) {
    throw new Error('Verification file cannot be empty (0 bytes).')
  }

  if (fileSize > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024))
    throw new Error(`File size (${(fileSize / (1024 * 1024)).toFixed(1)} MB) exceeds maximum allowed limit of ${limitMb} MB.`)
  }

  // Find matching allowed MIME types
  let isAllowed = false
  for (const [allowedMime, allowedExts] of Object.entries(ALLOWED_DOCUMENT_MIME_TYPES)) {
    if (allowedExts.includes(extension)) {
      if (!mimeType || mimeType === allowedMime || (allowedMime === 'image/jpeg' && mimeType === 'image/pjpeg')) {
        isAllowed = true
        break
      }
    }
  }

  if (!isAllowed) {
    throw new Error(`Unsupported document file format '${extension}' (${mimeType || 'unknown'}). Permitted formats: PDF, JPG, JPEG, PNG, WEBP.`)
  }

  return {
    isValid: true,
    error: null,
    sanitizedFilename: sanitized,
    extension,
    mimeType: mimeType || (extension === '.pdf' ? 'application/pdf' : 'image/jpeg'),
    fileSize,
  }
}

/**
 * Validates file magic bytes to prevent MIME spoofing (e.g. executable disguised as PDF).
 *
 * @param {Uint8Array|ArrayBuffer} buffer - Initial file bytes (at least 8 bytes).
 * @param {string} expectedMimeType
 * @returns {boolean}
 */
export function validateMagicBytes(buffer, expectedMimeType = '') {
  if (!buffer) return false
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  if (bytes.length < 4) return false

  let mime = expectedMimeType.toLowerCase().trim()
  if (mime.endsWith('.pdf')) mime = 'application/pdf'
  else if (mime.endsWith('.jpg') || mime.endsWith('.jpeg')) mime = 'image/jpeg'
  else if (mime.endsWith('.png')) mime = 'image/png'
  else if (mime.endsWith('.webp')) mime = 'image/webp'

  // PDF magic bytes: %PDF- (0x25, 0x50, 0x44, 0x46)
  if (mime === 'application/pdf') {
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
  }

  // JPEG magic bytes: 0xFF, 0xD8, 0xFF
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF
  }

  // PNG magic bytes: 0x89, 0x50, 0x4E, 0x47
  if (mime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
  }

  // WEBP magic bytes: RIFF....WEBP
  if (mime === 'image/webp') {
    if (bytes.length < 12) return false
    const isRiff = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    const isWebp = bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    return isRiff && isWebp
  }

  return true
}

// ============================================================================
// 3. ACCESS GATE & ELIGIBILITY EVALUATION
// ============================================================================

/**
 * Evaluates whether an organization is approved and active.
 *
 * @param {Object|null} organization
 * @returns {boolean}
 */
export function isOrganizationApproved(organization) {
  if (!organization || typeof organization !== 'object') return false
  const vStatus = String(organization.verificationStatus || '').trim().toUpperCase()
  const status = String(organization.status || '').trim().toLowerCase()

  if (vStatus === ORGANIZATION_VERIFICATION_STATUS.SUSPENDED || status === 'suspended' || status === 'inactive') {
    return false
  }

  return vStatus === ORGANIZATION_VERIFICATION_STATUS.APPROVED || status === 'active'
}

/**
 * Evaluates whether an Engineer satisfies all required verification criteria.
 * Strict Gate: An Engineer receives access ONLY when:
 * 1. Identity is verified.
 * 2. Engineering Qualification is verified.
 * 3. Employment / Organization association is verified.
 * 4. Selected organization is approved and active.
 * 5. Account is active (not suspended).
 *
 * @param {Object|null} userProfile - Engineer user profile from RTDB.
 * @param {Object|null} [organization] - Associated organization record from RTDB.
 * @returns {{ isEligible: boolean, missingRequirements: Array<string> }}
 */
export function evaluateEngineerVerificationGate(userProfile, organization = null) {
  const missing = []

  if (!userProfile) {
    return {
      isEligible: false,
      isAllowed: false,
      missingRequirements: ['User profile not found.'],
      reason: 'User profile not found.',
    }
  }

  if (userProfile.accountStatus === 'suspended' || userProfile.status === 'Suspended') {
    return {
      isEligible: false,
      isAllowed: false,
      missingRequirements: ['Account has been suspended by administration.'],
      reason: 'Account has been suspended by administration.',
    }
  }

  const verification = userProfile.verification || {}

  // 1. Identity check
  if (verification.identityStatus !== VERIFICATION_STATUS.VERIFIED) {
    missing.push('Identity verification is pending approval.')
  }

  // 2. Engineering qualification check
  if (verification.qualificationStatus !== VERIFICATION_STATUS.VERIFIED) {
    missing.push('Engineering qualification certificate is pending verification.')
  }

  // 3. Employment check
  if (verification.employmentStatus !== VERIFICATION_STATUS.VERIFIED) {
    missing.push('Organization employment verification is pending.')
  }

  // 4. Organization verification check
  if (organization) {
    if (!isOrganizationApproved(organization)) {
      missing.push(`Associated organization '${organization.name || organization.departmentName || 'Selected Organization'}' is not yet verified and approved.`)
    }
  } else if (!userProfile.organizationId && !userProfile.departmentId && !userProfile.department) {
    missing.push('Must be associated with an approved Electricity Department or Private Electricity Organization.')
  }

  return {
    isEligible: missing.length === 0,
    isAllowed: missing.length === 0,
    missingRequirements: missing,
    reason: missing.length > 0 ? missing.join(' ') : null,
  }
}

/**
 * Evaluates whether a Field Surveyor satisfies their required verification criteria.
 * Important: Field Surveyors require identity & employment verification under an approved org,
 * but do NOT require an engineering degree.
 *
 * @param {Object|null} userProfile
 * @param {Object|null} [organization]
 * @returns {{ isEligible: boolean, isAllowed: boolean, missingRequirements: Array<string>, reason: string|null }}
 */
export function evaluateSurveyorVerificationGate(userProfile, organization = null) {
  const missing = []

  if (!userProfile) {
    return {
      isEligible: false,
      isAllowed: false,
      missingRequirements: ['User profile not found.'],
      reason: 'User profile not found.',
    }
  }

  if (userProfile.accountStatus === 'suspended' || userProfile.status === 'Suspended') {
    return {
      isEligible: false,
      isAllowed: false,
      missingRequirements: ['Account has been suspended by administration.'],
      reason: 'Account has been suspended by administration.',
    }
  }

  const verification = userProfile.verification || {}

  if (verification.identityStatus !== VERIFICATION_STATUS.VERIFIED) {
    missing.push('Identity verification is pending.')
  }

  if (verification.employmentStatus !== VERIFICATION_STATUS.VERIFIED) {
    missing.push('Surveyor employment authorization under organization is pending.')
  }

  if (organization && !isOrganizationApproved(organization)) {
    missing.push(`Associated organization is not yet verified.`)
  }

  return {
    isEligible: missing.length === 0,
    isAllowed: missing.length === 0,
    missingRequirements: missing,
    reason: missing.length > 0 ? missing.join(' ') : null,
  }
}

// ============================================================================
// 4. DATABASE OPERATIONS & VERIFICATION WORKFLOWS
// ============================================================================

/**
 * Asserts database readiness.
 */
function assertDatabase() {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
}

/**
 * Fetches the list of verified, approved organizations available for Engineer association.
 *
 * @returns {Promise<Array<Object>>}
 */
export async function getApprovedOrganizations() {
  assertDatabase()
  try {
    const deptsRef = child(ref(database), 'departments')
    let snapshot
    try {
      const q = query(deptsRef, orderByChild('status'), equalTo('Active'))
      snapshot = await get(q)
    } catch {
      snapshot = await get(deptsRef)
    }
    if (!snapshot.exists()) return []

    const departments = snapshotToArray(snapshot)
    return departments.filter((d) => isOrganizationApproved(d))
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Submits an Electricity Department or Private Organization verification application.
 *
 * @param {Object} orgData
 * @param {string} orgData.organizationName
 * @param {string} orgData.category - 'electricity_department' | 'private_organization'
 * @param {string} [orgData.registrationNumber] - CIN / Dept Reg Number
 * @param {string} orgData.officialEmail
 * @param {string} orgData.contactPhone
 * @param {string} orgData.officeAddress
 * @param {string} orgData.state
 * @param {string} orgData.district
 * @param {string} orgData.representativeName
 * @param {string} orgData.representativeDesignation
 * @param {string} [orgData.employeeId]
 * @param {Array<Object>} [documents=[]] - Supporting document descriptors
 * @param {Object|null} [currentUser] - Authenticated applicant context
 * @returns {Promise<Object>} Created/updated organization verification record
 */
export async function submitOrganizationVerification(orgData, documents = [], currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)

  if (!orgData?.organizationName || typeof orgData.organizationName !== 'string' || !orgData.organizationName.trim()) {
    throw new Error('Official organization name is required.')
  }

  let category = (orgData.category || '').trim().toLowerCase()
  if (category === 'government') category = ORGANIZATION_CATEGORIES.ELECTRICITY_DEPARTMENT
  if (category === 'private_utility') category = ORGANIZATION_CATEGORIES.PRIVATE_ORGANIZATION
  if (category !== ORGANIZATION_CATEGORIES.ELECTRICITY_DEPARTMENT && category !== ORGANIZATION_CATEGORIES.PRIVATE_ORGANIZATION) {
    throw new Error(`Invalid category '${orgData.category}'. Must be either 'electricity_department' or 'private_organization'.`)
  }

  if (!orgData.officialEmail || !orgData.officialEmail.includes('@')) {
    throw new Error('A valid official contact email address is required.')
  }
  if (!orgData.officeAddress || !orgData.state || !orgData.district) {
    throw new Error('Complete office address, state, and district are required.')
  }
  const representativeName = (orgData.authorizedRepresentativeName || orgData.representativeName || '').trim()
  const representativeDesignation = (orgData.authorizedRepresentativeDesignation || orgData.representativeDesignation || '').trim()
  if (!representativeName || !representativeDesignation) {
    throw new Error('Authorized representative name and designation are required.')
  }

  assertDatabase()

  const deptId = (orgData.id || `ORG-${Date.now().toString().slice(-6)}`).trim()
  const now = Date.now()

  const payload = {
    id: deptId,
    departmentId: deptId,
    name: orgData.organizationName.trim(),
    departmentName: orgData.organizationName.trim(),
    category,
    registrationNumber: (orgData.registrationNumber || '').trim(),
    region: orgData.state.trim(),
    state: orgData.state.trim(),
    district: orgData.district.trim(),
    officeAddress: orgData.officeAddress.trim(),
    contactEmail: orgData.officialEmail.trim().toLowerCase(),
    contactPhone: (orgData.contactPhone || '').trim(),
    admin: representativeName,
    adminName: representativeName,
    adminDesignation: representativeDesignation,
    adminEmployeeId: (orgData.employeeId || '').trim(),
    authorizedRepresentativeName: representativeName,
    authorizedRepresentativeDesignation: representativeDesignation,
    representativeName,
    representativeDesignation,
    representative: {
      name: representativeName,
      designation: representativeDesignation,
      employeeId: (orgData.employeeId || '').trim(),
    },
    adminUid: actorUid,
    status: 'Pending',
    verificationStatus: ORGANIZATION_VERIFICATION_STATUS.PENDING_VERIFICATION,
    documents: Array.isArray(documents) ? documents : [],
    submittedAt: now,
    updatedAt: now,
  }

  // Save to /departments/$deptId
  const deptRef = child(ref(database), `departments/${deptId}`)
  await update(deptRef, payload)

  // Associate organizationId in user profile
  const userRef = child(ref(database), `users/${actorUid}`)
  await update(userRef, {
    department: orgData.organizationName.trim(),
    organizationName: orgData.organizationName.trim(),
    organizationCategory: category,
    designation: representativeDesignation,
    authorizedRepresentativeName: representativeName,
    authorizedRepresentativeDesignation: representativeDesignation,
    representativeName,
    representativeDesignation,
    accountStatus: 'pending',
    intendedRole: 'department',
    updatedAt: now,
  })

  // Note: Subscription lifecycle separation: Applicants do NOT create or activate subscriptions.
  // Pending subscriptions are initialized during Super Admin verification review/approval.

  // Record audit log
  await createAuditLog({
    action: 'ORGANIZATION_VERIFICATION_SUBMITTED',
    actorUid,
    targetId: deptId,
    targetType: 'departments',
    details: `Organization verification submitted for '${payload.name}' by representative '${payload.admin}' (${actorUid})`,
  })

  return payload
}

/**
 * Submits an Engineer qualification & employment verification dossier.
 *
 * @param {Object} engData
 * @param {string} engData.fullName
 * @param {string} engData.email
 * @param {string} engData.phoneNumber
 * @param {string} engData.organizationId - Target approved organization ID
 * @param {string} engData.organizationName
 * @param {string} engData.branch - Engineering branch
 * @param {string} engData.qualification - Degree / Diploma
 * @param {string} engData.collegeName - University / Institute
 * @param {number|string} engData.graduationYear
 * @param {string} engData.designation
 * @param {string} [engData.employeeId]
 * @param {number|string} [engData.experienceYears]
 * @param {string} [engData.licenceNumber]
 * @param {Array<Object>} [documents=[]]
 * @param {Object|null} [currentUser]
 * @returns {Promise<Object>} Updated verification profile
 */
export async function submitEngineerVerification(engData, documents = [], currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  assertDatabase()

  if (!engData.fullName || typeof engData.fullName !== 'string' || !engData.fullName.trim()) {
    throw new Error('Full legal name is required.')
  }
  if (!engData.branch || typeof engData.branch !== 'string' || !engData.branch.trim()) {
    throw new Error('Engineering branch is required.')
  }
  if (!engData.qualification || typeof engData.qualification !== 'string' || !engData.qualification.trim()) {
    throw new Error('Engineering qualification is required.')
  }
  if (!engData.collegeName || typeof engData.collegeName !== 'string' || !engData.collegeName.trim()) {
    throw new Error('College or University name is required.')
  }
  if (!engData.graduationYear) {
    throw new Error('Graduation year is required.')
  }

  // Enforce selecting an existing approved organization
  if (!engData.organizationId || typeof engData.organizationId !== 'string' || !engData.organizationId.trim()) {
    throw new Error('An approved Electricity Department or Private Electricity Organization must be selected.')
  }

  const targetOrgSnap = await get(child(ref(database), `departments/${engData.organizationId.trim()}`))
  if (!targetOrgSnap.exists()) {
    throw new Error(`The selected organization ID '${engData.organizationId}' was not found in the approved organization registry.`)
  }

  const targetOrg = targetOrgSnap.val()
  if (!isOrganizationApproved(targetOrg)) {
    throw new Error(`The selected organization '${targetOrg.name || 'Organization'}' is currently in status '${targetOrg.verificationStatus || targetOrg.status}'. Engineers may only associate with verified, approved organizations.`)
  }

  const now = Date.now()

  const verificationDossier = {
    identityStatus: VERIFICATION_STATUS.PENDING,
    qualificationStatus: VERIFICATION_STATUS.PENDING,
    employmentStatus: VERIFICATION_STATUS.PENDING,
    branch: engData.branch.trim(),
    qualification: engData.qualification.trim(),
    collegeName: engData.collegeName.trim(),
    graduationYear: Number(engData.graduationYear) || engData.graduationYear,
    experienceYears: Number(engData.experienceYears) || 0,
    licenceNumber: (engData.licenceNumber || '').trim(),
    designation: (engData.designation || 'Electrical Engineer').trim(),
    employeeId: (engData.employeeId || '').trim(),
    organizationId: engData.organizationId.trim(),
    organizationName: (targetOrg.name || engData.organizationName || '').trim(),
    documents: Array.isArray(documents) ? documents : [],
    submittedAt: now,
    updatedAt: now,
  }

  const userRef = child(ref(database), `users/${actorUid}`)
  await update(userRef, {
    fullName: engData.fullName.trim(),
    name: engData.fullName.trim(),
    phoneNumber: (engData.phoneNumber || '').trim(),
    role: 'applicant',
    accountStatus: 'pending',
    organizationName: (targetOrg.name || engData.organizationName || '').trim(),
    department: (targetOrg.name || engData.organizationName || '').trim(),
    designation: (engData.designation || 'Electrical Engineer').trim(),
    employeeId: (engData.employeeId || '').trim(),
    verification: verificationDossier,
    updatedAt: now,
  })

  await createAuditLog({
    action: 'ENGINEER_VERIFICATION_SUBMITTED',
    actorUid,
    targetId: actorUid,
    targetType: 'users',
    details: `Engineering qualification and employment dossier submitted by ${engData.fullName} for org '${targetOrg.name}'`,
  })

  return verificationDossier
}

/**
 * Submits a Field Surveyor employment & identity verification dossier.
 *
 * @param {Object} surveyorData
 * @param {string} surveyorData.fullName - Applicant legal full name
 * @param {string} surveyorData.organizationId - Target approved organization ID
 * @param {string} [surveyorData.organizationName] - Target approved organization name
 * @param {string} [surveyorData.designation] - Official designation (default: 'Field Surveyor')
 * @param {string} [surveyorData.employeeId] - Employee ID / Badge Number
 * @param {string} [surveyorData.identityDocType] - Type of identity proof
 * @param {string} [surveyorData.phoneNumber]
 * @param {Array<Object>} [documents=[]] - Supporting document descriptors
 * @param {Object|null} [currentUser] - Authenticated caller context
 * @returns {Promise<Object>} Created verification dossier
 */
export async function submitSurveyorVerification(surveyorData, documents = [], currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)

  if (!surveyorData || typeof surveyorData !== 'object') {
    throw new Error('Surveyor verification data is required.')
  }

  if (!surveyorData.fullName || typeof surveyorData.fullName !== 'string' || !surveyorData.fullName.trim()) {
    throw new Error('Full legal name is required.')
  }

  // Enforce selecting an existing approved organization
  if (!surveyorData.organizationId || typeof surveyorData.organizationId !== 'string' || !surveyorData.organizationId.trim()) {
    throw new Error('An approved Electricity Department or Private Electricity Organization must be selected.')
  }

  assertDatabase()

  const targetOrgSnap = await get(child(ref(database), `departments/${surveyorData.organizationId.trim()}`))
  if (!targetOrgSnap.exists()) {
    throw new Error(`The selected organization ID '${surveyorData.organizationId}' was not found in the approved organization registry.`)
  }

  const targetOrg = targetOrgSnap.val()
  if (!isOrganizationApproved(targetOrg)) {
    throw new Error(`The selected organization '${targetOrg.name || 'Organization'}' is currently in status '${targetOrg.verificationStatus || targetOrg.status}'. Surveyors may only associate with verified, approved organizations.`)
  }

  const now = Date.now()
  const designation = (surveyorData.designation || 'Field Surveyor').trim()
  const employeeId = (surveyorData.employeeId || '').trim()
  const identityDocType = (surveyorData.identityDocType || 'National ID / Aadhaar Card').trim()

  const verificationDossier = {
    verificationType: 'field_surveyor',
    roleTrack: 'field-surveyor',
    identityStatus: VERIFICATION_STATUS.PENDING,
    employmentStatus: VERIFICATION_STATUS.PENDING,
    qualificationStatus: VERIFICATION_STATUS.NOT_SUBMITTED, // Degree exempt for Field Surveyors
    identityDocType,
    designation,
    employeeId,
    organizationId: surveyorData.organizationId.trim(),
    organizationName: (targetOrg.name || surveyorData.organizationName || '').trim(),
    documents: Array.isArray(documents) ? documents : [],
    submittedAt: now,
    updatedAt: now,
  }

  const userRef = child(ref(database), `users/${actorUid}`)
  await update(userRef, {
    fullName: surveyorData.fullName.trim(),
    name: surveyorData.fullName.trim(),
    phoneNumber: (surveyorData.phoneNumber || '').trim(),
    role: 'applicant',
    intendedRole: 'field_surveyor',
    accountStatus: 'pending',
    organizationName: (targetOrg.name || surveyorData.organizationName || '').trim(),
    department: (targetOrg.name || surveyorData.organizationName || '').trim(),
    designation,
    employeeId,
    verification: verificationDossier,
    updatedAt: now,
  })

  await createAuditLog({
    action: 'SURVEYOR_VERIFICATION_SUBMITTED',
    actorUid,
    targetId: actorUid,
    targetType: 'users',
    details: `Field Surveyor verification dossier submitted by ${surveyorData.fullName} for org '${targetOrg.name}'`,
  })

  return verificationDossier
}

/**
 * Super Admin review of an Organization Verification request.
 *
 * @param {string} departmentId
 * @param {Object} reviewParams
 * @param {string} reviewParams.action - 'APPROVE' | 'REJECT' | 'REQUEST_INFORMATION' | 'UNDER_REVIEW' | 'SUSPEND'
 * @param {string} [reviewParams.reason] - Mandatory when action is REJECT or SUSPEND
 * @param {string} [reviewParams.internalNotes] - Private notes for platform administration
 * @param {Object} [reviewParams.checklist] - Verification checklist results
 * @param {Object|null} [reviewer] - Authenticated Super Admin context
 * @returns {Promise<Object>} Updated organization verification outcome
 */
export async function reviewOrganizationVerification(departmentId, reviewParams, reviewer = null) {
  const effectiveReviewer = reviewer || reviewParams?.currentUser || (reviewParams?.adminUid ? { uid: reviewParams.adminUid, email: reviewParams.adminEmail, role: 'super_admin' } : null) || auth?.currentUser
  const reviewerUid = requireAuthenticatedUid(effectiveReviewer)
  const reviewerRole = (effectiveReviewer?.role || effectiveReviewer?.rawRole || 'super_admin').toLowerCase().replace('-', '_')

  if (reviewerRole !== 'super_admin') {
    const error = new Error('Unauthorized: Only Super Admin can review organization verifications.')
    error.code = 'permission-denied'
    throw error
  }

  let action = (reviewParams.action || reviewParams.status || '').trim().toUpperCase()
  if (action === 'APPROVED') action = 'APPROVE'
  if (action === 'REJECTED') action = 'REJECT'
  if (action === 'SUSPENDED') action = 'SUSPEND'
  if (action === 'NEEDS_INFORMATION') action = 'REQUEST_INFORMATION'

  const allowedActions = ['APPROVE', 'REJECT', 'REQUEST_INFORMATION', 'UNDER_REVIEW', 'SUSPEND']
  if (!allowedActions.includes(action)) {
    throw new Error(`Unknown review action '${action}'. Permissible actions: ${allowedActions.join(', ')}.`)
  }

  const reason = (reviewParams.reason || reviewParams.rejectionReason || reviewParams.suspensionReason || '').trim()
  const internalNotes = (reviewParams.internalNotes || reviewParams.adminNotes || '').trim()
  if (action === 'REJECT' && !reason) {
    throw new Error('A mandatory reason is required when rejecting an organization application.')
  }
  if (action === 'SUSPEND' && !reason) {
    throw new Error('A mandatory reason is required when suspending an organization.')
  }
  if (action === 'REQUEST_INFORMATION' && !reason && !internalNotes) {
    throw new Error('Please specify what additional information or documents are required.')
  }

  assertDatabase()

  const deptRef = child(ref(database), `departments/${departmentId}`)
  const deptSnap = await get(deptRef)
  if (!deptSnap.exists()) {
    throw new Error(`Organization '${departmentId}' not found.`)
  }

  const currentOrg = deptSnap.val()
  const checklist = reviewParams.checklist || currentOrg.checklist || {}
  const now = Date.now()

  let nextVerificationStatus
  let nextOrgStatus

  switch (action) {
    case 'APPROVE':
      nextVerificationStatus = ORGANIZATION_VERIFICATION_STATUS.APPROVED
      nextOrgStatus = 'Active'
      break
    case 'REJECT':
      nextVerificationStatus = ORGANIZATION_VERIFICATION_STATUS.REJECTED
      nextOrgStatus = 'Rejected'
      break
    case 'REQUEST_INFORMATION':
      nextVerificationStatus = ORGANIZATION_VERIFICATION_STATUS.NEEDS_INFORMATION
      nextOrgStatus = 'Pending'
      break
    case 'UNDER_REVIEW':
      nextVerificationStatus = ORGANIZATION_VERIFICATION_STATUS.UNDER_REVIEW
      nextOrgStatus = 'Pending'
      break
    case 'SUSPEND':
      nextVerificationStatus = ORGANIZATION_VERIFICATION_STATUS.SUSPENDED
      nextOrgStatus = 'Suspended'
      break
    default:
      throw new Error(`Unknown review action '${action}'. Permissible actions: APPROVE, REJECT, REQUEST_INFORMATION, UNDER_REVIEW, SUSPEND.`)
  }

  const reviewRecord = {
    reviewerUid,
    reviewerName: effectiveReviewer?.displayName || effectiveReviewer?.name || 'Super Admin',
    action,
    previousStatus: currentOrg.verificationStatus || currentOrg.status || 'Pending',
    newStatus: nextVerificationStatus,
    reason: reason || null,
    internalNotes: internalNotes || null,
    checklist,
    timestamp: now,
  }

  const existingHistory = Array.isArray(currentOrg.verificationHistory) ? currentOrg.verificationHistory : []

  const updates = {
    verificationStatus: nextVerificationStatus,
    status: nextOrgStatus,
    reviewedAt: now,
    reviewedBy: reviewerUid,
    rejectionReason: action === 'REJECT' ? reason : null,
    suspensionReason: action === 'SUSPEND' ? reason : null,
    suspendedAt: action === 'SUSPEND' ? now : null,
    suspendedBy: action === 'SUSPEND' ? reviewerUid : null,
    requestNotes: action === 'REQUEST_INFORMATION' ? (reason || internalNotes) : null,
    internalNotes: internalNotes || currentOrg.internalNotes || null,
    checklist,
    verificationHistory: [...existingHistory, reviewRecord],
    updatedAt: now,
  }

  // Clear suspension flags if reactivated / approved
  if (action === 'APPROVE') {
    updates.suspendedAt = null
    updates.suspendedBy = null
    updates.suspensionReason = null
  }

  await update(deptRef, updates)

  // If approved, also activate representative user profile and assign 'department' role
  if (action === 'APPROVE' && currentOrg.adminUid) {
    const adminUserRef = child(ref(database), `users/${currentOrg.adminUid}`)
    await update(adminUserRef, {
      role: 'department',
      accountStatus: 'active',
      organizationId: departmentId,
      departmentId,
      approvedAt: now,
      approvedBy: reviewerUid,
      suspensionReason: null,
      suspendedAt: null,
      suspendedBy: null,
      updatedAt: now,
    })

    createNotification({
      recipientUid: currentOrg.adminUid,
      title: 'Organization Verified & Approved',
      message: `Your organization '${currentOrg.name}' has been verified. Department portal access is now active.`,
      type: 'system',
      relatedEntityType: 'departments',
      relatedEntityId: departmentId,
    }, effectiveReviewer).catch(() => {})
  } else if (action === 'SUSPEND' && currentOrg.adminUid) {
    const adminUserRef = child(ref(database), `users/${currentOrg.adminUid}`)
    await update(adminUserRef, {
      accountStatus: 'suspended',
      suspensionReason: reason,
      suspendedAt: now,
      suspendedBy: reviewerUid,
      updatedAt: now,
    })
    createNotification({
      recipientUid: currentOrg.adminUid,
      title: 'Organization Suspended',
      message: `Your organization '${currentOrg.name}' has been suspended. Reason: ${reason}`,
      type: 'alert',
      relatedEntityType: 'departments',
      relatedEntityId: departmentId,
    }, effectiveReviewer).catch(() => {})
  } else if ((action === 'REJECT' || action === 'REQUEST_INFORMATION') && currentOrg.adminUid) {
    createNotification({
      recipientUid: currentOrg.adminUid,
      title: action === 'REQUEST_INFORMATION' ? 'Verification: Additional Information Required' : 'Organization Application Rejected',
      message: reason || internalNotes || `Status updated to ${nextVerificationStatus}`,
      type: 'system',
      relatedEntityType: 'departments',
      relatedEntityId: departmentId,
    }, effectiveReviewer).catch(() => {})
  }

  // Synchronize organization subscription
  // Approval establishes verified organization standing and creates/retains a PENDING subscription.
  // Approval NEVER automatically activates a subscription or marks payment as completed.
  // Subscription activation strictly requires explicit Super Admin review via activateSubscription().
  if (action === 'APPROVE') {
    try {
      const subRef = child(ref(database), `subscriptions/${departmentId}`)
      const subSnap = await get(subRef)
      if (!subSnap.exists()) {
        const cat = currentOrg.category === 'private_organization' || currentOrg.category === 'PRIVATE_UTILITY'
          ? CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION
          : CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT
        await createOrganizationSubscription({
          organizationId: departmentId,
          organizationName: currentOrg.name || currentOrg.departmentName || 'Organization',
          category: cat,
          adminUid: currentOrg.adminUid || null,
          notes: 'Auto-initialized upon Super Admin organization verification approval. Pending explicit activation.',
        }, effectiveReviewer)
      }
      // If a subscription already exists (e.g. PENDING or SUSPENDED), retain it without auto-activating.
    } catch (subErr) {
      console.warn('[reviewOrganizationVerification] Subscription sync error:', subErr?.message)
    }
  } else if (action === 'SUSPEND') {
    try {
      const subRef = child(ref(database), `subscriptions/${departmentId}`)
      const subSnap = await get(subRef)
      if (subSnap.exists()) {
        await update(subRef, {
          status: SUBSCRIPTION_STATUS.SUSPENDED,
          suspensionReason: reason,
          suspendedAt: now,
          suspendedBy: reviewerUid,
          updatedAt: now,
        })
      }
    } catch (subErr) {
      console.warn('[reviewOrganizationVerification] Subscription suspension sync error:', subErr?.message)
    }
  }

  // Audit trail
  const isReinstated = action === 'APPROVE' && (currentOrg.status === 'Suspended' || currentOrg.verificationStatus === 'SUSPENDED')
  await createAuditLog({
    action: isReinstated ? 'ORGANIZATION_REINSTATED' : `ORGANIZATION_${action}`,
    actorUid: reviewerUid,
    targetId: departmentId,
    targetType: 'departments',
    details: `Organization verification status changed from '${reviewRecord.previousStatus}' to '${nextVerificationStatus}' by reviewer ${reviewerUid}. Reason: ${reason || 'N/A'}`,
  })

  return { departmentId, verificationStatus: nextVerificationStatus, status: nextOrgStatus }
}

export async function reviewEngineerVerification(engineerUid, reviewParams, reviewer = null) {
  const effectiveReviewer = reviewer || reviewParams?.currentUser || (reviewParams?.adminUid ? { uid: reviewParams.adminUid, email: reviewParams.adminEmail, role: 'super_admin' } : null) || auth?.currentUser
  const reviewerUid = requireAuthenticatedUid(effectiveReviewer)
  const reviewerRole = (effectiveReviewer?.role || effectiveReviewer?.rawRole || 'super_admin').toLowerCase().replace('-', '_')

  if (reviewerRole !== 'super_admin') {
    const error = new Error('Unauthorized: Only Super Admin can perform full engineering qualification reviews.')
    error.code = 'permission-denied'
    throw error
  }

  let action = (reviewParams?.action || '').trim().toUpperCase()
  const rejectionReason = (reviewParams?.rejectionReason || reviewParams?.reason || reviewParams?.suspensionReason || '').trim()
  const isSuspending = action === 'SUSPEND' || reviewParams?.accountStatus === 'suspended'
  if (isSuspending && !rejectionReason) {
    throw new Error('A mandatory reason is required when suspending an account.')
  }

  if (action === 'REJECT' && !rejectionReason) {
    throw new Error('A mandatory reason is required when rejecting verification.')
  }

  if ((reviewParams?.identityStatus === VERIFICATION_STATUS.REJECTED || reviewParams?.qualificationStatus === VERIFICATION_STATUS.REJECTED || reviewParams?.employmentStatus === VERIFICATION_STATUS.REJECTED) && !rejectionReason) {
    throw new Error('A mandatory reason is required when rejecting any verification dimension.')
  }

  assertDatabase()

  const userRef = child(ref(database), `users/${engineerUid}`)
  const userSnap = await get(userRef)
  if (!userSnap.exists()) {
    throw new Error(`Engineer profile '${engineerUid}' not found.`)
  }

  const profile = userSnap.val()
  const existingVerification = profile.verification || {}
  const now = Date.now()

  let identityStatus = reviewParams.identityStatus || existingVerification.identityStatus || VERIFICATION_STATUS.PENDING
  let qualificationStatus = reviewParams.qualificationStatus || existingVerification.qualificationStatus || VERIFICATION_STATUS.PENDING
  let employmentStatus = reviewParams.employmentStatus || existingVerification.employmentStatus || VERIFICATION_STATUS.PENDING
  const internalNotes = (reviewParams.internalNotes || reviewParams.adminNotes || '').trim()
  const checklist = reviewParams.checklist || existingVerification.checklist || {}

  // Determine role track (Field Surveyor has degree exemption)
  const isSurveyor =
    profile.role === 'field_surveyor' ||
    profile.role === 'surveyor' ||
    profile.intendedRole === 'surveyor' ||
    profile.intendedRole === 'field_surveyor' ||
    existingVerification.verificationType === 'field_surveyor' ||
    existingVerification.roleTrack === 'field-surveyor' ||
    reviewParams.roleTrack === 'field-surveyor'

  if (action === 'APPROVE') {
    if (isSurveyor) {
      if (!reviewParams.identityStatus) identityStatus = VERIFICATION_STATUS.VERIFIED
      if (!reviewParams.employmentStatus) employmentStatus = VERIFICATION_STATUS.VERIFIED
    }
  } else if (action === 'REJECT') {
    if (!reviewParams.identityStatus && !reviewParams.employmentStatus && !reviewParams.qualificationStatus) {
      identityStatus = VERIFICATION_STATUS.REJECTED
      employmentStatus = VERIFICATION_STATUS.REJECTED
      if (!isSurveyor) qualificationStatus = VERIFICATION_STATUS.REJECTED
    }
  }

  // Check if any dimension is rejected without a reason
  const anyRejected = action === 'REJECT' || identityStatus === VERIFICATION_STATUS.REJECTED || (!isSurveyor && qualificationStatus === VERIFICATION_STATUS.REJECTED) || employmentStatus === VERIFICATION_STATUS.REJECTED
  if (anyRejected && !rejectionReason) {
    throw new Error('A mandatory reason is required when rejecting any verification dimension.')
  }

  // Check organization approval
  let orgApproved = false
  const targetOrgId = profile.organizationId || profile.departmentId || existingVerification.organizationId
  if (targetOrgId) {
    const orgSnap = await get(child(ref(database), `departments/${targetOrgId}`))
    if (orgSnap.exists()) {
      orgApproved = isOrganizationApproved(orgSnap.val())
    }
  }

  // Determine overall account access: All required dimensions must be strictly verified
  const allVerified = isSurveyor
    ? isVerifiedStatus(identityStatus) && isVerifiedStatus(employmentStatus)
    : isVerifiedStatus(identityStatus) && isVerifiedStatus(qualificationStatus) && isVerifiedStatus(employmentStatus)

  let nextAccountStatus = profile.accountStatus || 'pending'
  let nextRole = profile.role || (isSurveyor ? 'field_surveyor' : 'engineer')
  if (nextRole === 'applicant') {
    nextRole = isSurveyor ? 'field_surveyor' : 'engineer'
  }

  if (isSuspending) {
    nextAccountStatus = 'suspended'
  } else if (allVerified && orgApproved) {
    nextAccountStatus = 'active'
  } else if (anyRejected) {
    nextAccountStatus = 'rejected'
  }

  const reviewRecord = {
    reviewerUid,
    reviewerName: effectiveReviewer?.displayName || effectiveReviewer?.name || 'Super Admin',
    identityStatus,
    qualificationStatus,
    employmentStatus,
    action: isSuspending ? 'SUSPEND' : anyRejected ? 'REJECT' : allVerified ? 'APPROVE' : 'UPDATE',
    rejectionReason: rejectionReason || null,
    internalNotes: internalNotes || null,
    checklist,
    timestamp: now,
  }

  const existingHistory = Array.isArray(existingVerification.history) ? existingVerification.history : []

  const updatedVerification = {
    ...existingVerification,
    identityStatus,
    qualificationStatus,
    employmentStatus,
    rejectionReason: rejectionReason || null,
    internalNotes: internalNotes || existingVerification.internalNotes || null,
    checklist,
    history: [...existingHistory, reviewRecord],
    reviewedAt: now,
    reviewedBy: reviewerUid,
    updatedAt: now,
  }

  const updates = {
    verification: updatedVerification,
    accountStatus: nextAccountStatus,
    status: nextAccountStatus === 'active' ? 'Active' : nextAccountStatus === 'rejected' ? 'Rejected' : nextAccountStatus === 'suspended' ? 'Suspended' : (profile.status || 'Pending'),
    role: nextRole,
    updatedAt: now,
    ...(allVerified && orgApproved && !isSuspending
      ? {
          approvedAt: now,
          approvedBy: reviewerUid,
          organizationId: targetOrgId,
          departmentId: targetOrgId,
        }
      : {}),
    ...(anyRejected ? { rejectedAt: now, rejectedBy: reviewerUid, decisionNotes: rejectionReason } : {}),
    ...(isSuspending ? { suspendedAt: now, suspendedBy: reviewerUid, suspensionReason: rejectionReason, decisionNotes: rejectionReason } : {}),
  }

  // Clear suspension flags if reactivated
  if (nextAccountStatus === 'active') {
    updates.suspendedAt = null
    updates.suspendedBy = null
    updates.suspensionReason = null
  }

  await update(userRef, updates)

  // Dispatch notification
  if (allVerified && orgApproved && !isSuspending) {
    createNotification({
      recipientUid: engineerUid,
      title: `${isSurveyor ? 'Field Surveyor' : 'Engineering'} Qualifications & Employment Verified`,
      message: 'All verification checks have been approved. Your portal workspace is now unlocked.',
      type: 'system',
      relatedEntityType: 'users',
      relatedEntityId: engineerUid,
    }, effectiveReviewer).catch(() => {})
  } else if (isSuspending) {
    createNotification({
      recipientUid: engineerUid,
      title: 'Account Suspended',
      message: rejectionReason || 'Your account has been suspended by platform administration.',
      type: 'alert',
      relatedEntityType: 'users',
      relatedEntityId: engineerUid,
    }, effectiveReviewer).catch(() => {})
  } else if (anyRejected) {
    createNotification({
      recipientUid: engineerUid,
      title: 'Verification Request Rejected',
      message: rejectionReason || 'Your verification request could not be approved.',
      type: 'system',
      relatedEntityType: 'users',
      relatedEntityId: engineerUid,
    }, effectiveReviewer).catch(() => {})
  }

  // Audit trail
  await createAuditLog({
    action: isSuspending ? 'USER_SUSPENDED' : 'ENGINEER_VERIFICATION_REVIEWED',
    actorUid: reviewerUid,
    targetId: engineerUid,
    targetType: 'users',
    details: `${isSurveyor ? 'Field Surveyor' : 'Engineer'} ${profile.fullName || engineerUid} reviewed. Identity: ${identityStatus}, Qualification: ${qualificationStatus}, Employment: ${employmentStatus}. Account: ${nextAccountStatus}${rejectionReason ? ` Reason: ${rejectionReason}` : ''}`,
  })

  return {
    uid: engineerUid,
    verification: updatedVerification,
    accountStatus: nextAccountStatus,
    role: nextRole,
  }
}

/**
 * Super Admin review of a Field Surveyor Verification request.
 * Dedicated helper wrapping reviewEngineerVerification with surveyor role track enforcement.
 *
 * @param {string} surveyorUid - UID of target surveyor
 * @param {Object} reviewParams - Review parameters (action, identityStatus, employmentStatus, rejectionReason, internalNotes, checklist)
 * @param {Object|null} [reviewer] - Super Admin reviewer context
 * @returns {Promise<Object>} Review result
 */
export async function reviewSurveyorVerification(surveyorUid, reviewParams, reviewer = null) {
  return reviewEngineerVerification(
    surveyorUid,
    {
      ...reviewParams,
      roleTrack: 'field-surveyor',
    },
    reviewer,
  )
}

/**
 * Subscribes to verification audit logs in real time.
 *
 * @param {(logs: Array<Object>) => void} onLogs
 * @param {(err: Error) => void} [onError]
 * @returns {() => void}
 */
export function subscribeVerificationAuditLogs(onLogs, onError) {
  if (!database) return () => {}
  const auditRef = child(ref(database), 'audit_logs')
  const unsubscribe = onValue(
    auditRef,
    (snapshot) => {
      const all = snapshotToArray(snapshot)
      const verificationLogs = all
        .filter((l) => l.action && l.action.includes('VERIFICATION'))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      onLogs(verificationLogs)
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
    },
  )
  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}
