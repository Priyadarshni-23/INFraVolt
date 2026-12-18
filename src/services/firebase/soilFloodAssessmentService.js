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

/**
 * Permissible seasonal flood risk levels.
 */
export const VALID_FLOOD_RISKS = [
  'Negligible',
  'Low',
  'Moderate',
  'High',
  'Severe Flooding Zone',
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
 * Generates a standardized soil & flood assessment ID (e.g. SF-2041).
 * @returns {string}
 */
export function generateSoilFloodAssessmentId() {
  const rand = Math.floor(100 + Math.random() * 900)
  return `SF-${Date.now().toString().slice(-4)}${rand}`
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
    const err = new Error('Access denied: Only certified Engineers or Super Admins can log soil and flood assessments.')
    err.code = 'permission-denied'
    throw err
  }
}

/**
 * Validates soil and flood assessment input fields.
 * @param {Object} data
 * @throws {Error} If any required field is missing or invalid.
 */
export function validateSoilFloodPayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Assessment payload must be a non-null object.')
  }
  if (!data.assetId || typeof data.assetId !== 'string' || !data.assetId.trim()) {
    throw new Error('Target Infrastructure Asset ID is required.')
  }
  if (!data.location || typeof data.location !== 'string' || !data.location.trim()) {
    throw new Error('Geological assessment location is required.')
  }
  if (!data.soilType || typeof data.soilType !== 'string' || !data.soilType.trim()) {
    throw new Error('Soil Strata Classification is required.')
  }
  if (!data.bearingCapacity || (typeof data.bearingCapacity !== 'string' && typeof data.bearingCapacity !== 'number')) {
    throw new Error('Safe Bearing Capacity rating is required.')
  }
  if (data.floodRiskLevel && !VALID_FLOOD_RISKS.some((r) => data.floodRiskLevel.toLowerCase().includes(r.toLowerCase()))) {
    throw new Error(`Invalid flood risk level '${data.floodRiskLevel}'. Permissible values: ${VALID_FLOOD_RISKS.join(', ')}.`)
  }
}

/**
 * Subscribes to real-time soil and flood assessments at `/soil_flood_assessments`.
 * Supports query-scoped filtering by assessedByUid or assetId.
 *
 * @param {(assessments: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @param {Object} [options] - Filter options.
 * @param {string} [options.departmentId] - Filter assessments for one department.
 * @param {string} [options.organizationId] - Filter assessments for one organization.
 * @param {string} [options.assessedByUid] - Filter by assessing engineer.
 * @param {string} [options.assetId] - Filter by target asset.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeSoilFloodAssessments(onData, onError, options = {}) {
  if (!database) {
    console.warn('[soilFloodAssessmentService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const soilRef = child(ref(database), 'soil_flood_assessments')
  let q = soilRef

  if (options.isSuperAdmin) {
    q = soilRef
  } else if (options.departmentId) {
    q = query(soilRef, orderByChild('departmentId'), equalTo(options.departmentId))
  } else if (options.organizationId) {
    q = query(soilRef, orderByChild('organizationId'), equalTo(options.organizationId))
  } else if (options.assessedByUid) {
    q = query(soilRef, orderByChild('assessedByUid'), equalTo(options.assessedByUid))
  } else if (options.assetId) {
    q = query(soilRef, orderByChild('assetId'), equalTo(options.assetId))
  }

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      let list = snapshotToArray(snapshot)
      if (options.assetId && (options.isSuperAdmin || options.departmentId || options.organizationId || !options.assessedByUid)) {
        list = list.filter((item) => item.assetId === options.assetId)
      }
      onData(list)
    },
    (err) => {
      const classified = classifyDatabaseError(err, {
        path: 'soil_flood_assessments',
        resourceLabel: 'soil and flood assessments',
      })
      if (onError) onError(classified)
      else console.error('[soilFloodAssessmentService] subscribeSoilFloodAssessments error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Creates and persists a new soil & flood assessment at `/soil_flood_assessments/{id}`.
 * Appends an audit log entry upon successful creation.
 *
 * @param {Object} data - Assessment data payload.
 * @param {Object} currentUser - Current authenticated user context.
 * @returns {Promise<Object>} Created assessment record.
 */
export async function createSoilFloodAssessment(data, currentUser = null) {
  const assessedByUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)
  validateSoilFloodPayload(data)

  assertDatabase()

  const assessedByName = currentUser?.displayName || currentUser?.name || currentUser?.fullName || auth?.currentUser?.displayName || 'Lead Engineer'
  const now = Date.now()
  const id = data.id || generateSoilFloodAssessmentId()

  const payload = {
    id,
    assetId: data.assetId.trim(),
    location: data.location.trim(),
    soilType: data.soilType.trim(),
    bearingCapacity: typeof data.bearingCapacity === 'string' ? data.bearingCapacity.trim() : `${data.bearingCapacity} kN/m²`,
    soilResistivity: data.soilResistivity ? data.soilResistivity.trim() : '25 Ω·m (Standard Pit)',
    moistureSensitivity: data.moistureSensitivity || 'Moderate',
    floodRiskLevel: data.floodRiskLevel || 'Low',
    drainageAdequacy: data.drainageAdequacy || 'Good',
    highFloodLevel: data.highFloodLevel ? data.highFloodLevel.trim() : '540.0 m MSL',
    transformerPlinthReq: data.transformerPlinthReq ? data.transformerPlinthReq.trim() : '+450mm above ground level',
    poleFoundationAdvice: data.poleFoundationAdvice ? data.poleFoundationAdvice.trim() : 'Standard concrete encasement (1.8m depth) is structurally adequate.',
    projectId: data.projectId ? String(data.projectId).trim() : null,
    surveyId: data.surveyId ? String(data.surveyId).trim() : null,
    assessedByUid,
    assessedByName,
    createdByUid: assessedByUid,
    createdAt: now,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `soil_flood_assessments/${id}`)
    await set(targetRef, payload)

    createAuditLog({
      action: 'SOIL_FLOOD_ASSESSMENT_CREATED',
      targetId: id,
      targetType: 'soil_flood_assessments',
      details: `Soil & Flood assessment ${id} logged for ${payload.assetId} at ${payload.location} (${payload.soilType}, ${payload.floodRiskLevel})`,
      actorUid: assessedByUid,
      actorName: assessedByName,
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[soilFloodAssessmentService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Retrieves a single soil & flood assessment by ID.
 * @param {string} id - Assessment ID.
 * @returns {Promise<Object|null>}
 */
export async function getSoilFloodAssessment(id) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Soil & Flood Assessment ID is required.')
  }
  assertDatabase()
  return getRecord('soil_flood_assessments', id.trim())
}

/**
 * Retrieves all soil & flood assessments once.
 * @param {Object} [options]
 * @returns {Promise<Array<Object>>}
 */
export async function getAllSoilFloodAssessments(options = {}) {
  assertDatabase()
  return getCollection('soil_flood_assessments', options)
}

/**
 * Updates an existing soil & flood assessment.
 * Enforces ownership check: only the author engineer or super_admin can update.
 * Prevents alteration of immutable fields (id, assessedByUid, createdAt).
 *
 * @param {string} id - Assessment ID.
 * @param {Object} updates - Updated fields.
 * @param {Object} currentUser - Authenticated user context.
 * @returns {Promise<Object>} Updated assessment record.
 */
export async function updateSoilFloodAssessment(id, updates, currentUser = null) {
  const callerUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)

  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Soil & Flood Assessment ID is required.')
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
  if (updates.assessedByUid && updates.assessedByUid !== callerUid && currentUser?.role !== 'super_admin' && currentUser?.role !== 'super-admin') {
    const err = new Error('Assessing Engineer identity cannot be modified.')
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
  const existing = await getRecord('soil_flood_assessments', id.trim())
  if (!existing) {
    throw new Error(`Soil & Flood Assessment ${id} not found.`)
  }

  const isSuperAdmin = currentUser?.role === 'super_admin' || currentUser?.role === 'super-admin'
  if (!isSuperAdmin && existing.assessedByUid && existing.assessedByUid !== callerUid) {
    const err = new Error(`Unauthorized modification: Assessment ${id} belongs to another engineer (${existing.assessedByUid}).`)
    err.code = 'permission-denied'
    throw err
  }

  const now = Date.now()
  const payload = {
    ...existing,
    ...updates,
    id: id.trim(),
    assessedByUid: existing.assessedByUid,
    createdAt: existing.createdAt,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `soil_flood_assessments/${id.trim()}`)
    await update(targetRef, payload)

    createAuditLog({
      action: 'SOIL_FLOOD_ASSESSMENT_UPDATED',
      targetId: id.trim(),
      targetType: 'soil_flood_assessments',
      details: `Soil & Flood assessment ${id.trim()} updated by ${currentUser?.displayName || 'Engineer'}`,
      actorUid: callerUid,
      actorName: currentUser?.displayName || currentUser?.name || 'Lead Engineer',
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[soilFloodAssessmentService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Client-side filter helper for soil & flood assessments.
 * @param {Array<Object>} list
 * @param {Object} filters
 * @returns {Array<Object>}
 */
export function filterSoilFloodAssessments(list = [], filters = {}) {
  let result = [...list]
  if (filters.query) {
    const q = filters.query.toLowerCase()
    result = result.filter(
      (item) =>
        item.id?.toLowerCase().includes(q) ||
        item.assetId?.toLowerCase().includes(q) ||
        item.location?.toLowerCase().includes(q) ||
        item.soilType?.toLowerCase().includes(q) ||
        item.poleFoundationAdvice?.toLowerCase().includes(q),
    )
  }
  if (filters.floodRiskLevel) {
    result = result.filter((item) => item.floodRiskLevel === filters.floodRiskLevel)
  }
  if (filters.assetId) {
    result = result.filter((item) => item.assetId === filters.assetId)
  }
  return result
}
