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
 * Permissible subterranean utility conflict risk classifications.
 */
export const VALID_CONFLICT_RISKS = [
  'No Conflict',
  'Low Conflict',
  'Moderate Conflict',
  'High Conflict',
  'Severe Conflict',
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
 * Generates a standardized underground utility record ID (e.g. UU-4081).
 * @returns {string}
 */
export function generateUtilityAssessmentId() {
  const rand = Math.floor(100 + Math.random() * 900)
  return `UU-${Date.now().toString().slice(-4)}${rand}`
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
    const err = new Error('Access denied: Only certified Engineers or Super Admins can log subterranean utility assessments.')
    err.code = 'permission-denied'
    throw err
  }
}

/**
 * Validates underground utility assessment input fields.
 * @param {Object} data
 * @throws {Error} If any required field is missing or invalid.
 */
export function validateUndergroundUtilityPayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Assessment payload must be a non-null object.')
  }
  if (!data.assetId || typeof data.assetId !== 'string' || !data.assetId.trim()) {
    throw new Error('Target Infrastructure Asset ID is required.')
  }
  if (!data.location || typeof data.location !== 'string' || !data.location.trim()) {
    throw new Error('Utility assessment location is required.')
  }
  if (data.overallConflictRisk && !VALID_CONFLICT_RISKS.includes(data.overallConflictRisk) && !data.overallConflictRisk.includes('Conflict')) {
    throw new Error(`Invalid conflict risk '${data.overallConflictRisk}'. Permissible values: ${VALID_CONFLICT_RISKS.join(', ')}.`)
  }
}

/**
 * Subscribes to real-time underground utility assessments at `/underground_utilities`.
 * Supports query-scoped filtering by assessedByUid or assetId.
 *
 * @param {(records: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @param {Object} [options] - Filter options.
 * @param {string} [options.departmentId] - Filter assessments for one department.
 * @param {string} [options.organizationId] - Filter assessments for one organization.
 * @param {string} [options.assessedByUid] - Filter by assessing engineer.
 * @param {string} [options.assetId] - Filter by target asset.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeUndergroundUtilities(onData, onError, options = {}) {
  if (!database) {
    console.warn('[undergroundUtilitiesService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const utilitiesRef = child(ref(database), 'underground_utilities')
  let q = utilitiesRef

  if (options.isSuperAdmin) {
    q = utilitiesRef
  } else if (options.departmentId) {
    q = query(utilitiesRef, orderByChild('departmentId'), equalTo(options.departmentId))
  } else if (options.organizationId) {
    q = query(utilitiesRef, orderByChild('organizationId'), equalTo(options.organizationId))
  } else if (options.assessedByUid) {
    q = query(utilitiesRef, orderByChild('assessedByUid'), equalTo(options.assessedByUid))
  } else if (options.assetId) {
    q = query(utilitiesRef, orderByChild('assetId'), equalTo(options.assetId))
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
        path: 'underground_utilities',
        resourceLabel: 'underground utility assessments',
      })
      if (onError) onError(classified)
      else console.error('[undergroundUtilitiesService] subscribeUndergroundUtilities error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Creates and persists a new underground utility assessment at `/underground_utilities/{id}`.
 * Appends an audit log entry upon successful creation.
 *
 * @param {Object} data - Assessment data payload.
 * @param {Object} currentUser - Current authenticated user context.
 * @returns {Promise<Object>} Created assessment record.
 */
export async function createUndergroundUtilityRecord(data, currentUser = null) {
  const assessedByUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)
  validateUndergroundUtilityPayload(data)

  assertDatabase()

  const assessedByName = currentUser?.displayName || currentUser?.name || currentUser?.fullName || auth?.currentUser?.displayName || 'Lead Engineer'
  const now = Date.now()
  const id = data.id || generateUtilityAssessmentId()

  const payload = {
    id,
    assetId: data.assetId.trim(),
    location: data.location.trim(),
    overallConflictRisk: data.overallConflictRisk || 'Moderate Conflict',
    trialPitSurveyDone: data.trialPitSurveyDone !== undefined ? Boolean(data.trialPitSurveyDone) : true,
    gprRadarCompleted: data.gprRadarCompleted !== undefined ? Boolean(data.gprRadarCompleted) : true,
    recommendation: data.recommendation ? data.recommendation.trim() : 'Proceed with standard trench safety protocols.',
    utilitiesIdentified: Array.isArray(data.utilitiesIdentified) ? data.utilitiesIdentified : [],
    projectId: data.projectId ? String(data.projectId).trim() : null,
    surveyId: data.surveyId ? String(data.surveyId).trim() : null,
    assessedByUid,
    assessedByName,
    createdByUid: assessedByUid,
    createdAt: now,
    updatedAt: now,
  }

  try {
    const targetRef = child(ref(database), `underground_utilities/${id}`)
    await set(targetRef, payload)

    createAuditLog({
      action: 'UNDERGROUND_UTILITY_ASSESSMENT_CREATED',
      targetId: id,
      targetType: 'underground_utilities',
      details: `Underground Utility assessment ${id} logged for ${payload.assetId} at ${payload.location} (${payload.overallConflictRisk})`,
      actorUid: assessedByUid,
      actorName: assessedByName,
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[undergroundUtilitiesService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Retrieves a single underground utility assessment by ID.
 * @param {string} id - Assessment ID.
 * @returns {Promise<Object|null>}
 */
export async function getUndergroundUtilityRecord(id) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Underground Utility Assessment ID is required.')
  }
  assertDatabase()
  return getRecord('underground_utilities', id.trim())
}

/**
 * Retrieves all underground utility assessments once.
 * @param {Object} [options]
 * @returns {Promise<Array<Object>>}
 */
export async function getAllUndergroundUtilityRecords(options = {}) {
  assertDatabase()
  return getCollection('underground_utilities', options)
}

/**
 * Updates an existing underground utility assessment.
 * Enforces ownership check: only the author engineer or super_admin can update.
 * Prevents alteration of immutable fields (id, assessedByUid, createdAt).
 *
 * @param {string} id - Assessment ID.
 * @param {Object} updates - Updated fields.
 * @param {Object} currentUser - Authenticated user context.
 * @returns {Promise<Object>} Updated assessment record.
 */
export async function updateUndergroundUtilityRecord(id, updates, currentUser = null) {
  const callerUid = requireAuthenticatedUid(currentUser)
  assertEngineerOrAdmin(currentUser)

  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Valid Underground Utility Assessment ID is required.')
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
  const existing = await getRecord('underground_utilities', id.trim())
  if (!existing) {
    throw new Error(`Underground Utility Assessment ${id} not found.`)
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
    const targetRef = child(ref(database), `underground_utilities/${id.trim()}`)
    await update(targetRef, payload)

    createAuditLog({
      action: 'UNDERGROUND_UTILITY_ASSESSMENT_UPDATED',
      targetId: id.trim(),
      targetType: 'underground_utilities',
      details: `Underground Utility assessment ${id.trim()} updated by ${currentUser?.displayName || 'Engineer'}`,
      actorUid: callerUid,
      actorName: currentUser?.displayName || currentUser?.name || 'Lead Engineer',
      actorRole: currentUser?.role || 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[undergroundUtilitiesService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Client-side filter helper for underground utility assessments.
 * @param {Array<Object>} list
 * @param {Object} filters
 * @returns {Array<Object>}
 */
export function filterUndergroundUtilities(list = [], filters = {}) {
  let result = [...list]
  if (filters.query) {
    const q = filters.query.toLowerCase()
    result = result.filter(
      (item) =>
        item.id?.toLowerCase().includes(q) ||
        item.assetId?.toLowerCase().includes(q) ||
        item.location?.toLowerCase().includes(q) ||
        item.recommendation?.toLowerCase().includes(q),
    )
  }
  if (filters.overallConflictRisk) {
    result = result.filter((item) => item.overallConflictRisk === filters.overallConflictRisk)
  }
  if (filters.assetId) {
    result = result.filter((item) => item.assetId === filters.assetId)
  }
  return result
}
