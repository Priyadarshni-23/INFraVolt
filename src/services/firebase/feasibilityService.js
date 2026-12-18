import {
  child,
  equalTo,
  onValue,
  orderByChild,
  query,
  ref,
  runTransaction,
  set,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { getInfrastructure } from './infrastructureService.js'
import {
  classifyDatabaseError,
  getAuthoritativeOrgIdFromDepartment,
} from './profileService.js'
import {
  createAuditLog,
  getCollection,
  getRecord,
  snapshotToArray,
} from './dbService.js'
import {
  getApprovedSurveyAssessmentContext,
  requireAuthenticatedUid,
} from './workflowService.js'
import { createNotification } from './notificationService.js'
import { getApprovedDepartment, getVerifiedUserDepartmentId } from './ownershipService.js'
import { getProject } from './projectService.js'
import { isProjectAssetRelationshipValid } from './projectAssetRelationship.js'
import {
  extractSurveyQuantitySources,
  validateEngineerQuantity,
  validateAssessmentAlternatives,
} from '../../utils/engineeringQuantityUtils.js'

/**
 * Permissible feasibility verdicts.
 */
export const VALID_FEASIBILITY_VERDICTS = [
  'Technically Feasible',
  'Feasible with Mitigation',
  'Constraints Identified (Mitigation Required)',
  'Not Feasible',
  'Pending Review',
  'FEASIBLE',
  'MITIGATION_REQUIRED',
  'NOT_FEASIBLE',
]

/**
 * Classifies a feasibility record into standard engineering metrics:
 * - FEASIBLE
 * - MITIGATION_REQUIRED
 * - NOT_FEASIBLE
 *
 * @param {Object} record - Feasibility assessment record.
 * @returns {'FEASIBLE' | 'MITIGATION_REQUIRED' | 'NOT_FEASIBLE' | 'PENDING' | 'UNKNOWN'}
 */
export function classifyFeasibilityVerdict(record) {
  if (!record) return 'PENDING'
  const v = String(record.verdict || record.technicalFeasibility || '').trim().toLowerCase()
  const s = String(record.status || '').trim().toLowerCase()

  if (
    v === 'not_feasible' ||
    v === 'not feasible' ||
    v.includes('not feasible') ||
    v === 'rejected' ||
    s === 'rejected'
  ) {
    return 'NOT_FEASIBLE'
  }
  if (
    v === 'pending review' ||
    s === 'draft' ||
    s === 'submitted' ||
    s === 'pending' ||
    s === 'pending review'
  ) {
    return 'PENDING'
  }
  if (
    v === 'mitigation_required' ||
    v === 'feasible with mitigation' ||
    v.includes('mitigation') ||
    v.includes('constraints') ||
    v.includes('condition')
  ) {
    return 'MITIGATION_REQUIRED'
  }
  if (
    v === 'feasible' ||
    v === 'technically feasible' ||
    v.includes('feasible') ||
    s === 'approved'
  ) {
    return 'FEASIBLE'
  }
  return v || s ? 'UNKNOWN' : 'PENDING'
}

/**
 * Permissible feasibility statuses.
 */
export const VALID_FEASIBILITY_STATUSES = [
  'Draft',
  'Submitted',
  'Approved',
  'Archived',
]

export const TECHNICAL_ASSESSMENT_VERDICTS = [
  'Technically Feasible',
  'Feasible with Conditions',
  'Not Feasible',
]

const pendingTechnicalAssessments = new Set()

export function getTechnicalAssessmentId(surveyId) {
  const source = String(surveyId || '').trim()
  if (!source) throw new Error('Survey ID is required.')
  let hash = 2166136261
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  const safeId = source.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32)
  return `TA-${(hash >>> 0).toString(36)}-${safeId}`
}

export function validateTechnicalAssessmentPayload(data, { submit = false } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Technical assessment details are required.')
  }
  if (!submit) return

  const requiredFields = [
    ['rowAvailability', 'Right of Way availability'],
    ['soilBearingCapacity', 'Soil Bearing Capacity'],
    ['voltageDropAssessment', 'Voltage drop assessment'],
    ['undergroundUtilityConflicts', 'Underground utility conflicts'],
    ['installationFeasibility', 'Installation feasibility'],
    ['technicalLimitations', 'Technical limitations'],
    ['verdict', 'Overall feasibility verdict'],
    ['recommendationReason', 'Reason for the recommendation'],
    ['safetyInstallationConsiderations', 'Safety and installation considerations'],
  ]
  for (const [field, label] of requiredFields) {
    const value = data[field]
    if (Array.isArray(value) ? value.length === 0 : !String(value ?? '').trim()) {
      throw new Error(`${label} is required before submitting the technical assessment.`)
    }
    const structuredAlternatives = Array.isArray(data.alternatives) ? data.alternatives : []
    const suitableAlternatives = structuredAlternatives.filter((alternative) => (
      alternative && ['suitable', 'recommended'].includes(alternative.designation)
    ))
    const legacyAlternatives = Array.isArray(data.technicallySuitableAlternatives)
      ? data.technicallySuitableAlternatives
      : String(data.technicallySuitableAlternatives || '').split(/\r?\n/).filter((value) => value.trim())
    if (!suitableAlternatives.length && !legacyAlternatives.length) {
      throw new Error('Technically suitable alternative solutions are required before submitting the technical assessment.')
    }
    if (!String(data.recommendedAlternativeId || '').trim() && !String(data.recommendedSolution || '').trim()) {
      throw new Error('Recommended infrastructure solution is required before submitting the technical assessment.')
    }
  }
  if (!TECHNICAL_ASSESSMENT_VERDICTS.includes(data.verdict)) {
    throw new Error('Select a valid overall feasibility verdict.')
  }
  const recommendedAlternativeId = String(data.recommendedAlternativeId || '').trim()
  if (recommendedAlternativeId) {
    const recommendedAlternative = (Array.isArray(data.alternatives) ? data.alternatives : [])
      .find((alternative) => String(alternative?.id || '') === recommendedAlternativeId)
    if (!recommendedAlternative) {
      throw new Error('Select a recommended alternative that exists in this assessment.')
    }
    if (!['suitable', 'recommended'].includes(recommendedAlternative.designation)) {
      throw new Error('Only a technically suitable alternative can be recommended.')
    }
  }
  if (!['Available', 'Restricted', 'Unavailable'].includes(data.rowAvailability)) {
    throw new Error('Select a valid Right of Way availability status.')
  }
  if (data.rowAvailable !== '' && data.rowAvailable !== null && data.rowAvailable !== undefined) {
    const width = Number(data.rowAvailable)
    if (!Number.isFinite(width) || width <= 0) {
      throw new Error('Measured available Right of Way must be a positive number.')
    }
  }
}

function snapshotForAssessmentHistory(record) {
  return Object.fromEntries(
    Object.entries(record).filter(([field]) => field !== 'history'),
  )
}

async function saveSurveyTechnicalAssessment(surveyId, data, currentUser, status) {
  const engineerUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)
  validateTechnicalAssessmentPayload(data, { submit: status === 'Submitted' })
  assertDatabase()

  const lockKey = `${engineerUid}:${surveyId}`
  if (pendingTechnicalAssessments.has(lockKey)) {
    throw new Error(`Technical assessment for survey '${surveyId}' is already being saved.`)
  }
  pendingTechnicalAssessments.add(lockKey)

  try {
    const { survey, assignment, actor, projectId } = await getApprovedSurveyAssessmentContext(surveyId, currentUser)
    const asset = await getInfrastructure(survey.assetId)
    if (!asset || asset.departmentId !== actor.departmentId) {
      const error = new Error('The survey asset does not belong to the authenticated Engineer’s department.')
      error.code = 'permission-denied'
      throw error
    }
    await getApprovedDepartment(actor.departmentId)
    if (projectId) {
      const project = await getProject(projectId)
      if (!isProjectAssetRelationshipValid({
        project,
        projectKey: projectId,
        asset,
        assetKey: survey.assetId,
        departmentId: actor.departmentId,
        organizationId: actor.organizationId,
      })) {
        const error = new Error('The linked project and survey asset must share the owning department and have no conflicting asset link.')
        error.code = 'permission-denied'
        throw error
      }
    }
    const surveyQuantitySources = extractSurveyQuantitySources(survey)
    const sourceByPath = new Map(surveyQuantitySources.map((source) => [source.sourcePath, source]))
    const quantityIds = new Set()
    const validatedQuantities = (data.validatedQuantities || []).map((quantity) => {
      const source = sourceByPath.get(String(quantity.sourcePath || ''))
      if (!source || String(quantity.sourceRecordId || '') !== String(survey.id)) {
        throw new Error('Engineer-validated quantities must reference a measurement saved on the linked survey.')
      }
      if (Number(quantity.sourceValue) !== source.sourceValue
        || String(quantity.sourceUnit || '') !== source.sourceUnit) {
        throw new Error('Survey quantity source value or unit changed. Reload the survey and validate it again.')
      }
      const quantityId = String(quantity.id || '').trim()
      if (!quantityId || quantityIds.has(quantityId)) {
        throw new Error('Each Engineer-validated quantity must have a unique ID.')
      }
      quantityIds.add(quantityId)
      const isUnvalidatedDraft = status === 'Draft'
        && (quantity.validatedValue === '' || quantity.validatedValue === null || quantity.validatedValue === undefined)
      if (status === 'Submitted' && (quantity.validatedValue === '' || quantity.validatedValue === null || quantity.validatedValue === undefined)) {
        throw new Error('Enter and validate every quantity before submitting the technical assessment.')
      }
      const validated = isUnvalidatedDraft
        ? { validatedValue: null, unit: String(quantity.unit || '') }
        : validateEngineerQuantity(source, quantity.validatedValue, quantity.unit)
      return {
        id: quantityId,
        label: source.label,
        sourceRecordId: source.sourceRecordId,
        sourcePath: source.sourcePath,
        sourceValue: source.sourceValue,
        sourceUnit: source.sourceUnit,
        validatedValue: validated.validatedValue,
        unit: validated.unit,
        validatedByUid: isUnvalidatedDraft ? null : engineerUid,
        validatedAt: isUnvalidatedDraft ? null : Date.now(),
      }
    })
    const rawAlternatives = Array.isArray(data.alternatives)
      ? data.alternatives
      : (Array.isArray(data.technicallySuitableAlternatives)
        ? data.technicallySuitableAlternatives
        : String(data.technicallySuitableAlternatives || '').split(/\r?\n/).filter((value) => value.trim()))
    const alternatives = status === 'Submitted'
      ? validateAssessmentAlternatives(rawAlternatives, validatedQuantities)
      : rawAlternatives
        .map((alternative, index) => {
          if (typeof alternative === 'string') {
            const name = alternative.trim()
            return name ? { id: `legacy-${index}`, name, designation: 'suitable', requiredMaterials: [], requiredWorkActivities: [], otherCharges: [] } : null
          }
          return alternative && typeof alternative === 'object'
            ? {
              ...alternative,
              id: String(alternative.id || `alternative-${index}`),
              name: String(alternative.name || '').trim(),
              requiredMaterials: Array.isArray(alternative.requiredMaterials) ? alternative.requiredMaterials : [],
              requiredWorkActivities: Array.isArray(alternative.requiredWorkActivities) ? alternative.requiredWorkActivities : [],
              otherCharges: Array.isArray(alternative.otherCharges) ? alternative.otherCharges : [],
            }
            : null
        })
        .filter(Boolean)
    const recommendedAlternative = alternatives.find((alternative) => (
      alternative.id === String(data.recommendedAlternativeId || '')
    ))
    if (data.recommendedAlternativeId && !recommendedAlternative) {
      throw new Error('Select a recommended alternative that exists in this assessment.')
    }
    if (recommendedAlternative && !['suitable', 'recommended'].includes(recommendedAlternative.designation)) {
      throw new Error('Only a technically suitable alternative can be recommended.')
    }

    const ownedRecords = await getCollection('feasibility', {
      orderBy: 'engineerUid',
      equalTo: engineerUid,
    })
    const linkedRecord = ownedRecords
      .filter((record) => String(record.surveyId || '') === String(survey.id))
      .sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0))[0]
    const id = linkedRecord?.id || getTechnicalAssessmentId(survey.id)
    const targetRef = child(ref(database), `feasibility/${id}`)
    const now = Date.now()
    const legacyAlternativeNames = alternatives
      .filter((alternative) => ['suitable', 'recommended'].includes(alternative.designation))
      .map((alternative) => alternative.name)
    const assessmentFields = {
      assessmentType: 'technical_assessment',
      surveyId: survey.id,
      sourceSurveyUpdatedAt: Number(survey.updatedAt || survey.submittedAt || 0),
      assignmentId: assignment.id,
      assetId: survey.assetId,
      projectId: projectId || null,
      departmentId: actor.departmentId,
      organizationId: actor.organizationId,
      engineerUid,
      engineerName: actor.profile.displayName || actor.profile.name || auth?.currentUser?.displayName || 'Engineer',
      rowAvailability: String(data.rowAvailability || '').trim(),
      rowAvailable: data.rowAvailable === '' || data.rowAvailable === null || data.rowAvailable === undefined
        ? null
        : Number(data.rowAvailable),
      soilBearingCapacity: String(data.soilBearingCapacity || '').trim(),
      voltageDropAssessment: String(data.voltageDropAssessment || '').trim(),
      voltageDropEst: String(data.voltageDropAssessment || '').trim(),
      undergroundUtilityConflicts: String(data.undergroundUtilityConflicts || '').trim(),
      installationFeasibility: String(data.installationFeasibility || '').trim(),
      technicalLimitations: String(data.technicalLimitations || '').trim(),
      verdict: String(data.verdict || '').trim(),
      recommendedSolution: recommendedAlternative?.name || String(data.recommendedSolution || '').trim(),
      proposedSolution: recommendedAlternative?.name || String(data.recommendedSolution || '').trim(),
      recommendedAlternativeId: recommendedAlternative?.id || null,
      alternatives,
      validatedQuantities,
      technicallySuitableAlternatives: legacyAlternativeNames,
      recommendationReason: String(data.recommendationReason || '').trim(),
      safetyInstallationConsiderations: String(data.safetyInstallationConsiderations || '').trim(),
      technicalRemarks: String(data.technicalRemarks || '').trim(),
      notes: String(data.technicalRemarks || '').trim(),
      status,
      updatedByUid: engineerUid,
      updatedAt: now,
      ...(status === 'Submitted' ? { submittedAt: now } : {}),
    }

    const result = await runTransaction(targetRef, (currentValue) => {
      const existing = currentValue && typeof currentValue === 'object' ? currentValue : null
      if (existing && (
        existing.surveyId !== survey.id
        || existing.assignmentId !== assignment.id
        || existing.assetId !== survey.assetId
        || existing.departmentId !== actor.departmentId
        || existing.organizationId !== actor.organizationId
        || existing.engineerUid !== engineerUid
      )) {
        return
      }

      const history = { ...(existing?.history || {}) }
      const lastSubmittedAt = existing?.lastSubmittedAt || existing?.submittedAt || null
      if (existing) {
        const revisionNumber = Object.keys(history).length + 1
        history[`revision_${String(revisionNumber).padStart(4, '0')}`] = {
          ...snapshotForAssessmentHistory(existing),
          archivedAt: now,
          archivedByUid: engineerUid,
        }
      }
      return {
        ...(existing || {}),
        ...assessmentFields,
        id,
        createdByUid: existing?.createdByUid || engineerUid,
        createdAt: existing?.createdAt || now,
        submittedAt: status === 'Submitted' ? now : null,
        lastSubmittedAt: status === 'Submitted' ? now : lastSubmittedAt,
        history,
      }
    }, { applyLocally: false })

    if (!result.committed) {
      const error = new Error('The technical assessment could not be saved because its survey link or ownership changed.')
      error.code = 'permission-denied'
      throw error
    }
    const saved = { id, ...result.snapshot.val() }
    createAuditLog({
      action: status === 'Submitted' ? 'TECHNICAL_ASSESSMENT_SUBMITTED' : 'TECHNICAL_ASSESSMENT_DRAFT_SAVED',
      targetId: id,
      targetType: 'feasibility',
      details: `Technical assessment for survey ${survey.id} saved as ${status}.`,
      actorUid: engineerUid,
      actorName: assessmentFields.engineerName,
      actorRole: 'engineer',
      status: 'Completed',
    }).catch((error) => console.warn('[feasibilityService] Technical assessment audit log skipped:', error?.message))
    return saved
  } catch (error) {
    throw classifyDatabaseError(error, { path: 'feasibility', resourceLabel: 'feasibility assessments' })
  } finally {
    pendingTechnicalAssessments.delete(lockKey)
  }
}

export function saveTechnicalAssessmentDraft(surveyId, data, currentUser = null) {
  return saveSurveyTechnicalAssessment(surveyId, data, currentUser, 'Draft')
}

export function submitTechnicalAssessment(surveyId, data, currentUser = null) {
  return saveSurveyTechnicalAssessment(surveyId, data, currentUser, 'Submitted')
}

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
 * Generates a standardized technical feasibility record ID (e.g. TFC-1048).
 * @returns {string}
 */
export function generateFeasibilityId() {
  const rand = Math.floor(100 + Math.random() * 900)
  return `TFC-${Date.now().toString().slice(-4)}${rand}`
}

/**
 * Verifies that the caller has engineer or super_admin privileges.
 * @param {Object} currentUser
 * @returns {void}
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
    const err = new Error('Access denied: Only certified Engineers or Super Admins can perform engineering feasibility assessments.')
    err.code = 'permission-denied'
    throw err
  }
}

/**
 * Validates feasibility assessment input fields.
 * @param {Object} data
 * @throws {Error} If any required field is missing or invalid.
 */
export function validateFeasibilityPayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Assessment payload must be a non-null object.')
  }
  if (!data.assetId || typeof data.assetId !== 'string' || !data.assetId.trim()) {
    throw new Error('Target Infrastructure Asset ID is required.')
  }
  if (!data.proposedSolution || typeof data.proposedSolution !== 'string' || !data.proposedSolution.trim()) {
    throw new Error('Proposed Solution Architecture is required.')
  }
  if (data.verdict && !VALID_FEASIBILITY_VERDICTS.includes(data.verdict) && !data.verdict.includes('Feasible')) {
    throw new Error(`Invalid feasibility verdict '${data.verdict}'. Permissible values: ${VALID_FEASIBILITY_VERDICTS.join(', ')}.`)
  }
  if (data.status && !VALID_FEASIBILITY_STATUSES.includes(data.status)) {
    throw new Error(`Invalid feasibility status '${data.status}'. Permissible values: ${VALID_FEASIBILITY_STATUSES.join(', ')}.`)
  }
  if (data.rowAvailable !== undefined && data.rowAvailable !== null) {
    const row = Number(data.rowAvailable)
    if (isNaN(row) || row <= 0) {
      throw new Error('Available Right of Way must be a positive number.')
    }
  }
}

/**
 * Subscribes to real-time engineering feasibility assessments at `/feasibility`.
 * Supports query-scoped filtering by departmentId, engineerUid, or assetId.
 *
 * @param {(assessments: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @param {Object} [options] - Optional filter options.
 * @param {string} [options.engineerUid] - Filter assessments authored by engineer.
 * @param {string} [options.assetId] - Filter assessments for specific asset.
 * @param {string} [options.departmentId] - Filter assessments for one verified department.
 * @param {boolean} [options.isSuperAdmin] - Super Admin may read the full collection.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeFeasibility(onData, onError, options = {}) {
  if (!database) {
    const error = new Error('Firebase Realtime Database is not configured.')
    if (onError) onError(error)
    else console.warn('[feasibilityService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const feasibilityRef = child(ref(database), 'feasibility')
  const q = options.isSuperAdmin
    ? feasibilityRef
    : options.departmentId
      ? query(feasibilityRef, orderByChild('departmentId'), equalTo(options.departmentId))
      : options.engineerUid
        ? query(feasibilityRef, orderByChild('engineerUid'), equalTo(options.engineerUid))
        : options.assetId
          ? query(feasibilityRef, orderByChild('assetId'), equalTo(options.assetId))
          : null

  if (!q) {
    const error = new Error('A department, engineer, or asset filter is required to load feasibility assessments.')
    error.code = 'permission-denied'
    if (onError) onError(error)
    return () => {}
  }

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      let list = snapshotToArray(snapshot)
      if (options.assetId && !options.engineerUid && !options.departmentId) {
        list = list.filter((item) => item.assetId === options.assetId)
      }
      onData(list)
    },
    (err) => {
      const classified = classifyDatabaseError(err, { path: 'feasibility', resourceLabel: 'feasibility assessments' })
      if (onError) onError(classified)
      else console.error('[feasibilityService] subscribeFeasibility error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Creates and persists a new engineering feasibility assessment at `/feasibility/{id}`.
 * Appends an audit log entry upon successful creation.
 *
 * @param {Object} data - Assessment data payload.
 * @param {Object} currentUser - Current authenticated user context.
 * @returns {Promise<Object>} Created assessment record.
 */
export async function createFeasibilityAssessment(data, currentUser = null) {
  const engineerUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)
  validateFeasibilityPayload(data)

  assertDatabase()

  const asset = await getInfrastructure(data.assetId.trim())
  if (!asset || !asset.departmentId) {
    const error = new Error('The selected asset has no verified department ownership.')
    error.code = 'permission-denied'
    throw error
  }
  const approvedDepartment = await getApprovedDepartment(asset.departmentId)

  const normalizedRole = (currentUser?.role || currentUser?.rawRole || '').toLowerCase().replace(/-/g, '_')
  const departmentId = await getVerifiedUserDepartmentId(currentUser, {
    requiredRole: normalizedRole === 'engineer' ? 'engineer' : null,
    requestedDepartmentId: asset.departmentId,
  })

  if (data.projectId) {
    const projectId = String(data.projectId).trim()
    const project = await getProject(projectId)
    if (!isProjectAssetRelationshipValid({
      project,
      projectKey: projectId,
      asset,
      assetKey: data.assetId.trim(),
      departmentId,
      organizationId: getAuthoritativeOrgIdFromDepartment(approvedDepartment),
    })) {
      const error = new Error('The selected project and asset must share the owning department and have no conflicting asset link.')
      error.code = 'permission-denied'
      throw error
    }
  }

  const engineerName = currentUser?.displayName || currentUser?.name || currentUser?.fullName || auth?.currentUser?.displayName || 'Lead Engineer'
  const now = Date.now()
  const id = data.id || generateFeasibilityId()

  const payload = {
    id,
    assetId: data.assetId.trim(),
    departmentId,
    area: (data.area || 'General Area').trim(),
    proposedSolution: data.proposedSolution.trim(),
    rowAvailable: Number(data.rowAvailable) || 2.8,
    rowRequired: Number(data.rowRequired) || 2.0,
    utilityCongestionIndex: data.utilityCongestionIndex || 'Low to Moderate',
    soilBearingCapacity: typeof data.soilBearingCapacity === 'string' ? data.soilBearingCapacity : `${data.soilBearingCapacity || 185} kN/m²`,
    clearanceStatus: data.clearanceStatus || 'Compliant with CEA 2010',
    voltageDropEst: data.voltageDropEst || '1.8%',
    verdict: data.verdict || 'Technically Feasible',
    status: data.status || 'Approved',
    notes: data.notes || 'Feasibility report signed and stamped.',
    projectId: data.projectId ? String(data.projectId).trim() : null,
    surveyId: data.surveyId ? String(data.surveyId).trim() : null,
    date: data.date || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    engineer: engineerName,
    engineerUid,
    engineerName,
    createdByUid: engineerUid,
    createdAt: now,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `feasibility/${id}`)
    await set(targetRef, payload)

    // Audit log
    createAuditLog({
      action: 'FEASIBILITY_ASSESSMENT_CREATED',
      targetId: id,
      targetType: 'feasibility',
      details: `Technical Feasibility assessment ${id} created for asset ${payload.assetId} (${payload.verdict})`,
      actorUid: engineerUid,
      actorName: engineerName,
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[feasibilityService] Audit log write skipped:', e?.message))

    const reviewerRecipientUid = data.recipientUid || data.reviewerUid
    if (reviewerRecipientUid && reviewerRecipientUid !== engineerUid) {
      createNotification(
        {
          recipientUid: reviewerRecipientUid,
          title: 'Feasibility Assessment Submitted',
          message: `Feasibility assessment ${id} submitted for asset ${payload.assetId} (${payload.verdict}).`,
          type: 'feasibility',
          relatedEntityType: 'feasibility',
          relatedEntityId: id,
        },
        currentUser,
      ).catch((e) => console.warn('[feasibilityService] Notification dispatch skipped:', e?.message))
    }

    return payload
  } catch (error) {
    throw classifyDatabaseError(error, { path: 'feasibility', resourceLabel: 'feasibility assessments' })
  }
}

/**
 * Retrieves a single feasibility assessment by ID.
 * @param {string} id - Assessment ID.
 * @returns {Promise<Object|null>}
 */
export async function getFeasibilityAssessment(id) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Feasibility Assessment ID is required.')
  }
  assertDatabase()
  return getRecord('feasibility', id.trim())
}

/**
 * Retrieves all feasibility assessments once.
 * @param {Object} [options]
 * @returns {Promise<Array<Object>>}
 */
export async function getAllFeasibilityAssessments(options = {}) {
  assertDatabase()
  return getCollection('feasibility', options)
}

/**
 * Updates an existing engineering feasibility assessment.
 * Enforces ownership check: only the author engineer or super_admin can update.
 * Prevents alteration of immutable fields (id, engineerUid, createdAt).
 *
 * @param {string} id - Assessment ID.
 * @param {Object} updates - Fields to update.
 * @param {Object} currentUser - Authenticated user context.
 * @returns {Promise<Object>} Updated assessment record.
 */
export async function updateFeasibilityAssessment(id, updates, currentUser = null) {
  const callerUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)

  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Feasibility Assessment ID is required.')
  }
  if (!updates || typeof updates !== 'object') {
    throw new Error('Updates must be a non-null object.')
  }

  // Immutable identity checks
  if (updates.id && updates.id !== id) {
    const err = new Error('Assessment ID cannot be modified.')
    err.code = 'permission-denied'
    throw err
  }
  if (updates.engineerUid && updates.engineerUid !== callerUid && currentUser?.role !== 'super_admin' && currentUser?.role !== 'super-admin') {
    const err = new Error('Assessing Engineer identity cannot be modified.')
    err.code = 'permission-denied'
    throw err
  }
  if (updates.createdAt) {
    const err = new Error('Record creation timestamp cannot be modified.')
    err.code = 'permission-denied'
    throw err
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'departmentId')) {
    const err = new Error('Assessment department ownership cannot be modified after creation.')
    err.code = 'permission-denied'
    throw err
  }

  assertDatabase()

  // Fetch current record to verify ownership
  const existing = await getRecord('feasibility', id.trim())
  if (!existing) {
    throw new Error(`Feasibility Assessment ${id} not found.`)
  }

  const isSuperAdmin = currentUser?.role === 'super_admin' || currentUser?.role === 'super-admin'
  if (!isSuperAdmin && existing.engineerUid && existing.engineerUid !== callerUid) {
    const err = new Error(`Unauthorized modification: Assessment ${id} belongs to another engineer (${existing.engineerUid}).`)
    err.code = 'permission-denied'
    throw err
  }

  const now = Date.now()
  const payload = {
    ...existing,
    ...updates,
    id: id.trim(),
    engineerUid: existing.engineerUid,
    createdAt: existing.createdAt,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `feasibility/${id.trim()}`)
    await update(targetRef, payload)

    createAuditLog({
      action: 'FEASIBILITY_ASSESSMENT_UPDATED',
      targetId: id.trim(),
      targetType: 'feasibility',
      details: `Technical Feasibility assessment ${id.trim()} updated by ${currentUser?.displayName || 'Engineer'}`,
      actorUid: callerUid,
      actorName: currentUser?.displayName || currentUser?.name || 'Lead Engineer',
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[feasibilityService] Audit log write skipped:', e?.message))

    if (updates.status && updates.status !== existing.status && existing.engineerUid && existing.engineerUid !== callerUid) {
      createNotification(
        {
          recipientUid: existing.engineerUid,
          title: 'Feasibility Assessment Status Updated',
          message: `Feasibility assessment ${id.trim()} for asset ${existing.assetId} status updated to ${updates.status}.`,
          type: 'feasibility',
          relatedEntityType: 'feasibility',
          relatedEntityId: id.trim(),
        },
        currentUser,
      ).catch((e) => console.warn('[feasibilityService] Notification dispatch skipped:', e?.message))
    }

    return payload
  } catch (error) {
    throw classifyDatabaseError(error, { path: 'feasibility', resourceLabel: 'feasibility assessments' })
  }
}

/**
 * Client-side filter helper for feasibility assessments.
 * @param {Array<Object>} list
 * @param {Object} filters
 * @returns {Array<Object>}
 */
export function filterFeasibilityAssessments(list = [], filters = {}) {
  let result = [...list]
  if (filters.query) {
    const q = filters.query.toLowerCase()
    result = result.filter(
      (item) =>
        item.id?.toLowerCase().includes(q) ||
        item.assetId?.toLowerCase().includes(q) ||
        item.area?.toLowerCase().includes(q) ||
        item.proposedSolution?.toLowerCase().includes(q) ||
        item.engineer?.toLowerCase().includes(q),
    )
  }
  if (filters.verdict) {
    result = result.filter((item) => item.verdict === filters.verdict)
  }
  if (filters.assetId) {
    result = result.filter((item) => item.assetId === filters.assetId)
  }
  return result
}
