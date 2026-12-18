import {
  child,
  equalTo,
  get,
  onValue,
  orderByChild,
  push,
  query,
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
import { assertOperationalSubscriptionAccess } from './subscriptionService.js'
import { getInfrastructure } from './infrastructureService.js'
import { getProject } from './projectService.js'
import { loadWorkflowActor } from './surveyRequestService.js'
import { isProjectAssetRelationshipValid } from './projectAssetRelationship.js'

/**
 * In-flight operation locks to prevent duplicate workflow operations from rapid repeated clicks or concurrent requests.
 */
const pendingAssignmentCreations = new Set()
const pendingSurveySubmissions = new Set()
const pendingSurveyReviews = new Set()

export function isAssignmentCreationPending(assetId, surveyorUid) {
  const key = `${(assetId || '').trim()}:${(surveyorUid || '').trim()}`
  return pendingAssignmentCreations.has(key)
}

export function isSurveySubmissionPending(surveyorUid, assignmentOrAssetId) {
  const key = `${(surveyorUid || '').trim()}:${(assignmentOrAssetId || '').trim()}`
  return pendingSurveySubmissions.has(key)
}

export function isSurveyReviewPending(reviewerUid, surveyId) {
  const key = `${(reviewerUid || '').trim()}:${(surveyId || '').trim()}`
  return pendingSurveyReviews.has(key)
}

export function resetPendingWorkflowOperations() {
  pendingAssignmentCreations.clear()
  pendingSurveySubmissions.clear()
  pendingSurveyReviews.clear()
}

export function classifyWorkflowDatabaseError(error, options) {
  const code = String(error?.code || '')
  const isDatabaseFailure = error?.name === 'FirebaseError'
    || ['PERMISSION_DENIED', 'DISCONNECTED', 'NETWORK_ERROR', 'CLIENT_OFFLINE'].includes(code)
    || code.startsWith('database/')
  return isDatabaseFailure ? classifyDatabaseError(error, options) : error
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

export function unwrapSurveyPersistenceError(error) {
  let current = classifyDatabaseError(error)
  while (
    current?.code?.startsWith('database/')
    && /user profile|profile could not be reached/i.test(current.message || '')
    && current.cause instanceof Error
  ) {
    current = current.cause
  }
  return current
}

/**
 * Validates that an active authenticated caller identity is present.
 * Prevents execution with missing identity or spoofed defaults.
 * @param {Object|null} user - Current user object.
 * @returns {string} The verified UID.
 * @throws {Error} If caller is unauthenticated.
 */
export function requireAuthenticatedUid(user = null) {
  const uid = user?.uid || auth?.currentUser?.uid
  if (!uid || typeof uid !== 'string' || !uid.trim()) {
    const error = new Error('Authentication required: Operation rejected because no authenticated user is signed in.')
    error.code = 'auth/unauthenticated'
    throw error
  }
  return uid.trim()
}

export async function getApprovedSurveyAssessmentContext(surveyId, currentUser = null) {
  const cleanSurveyId = String(surveyId || '').trim()
  if (!cleanSurveyId) throw new Error('Survey ID is required.')

  const actor = await loadWorkflowActor(currentUser, ['engineer'])
  const surveySnapshot = await get(child(ref(database), `surveys/${cleanSurveyId}`))
  if (!surveySnapshot.exists()) throw new Error(`Survey '${cleanSurveyId}' was not found.`)
  const survey = { id: surveySnapshot.key, ...surveySnapshot.val() }
  const assignmentId = String(survey.assignmentId || '').trim()
  if (!assignmentId) throw new Error('The survey is not linked to an assignment.')

  const assignmentSnapshot = await get(child(ref(database), `assignments/${assignmentId}`))
  if (!assignmentSnapshot.exists()) throw new Error('The survey assignment was not found.')
  const assignment = { id: assignmentSnapshot.key, ...assignmentSnapshot.val() }
  const assignedEngineerUid = String(assignment.assignedEngineerUid || assignment.assignedByUid || '').trim()
  if (assignedEngineerUid !== actor.uid) {
    throw new Error('Only the Engineer who dispatched this survey may complete its technical assessment.')
  }
  if (
    String(survey.status || '').trim().toLowerCase() !== 'approved'
    || !['completed', 'approved'].includes(String(assignment.status || '').trim().toLowerCase())
  ) {
    throw new Error('Technical assessments can only be saved for an Engineer-approved survey.')
  }
  if (
    survey.assetId !== assignment.assetId
    || survey.surveyorUid !== assignment.surveyorUid
    || survey.departmentId !== actor.departmentId
    || assignment.departmentId !== actor.departmentId
    || (survey.organizationId && survey.organizationId !== actor.organizationId)
    || (assignment.organizationId && assignment.organizationId !== actor.organizationId)
  ) {
    const error = new Error('The approved survey and assignment do not match the authenticated Engineer’s department and organization.')
    error.code = 'permission-denied'
    throw error
  }

  const projectId = String(survey.projectId || assignment.projectId || '').trim()
  if (survey.projectId && assignment.projectId && survey.projectId !== assignment.projectId) {
    throw new Error('The approved survey and assignment reference different projects.')
  }
  const asset = await getInfrastructure(survey.assetId)
  if (!asset || asset.departmentId !== actor.departmentId) {
    const error = new Error('The survey asset does not belong to the authenticated Engineer’s department.')
    error.code = 'permission-denied'
    throw error
  }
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

  return { survey, assignment, actor, projectId }
}

/**
 * Generates a unique, standardized ID with a prefix and timestamp suffix.
 * @param {string} prefix - e.g., 'ASG', 'SVY', 'APH'
 * @returns {string}
 */
export function generateEntityId(prefix) {
  const rand = Math.floor(100 + Math.random() * 900)
  return `${prefix}-${Date.now().toString().slice(-4)}${rand}`
}

/**
 * Step 2: Creates and dispatches a survey assignment.
 * Saves record under `/assignments/{assignmentId}` and logs an audit entry.
 *
 * @param {Object} data - Assignment details.
 * @param {string} data.assetId - Target infrastructure asset ID.
 * @param {string} data.area - Geographic area / feeder route.
 * @param {string} data.surveyorUid - Firebase Auth UID of assigned surveyor.
 * @param {string} data.surveyorName - Display name of assigned surveyor.
 * @param {string} [data.name] - Optional assignment title.
 * @param {string} [data.type] - e.g., 'Risk assessment', 'Routine inspection'.
 * @param {string} [data.priority] - 'Low' | 'Medium' | 'High' | 'Critical'.
 * @param {string} [data.deadline] - Target completion time.
 * @param {string} [data.instructions] - Specific inspection directives.
 * @param {Object} [currentUser] - Authenticated user context.
 * @returns {Promise<Object>} Created assignment record.
 */
export async function createSurveyAssignment(data, currentUser = null) {
  const assignedByUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Survey assignment dispatch')
  }
  const assignedByName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Lead Engineer'

  if (!data.assetId || !data.assetId.trim()) {
    throw new Error('Target Asset ID is required.')
  }
  if (!data.area || !data.area.trim()) {
    throw new Error('Target Area / Feeder is required.')
  }
  if (!data.surveyorUid || typeof data.surveyorUid !== 'string' || !data.surveyorUid.trim()) {
    throw new Error('A valid assigned surveyor UID is required.')
  }

  const opKey = `${data.assetId.trim()}:${data.surveyorUid.trim()}`
  if (pendingAssignmentCreations.has(opKey)) {
    throw new Error(`Assignment dispatch for asset '${data.assetId.trim()}' to this surveyor is already in progress. Duplicate operation prevented.`)
  }
  pendingAssignmentCreations.add(opKey)

  const now = Date.now()
  const assignmentId = data.id || generateEntityId('ASG')
  let databaseTarget = {
    path: `infrastructure/${data.assetId.trim()}`,
    resourceLabel: 'infrastructure asset',
  }

  const callerRole = (currentUser?.role || currentUser?.rawRole || '').toLowerCase().replace(/-/g, '_')
  if (callerRole && callerRole !== 'engineer' && callerRole !== 'department' && callerRole !== 'super_admin') {
    pendingAssignmentCreations.delete(opKey)
    throw new Error('Only an active Department Admin, Engineer, or Super Admin can dispatch survey assignments.')
  }

  if (!database) {
    pendingAssignmentCreations.delete(opKey)
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    // 1. Verify target infrastructure asset existence and department ownership
    const assetSnap = await get(child(ref(database), `infrastructure/${data.assetId.trim()}`))
    if (!assetSnap.exists()) {
      throw new Error(`Target infrastructure asset '${data.assetId.trim()}' was not found in registry.`)
    }
    const asset = assetSnap.val()
    const assetDeptId = asset.departmentId || asset.organizationId
    if (!assetDeptId) {
      throw new Error(`Target infrastructure asset '${data.assetId.trim()}' has no verified department ownership.`)
    }

    if (callerRole !== 'super_admin') {
      const callerDeptId = (
        currentUser?.departmentId ||
        currentUser?.organizationId ||
        currentUser?.claims?.departmentId ||
        currentUser?.claims?.organizationId ||
        currentUser?.verification?.organizationId ||
        ''
      ).trim()
      if (callerDeptId && callerDeptId !== assetDeptId) {
        throw new Error(`Cannot assign asset belonging to another department ('${assetDeptId}').`)
      }
    }

    // 2. Verify assigned surveyor account role and status
    let verifiedSurveyorName = data.surveyorName || 'Assigned Surveyor'
    databaseTarget = {
      path: `users/${data.surveyorUid.trim()}`,
      resourceLabel: 'Field Surveyor profile',
    }
    const surveyorSnap = await get(child(ref(database), databaseTarget.path))
    if (!surveyorSnap.exists()) {
      throw new Error(`Surveyor profile for UID '${data.surveyorUid.trim()}' not found in Realtime Database. Assignments require a verified surveyor account.`)
    }
    const surveyorProfile = surveyorSnap.val()
    const srvRole = (surveyorProfile.role || surveyorProfile.rawRole || '').toLowerCase().replace(/-/g, '_')
    if (srvRole !== 'field_surveyor' && srvRole !== 'surveyor') {
      throw new Error(`User '${surveyorProfile.name || data.surveyorUid.trim()}' is not a certified Field Surveyor (role: ${surveyorProfile.role || 'unknown'}).`)
    }
    const srvStatus = (surveyorProfile.accountStatus || surveyorProfile.status || '').toLowerCase()
    if (srvStatus && srvStatus !== 'active') {
      throw new Error(`Assigned surveyor account is ${srvStatus}. Assignments can only be dispatched to active personnel.`)
    }

    // Surveyor eligibility: confirm approved identity and employment verification
    // Missing or pending verification values must not be treated as approved.
    const isStatusApproved = (val) => {
      if (!val) return false
      const s = String(val).trim().toUpperCase()
      return s === 'VERIFIED' || s === 'APPROVED' || s === 'ACTIVE'
    }
    const srvIdentity = surveyorProfile.verification?.identityStatus || surveyorProfile.identityStatus
    const srvEmployment = surveyorProfile.verification?.employmentStatus || surveyorProfile.employmentStatus
    if (!isStatusApproved(srvIdentity) && surveyorProfile.identityVerified !== true) {
      throw new Error(`Assigned surveyor has not completed approved identity verification (status: ${srvIdentity || 'missing'}).`)
    }
    if (!isStatusApproved(srvEmployment) && surveyorProfile.employmentVerified !== true) {
      throw new Error(`Assigned surveyor employment authorization is not approved (status: ${srvEmployment || 'missing'}).`)
    }

    // Resolve authoritative asset organization ID:
    let authoritativeAssetOrgId = (asset.organizationId || '').trim()
    if (!authoritativeAssetOrgId && assetDeptId) {
      try {
        databaseTarget = {
          path: `departments/${assetDeptId}`,
          resourceLabel: 'asset department',
        }
        const deptSnap = await get(child(ref(database), databaseTarget.path))
        if (deptSnap.exists()) {
          const deptVal = deptSnap.val()
          if (deptVal?.organizationId) {
            authoritativeAssetOrgId = deptVal.organizationId.trim()
          }
        }
      } catch (err) {
        console.warn('[workflowService] Asset department organization lookup warning:', err?.message)
      }
    }

    const srvOrg = (surveyorProfile.organizationId || surveyorProfile.verification?.organizationId || surveyorProfile.departmentId || '').trim()
    const srvDept = (surveyorProfile.departmentId || surveyorProfile.verification?.departmentId || surveyorProfile.organizationId || '').trim()
    const effectiveAssetOrg = authoritativeAssetOrgId || (asset.organizationId || asset.departmentId || '').trim()
    const effectiveAssetDept = (asset.departmentId || asset.organizationId || '').trim()
    const matchesOrg = srvOrg === effectiveAssetOrg ||
                       srvDept === effectiveAssetDept ||
                       srvOrg === effectiveAssetDept ||
                       srvDept === effectiveAssetOrg ||
                       (authoritativeAssetOrgId && srvOrg === authoritativeAssetOrgId)
    if (callerRole !== 'super_admin' && !matchesOrg) {
      throw new Error(`Assigned surveyor belongs to organization '${srvOrg || srvDept}', but asset belongs to '${effectiveAssetOrg || effectiveAssetDept}'. Cross-organization dispatch is prohibited.`)
    }
    verifiedSurveyorName = surveyorProfile.name || data.surveyorName || verifiedSurveyorName

    // 3. Query assignments within the caller's authorized scope before checking duplicates.
    const assignmentsRef = child(ref(database), 'assignments')
    const existingAsgQuery = callerRole === 'super_admin'
      ? query(assignmentsRef, orderByChild('assetId'), equalTo(data.assetId.trim()))
      : query(assignmentsRef, orderByChild('departmentId'), equalTo(assetDeptId))
    databaseTarget = {
      path: 'assignments',
      resourceLabel: 'survey assignments',
    }
    const existingSnap = await get(existingAsgQuery)
    const activeAsg = snapshotToArray(existingSnap).find(
      (assignment) => assignment.assetId === data.assetId.trim()
        && (assignment.status === 'Assigned' || assignment.status === 'In progress'),
    )
    if (activeAsg) {
      throw new Error(`Asset '${data.assetId.trim()}' already has an active survey assignment (${activeAsg.id} - ${activeAsg.status}).`)
    }

    const assignmentPayload = {
      id: assignmentId,
      assetId: data.assetId.trim(),
      name: data.name || `${data.area.trim()} · Feeder Inspection ${data.assetId.trim()}`,
      area: data.area.trim(),
      type: data.type || asset.type || 'Risk assessment',
      priority: data.priority || asset.risk || 'Critical',
      status: 'Assigned',
      surveyorUid: data.surveyorUid.trim(),
      surveyorName: verifiedSurveyorName,
      assignee: verifiedSurveyorName,
      assignedByUid,
      assignedByName,
      assignedEngineerUid: callerRole === 'engineer' ? assignedByUid : '',
      departmentId: asset.departmentId || assetDeptId,
      organizationId: authoritativeAssetOrgId || asset.organizationId || assetDeptId,
      projectId: asset.projectId || '',
      instructions: data.instructions || '',
      deadline: data.deadline || 'Today, 5:00 PM',
      createdAt: now,
      updatedAt: now,
    }

    const targetRef = child(ref(database), `assignments/${assignmentId}`)
    databaseTarget = {
      path: `assignments/${assignmentId}`,
      resourceLabel: 'survey assignment',
    }
    await update(targetRef, assignmentPayload)

    // Append audit log asynchronously
    createAuditLog({
      action: 'ASSIGNMENT_CREATED',
      targetId: assignmentId,
      targetType: 'assignments',
      details: `Survey dispatched to ${assignmentPayload.surveyorName} for asset ${assignmentPayload.assetId}`,
      actorUid: assignedByUid,
      actorName: assignedByName,
      actorRole: 'engineer',
      status: 'Completed',
    }).catch((e) => console.warn('[workflowService] Audit log write skipped:', e?.message))

    // Dispatch notification to surveyor
    createNotification({
      recipientUid: assignmentPayload.surveyorUid,
      title: 'New Survey Assignment',
      message: `You have been assigned to survey asset ${assignmentPayload.assetId} in ${assignmentPayload.area}. Deadline: ${assignmentPayload.deadline}.`,
      type: 'assignment',
      relatedEntityType: 'assignment',
      relatedEntityId: assignmentId,
      actionUrl: '/surveyor',
      priority: assignmentPayload.priority || 'Normal',
    }, currentUser).catch((e) => console.warn('[workflowService] Notification dispatch skipped:', e?.message))

    return assignmentPayload
  } catch (error) {
    throw classifyWorkflowDatabaseError(error, databaseTarget)
  } finally {
    pendingAssignmentCreations.delete(opKey)
  }
}

/**
 * Step 3: Subscribes to assignments. When surveyorUid is supplied, uses query-scoped
 * filtering (orderByChild/equalTo) matching the server-side security rule.
 *
 * @param {string|null} surveyorUid - Surveyor Auth UID or null for all.
 * @param {(data: Array<any>) => void} onData - Callback receiving filtered array.
 * @param {(error: Error) => void} [onError] - Error callback.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeAssignments(filter, onData, onError) {
  if (typeof onData !== 'function') {
    throw new Error('Callback function is required.')
  }
  assertDatabase()
  const assignmentsRef = child(ref(database), 'assignments')

  let surveyorUid = null
  let departmentId = null
  let isSuperAdmin = false

  if (typeof filter === 'string' && filter.trim()) {
    surveyorUid = filter.trim()
  } else if (filter && typeof filter === 'object') {
    if (filter.surveyorUid) surveyorUid = String(filter.surveyorUid).trim()
    if (filter.departmentId) departmentId = String(filter.departmentId).trim()
    if (filter.isSuperAdmin) isSuperAdmin = true
  }

  // SEC-03: Query-scoped subscription matching RTDB security rule
  const q = surveyorUid
    ? query(assignmentsRef, orderByChild('surveyorUid'), equalTo(surveyorUid))
    : departmentId
      ? query(assignmentsRef, orderByChild('departmentId'), equalTo(departmentId))
      : isSuperAdmin
        ? assignmentsRef
        : null

  if (!q) {
    const error = new Error('A surveyor, department, or administrative filter is required to load assignments.')
    error.code = 'permission-denied'
    if (onError) onError(error)
    return () => {}
  }

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      onData(snapshotToArray(snapshot))
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[workflowService] subscribeAssignments error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Updates assignment status (e.g. 'In progress').
 *
 * @param {string} assignmentId - Target assignment ID.
 * @param {string} status - New status ('In progress', 'Completed', etc.).
 * @returns {Promise<void>}
 */
export async function updateAssignmentStatus(assignmentId, status) {
  if (!assignmentId) throw new Error('Assignment ID is required.')
  assertDatabase()

  const now = Date.now()
  const pathUpdates = {
    [`assignments/${assignmentId}/status`]: status,
    [`assignments/${assignmentId}/updatedAt`]: now,
  }

  try {
    await multiPathUpdate(pathUpdates)
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

export function getSurveyAssignmentAction(status) {
  const normalizedStatus = String(status || '').trim().toLowerCase()
  if (normalizedStatus === 'assigned') return 'start'
  if (normalizedStatus === 'revision requested') return 'continue'
  if (normalizedStatus === 'in progress') return 'resume'
  if (normalizedStatus === 'completed') return 'view'
  return null
}

export async function prepareSurveyAssignment(
  assignment,
  currentUser = null,
  statusUpdater = updateAssignmentStatus,
) {
  const assignmentId = String(assignment?.id || assignment?.assignmentId || '').trim()
  if (!assignmentId) throw new Error('Assignment ID is required.')

  const surveyorUid = requireAuthenticatedUid(currentUser)
  if (assignment?.surveyorUid !== surveyorUid) {
    throw new Error(`Unauthorized: Assignment '${assignmentId}' is not assigned to this surveyor.`)
  }

  const action = getSurveyAssignmentAction(assignment?.status)
  if (!action) {
    throw new Error(`Assignment '${assignmentId}' cannot be opened in its current status.`)
  }

  if (action === 'start' || action === 'continue') {
    await statusUpdater(assignmentId, 'In progress')
  }

  return { assignmentId, action }
}

/**
 * Validates assignment ownership, status, and asset correspondence before survey submission (SEC-06).
 *
 * @param {Object} surveyData - Incoming survey form data.
 * @param {string} callerSurveyorUid - Authenticated surveyor UID.
 * @param {Object} [assignmentRecord] - Optional preloaded or in-memory assignment.
 * @throws {Error} If validation fails.
 */
export function validateAssignmentBeforeSubmission(surveyData, callerSurveyorUid, assignmentRecord = null) {
  if (!assignmentRecord) return

  // 1. Verify surveyor ownership
  if (assignmentRecord.surveyorUid && assignmentRecord.surveyorUid !== callerSurveyorUid) {
    throw new Error(`Unauthorized submission: Assignment ${surveyData.assignmentId} belongs to another surveyor (${assignmentRecord.surveyorUid}).`)
  }

  // 2. Verify target asset ID match
  if (assignmentRecord.assetId && surveyData.assetId && assignmentRecord.assetId.trim() !== surveyData.assetId.trim()) {
    throw new Error(`Assignment mismatch: Target Asset ID '${surveyData.assetId.trim()}' does not match assigned asset '${assignmentRecord.assetId.trim()}'.`)
  }

  // 3. Verify permitted assignment status
  const permittedStatuses = ['Assigned', 'In progress', 'Revision Requested']
  if (assignmentRecord.status && !permittedStatuses.includes(assignmentRecord.status)) {
    throw new Error(`Invalid assignment status: Assignment ${surveyData.assignmentId} is already '${assignmentRecord.status}'. Cannot submit new survey.`)
  }
}

function getAssignmentSurveyId(assignmentId) {
  const safeAssignmentId = String(assignmentId || '')
    .trim()
    .replace(/[.#$]/g, '_')
    .replaceAll('/', '_')
    .replaceAll('[', '_')
    .replaceAll(']', '_')
  if (!safeAssignmentId) {
    throw new Error('A valid assignment ID is required to identify the survey draft.')
  }
  return `SVY-${safeAssignmentId}`
}

export function toComplaintSurveyAssignment(workOrder) {
  const coordinates = workOrder?.coordinates || {}
  const hasCoordinates = ['latitude', 'longitude'].every((key) => (
    coordinates[key] !== undefined
    && coordinates[key] !== null
    && String(coordinates[key]).trim() !== ''
    && Number.isFinite(Number(coordinates[key]))
  ))
  const status = {
    ASSIGNED_TO_SURVEYOR: 'Assigned',
    IN_PROGRESS: 'In progress',
    COMPLETED: 'Completed',
  }[workOrder?.status] || workOrder?.status || ''

  return {
    id: String(workOrder?.id || ''),
    complaintWorkOrder: true,
    complaintId: String(workOrder?.complaintId || ''),
    referenceNumber: String(workOrder?.referenceNumber || ''),
    surveyorUid: String(workOrder?.assignedSurveyorUid || ''),
    assetId: String(workOrder?.assetId || '').trim(),
    area: String(workOrder?.address?.area || workOrder?.address?.street || workOrder?.title || '').trim(),
    address: workOrder?.address || {},
    coordinates: hasCoordinates ? `${coordinates.latitude}, ${coordinates.longitude}` : '',
    departmentId: String(workOrder?.departmentId || ''),
    organizationId: String(workOrder?.organizationId || ''),
    assignedByUid: String(workOrder?.assignedEngineerUid || workOrder?.createdByUid || ''),
    status,
    surveyId: workOrder?.survey?.id || '',
    survey: workOrder?.survey || null,
  }
}

async function getOwnedAssignment(assignmentId, surveyorUid) {
  if (assignmentId.startsWith('CWO-')) {
    const workOrderSnap = await get(child(ref(database), `complaint_work_orders/${assignmentId}`))
    if (!workOrderSnap.exists()) {
      throw new Error(`Complaint work order '${assignmentId}' was not found.`)
    }
    const workOrder = toComplaintSurveyAssignment({
      id: workOrderSnap.key,
      ...workOrderSnap.val(),
    })
    if (workOrder.surveyorUid !== surveyorUid) {
      throw new Error(`Unauthorized: Complaint work order '${assignmentId}' is not assigned to this surveyor.`)
    }
    return workOrder
  }

  const assignmentSnap = await get(child(ref(database), `assignments/${assignmentId}`))
  if (!assignmentSnap.exists()) {
    throw new Error(`Survey assignment '${assignmentId}' was not found.`)
  }
  const assignment = { id: assignmentSnap.key, ...assignmentSnap.val() }
  if (assignment.surveyorUid !== surveyorUid) {
    throw new Error(`Unauthorized: Assignment '${assignmentId}' is not assigned to this surveyor.`)
  }
  return assignment
}

async function getSurveyForAssignment(assignmentId, assignment, surveyorUid) {
  if (assignment.complaintWorkOrder) {
    if (!assignment.survey) return null
    const survey = { ...assignment.survey, id: assignment.survey.id || getAssignmentSurveyId(assignmentId) }
    if (survey.surveyorUid !== surveyorUid || survey.assignmentId !== assignmentId) {
      throw new Error(`Complaint survey record for '${assignmentId}' does not match the authorized work order.`)
    }
    return survey
  }

  // Field Surveyors may read the survey collection only through this owner-scoped query.
  const surveysSnap = await get(query(
    child(ref(database), 'surveys'),
    orderByChild('surveyorUid'),
    equalTo(surveyorUid),
  ))
  const surveys = snapshotToArray(surveysSnap)
  const linkedSurvey = assignment.surveyId
    ? surveys.find((survey) => survey.id === assignment.surveyId)
    : null

  if (linkedSurvey) {
    if (linkedSurvey.surveyorUid !== surveyorUid || linkedSurvey.assignmentId !== assignmentId) {
      throw new Error(`Survey record '${assignment.surveyId}' does not match the authorized assignment.`)
    }
    return linkedSurvey
  }

  const assignmentSurvey = surveys.find((survey) => survey.assignmentId === assignmentId)
  if (assignmentSurvey) return assignmentSurvey

  if (!assignment.surveyId) {
    const deterministicSurveyId = getAssignmentSurveyId(assignmentId)
    const conflictingSurvey = surveys.find((survey) => survey.id === deterministicSurveyId)
    if (conflictingSurvey) {
      throw new Error(`Survey record '${deterministicSurveyId}' is already linked to a different assignment or surveyor.`)
    }
  }

  return null
}

/**
 * Loads the assigned work order and its existing survey report/draft.
 * The surveyor-scoped query matches the Realtime Database read rule.
 */
export async function loadFieldSurveyDraft(assignmentId, currentUser = null) {
  const surveyorUid = requireAuthenticatedUid(currentUser)
  if (!assignmentId || typeof assignmentId !== 'string' || !assignmentId.trim()) {
    throw new Error('Assignment ID is required to load a field survey.')
  }
  assertDatabase()

  const cleanAssignmentId = assignmentId.trim()
  try {
    const assignment = await getOwnedAssignment(cleanAssignmentId, surveyorUid)
    const survey = await getSurveyForAssignment(cleanAssignmentId, assignment, surveyorUid)
    if (survey && survey.assetId !== assignment.assetId) {
      throw new Error(`Survey record '${survey.id}' does not match the assignment asset.`)
    }
    return { assignment, survey }
  } catch (error) {
    throw unwrapSurveyPersistenceError(error)
  }
}

/**
 * Saves or updates one or more survey sections as a draft on the assigned survey.
 * Assignment-to-survey mapping is stable, and the multi-location update is atomic.
 */
export async function saveFieldSurveyDraft(assignmentId, sectionData = {}, currentUser = null) {
  const surveyorUid = requireAuthenticatedUid(currentUser)
  if (!assignmentId || typeof assignmentId !== 'string' || !assignmentId.trim()) {
    throw new Error('Assignment ID is required to save a field survey draft.')
  }
  assertDatabase()

  const cleanAssignmentId = assignmentId.trim()
  const now = Date.now()
  try {
    const assignment = await getOwnedAssignment(cleanAssignmentId, surveyorUid)
    if (
      typeof sectionData.assetId === 'string'
      && sectionData.assetId.trim()
      && sectionData.assetId.trim() !== String(assignment.assetId || '').trim()
    ) {
      throw new Error(`Assignment mismatch: Asset ID '${sectionData.assetId.trim()}' does not match assigned asset '${assignment.assetId}'.`)
    }
    const permittedStatuses = ['Assigned', 'In progress', 'Revision Requested']
    if (assignment.status && !permittedStatuses.includes(assignment.status)) {
      throw new Error(`Assignment '${cleanAssignmentId}' is '${assignment.status}' and cannot be edited as a draft.`)
    }
    if (assignment.complaintWorkOrder && assignment.status !== 'In progress') {
      throw new Error('Start the complaint work order before saving field survey details.')
    }

    const existing = await getSurveyForAssignment(cleanAssignmentId, assignment, surveyorUid)
    if (existing?.status === 'Approved' || existing?.status === 'Submitted') {
      throw new Error(`Survey '${existing.id}' has already been submitted and cannot be changed as a draft.`)
    }

    const surveyId = existing?.id || assignment.surveyId || getAssignmentSurveyId(cleanAssignmentId)
    const linkedSurvey = existing
    if (linkedSurvey && (linkedSurvey.surveyorUid !== surveyorUid || linkedSurvey.assignmentId !== cleanAssignmentId)) {
      throw new Error(`Survey record '${surveyId}' is already linked to a different assignment or surveyor.`)
    }

    const payload = {
      ...(linkedSurvey || {}),
      ...sectionData,
      id: surveyId,
      assignmentId: cleanAssignmentId,
      assetId: assignment.assetId,
      area: assignment.area || '',
      surveyorUid,
      surveyorName: assignment.surveyorName || currentUser?.displayName || currentUser?.name || 'Field Surveyor',
      assignedByUid: assignment.assignedByUid || null,
      status: 'Draft',
      createdAt: linkedSurvey?.createdAt || now,
      updatedAt: now,
      ...(assignment.complaintWorkOrder
        ? {
            workOrderId: cleanAssignmentId,
            complaintId: assignment.complaintId,
            referenceNumber: assignment.referenceNumber,
          }
        : {}),
    }
    delete payload.departmentId
    delete payload.organizationId
    const departmentId = assignment.departmentId || assignment.organizationId
    if (departmentId) {
      payload.departmentId = departmentId
      payload.organizationId = assignment.organizationId || departmentId
    }
    delete payload.reviewerUid
    delete payload.reviewRemarks
    delete payload.reviewStatus
    delete payload.reviewerName
    delete payload.reviewDate

    if (assignment.complaintWorkOrder) {
      await multiPathUpdate({
        [`complaint_work_orders/${cleanAssignmentId}/survey`]: payload,
        [`complaint_work_orders/${cleanAssignmentId}/updatedAt`]: now,
      })
    } else {
      await multiPathUpdate({
        [`surveys/${surveyId}`]: payload,
        [`assignments/${cleanAssignmentId}/surveyId`]: surveyId,
        [`assignments/${cleanAssignmentId}/status`]: 'In progress',
        [`assignments/${cleanAssignmentId}/updatedAt`]: now,
      })
    }
    const savedPath = assignment.complaintWorkOrder
      ? `complaint_work_orders/${cleanAssignmentId}/survey`
      : `surveys/${surveyId}`
    const savedSnap = await get(child(ref(database), savedPath))
    if (!savedSnap.exists()) {
      throw new Error(`Firebase acknowledged the draft update but did not return survey '${surveyId}' when read back.`)
    }

    const savedSurvey = { id: savedSnap.key, ...savedSnap.val() }
    if (
      savedSurvey.assignmentId !== cleanAssignmentId
      || savedSurvey.surveyorUid !== surveyorUid
      || savedSurvey.assetId !== assignment.assetId
    ) {
      throw new Error(`Firebase returned survey '${surveyId}' with assignment, surveyor, or asset details that do not match the selected work order.`)
    }
    return savedSurvey
  } catch (error) {
    throw unwrapSurveyPersistenceError(error)
  }
}

/**
 * Step 4: Submits a field survey and updates the corresponding assignment atomically.
 * Includes complete SEC-05 and SEC-06 ownership and validation checks.
 *
 * @param {Object} surveyData - Form values.
 * @param {Object} [currentUser] - Authenticated user context.
 * @returns {Promise<Object>} Created survey record.
 */
export async function submitFieldSurvey(surveyData, currentUser = null) {
  const surveyorUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Field survey submission')
  }
  const surveyorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Field Surveyor'

  const assignmentId = typeof surveyData.assignmentId === 'string' ? surveyData.assignmentId.trim() : ''
  if ((!surveyData.assetId || !surveyData.assetId.trim()) && !assignmentId.startsWith('CWO-')) {
    throw new Error('Asset ID is required to submit a survey.')
  }
  if (!surveyData.area || !surveyData.area.trim()) {
    throw new Error('Survey area is required.')
  }
  if (!assignmentId) {
    throw new Error('An assigned survey assignment is required to submit a survey.')
  }

  const now = Date.now()

  const opKey = `${surveyorUid}:${assignmentId}`
  if (surveyData.assignment) {
    validateAssignmentBeforeSubmission(surveyData, surveyorUid, surveyData.assignment)
  }
  if (pendingSurveySubmissions.has(opKey)) {
    throw new Error(`Survey submission for assignment '${assignmentId}' is already in progress. Duplicate operation prevented.`)
  }
  pendingSurveySubmissions.add(opKey)

  if (!database) {
    pendingSurveySubmissions.delete(opKey)
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    const assignment = await getOwnedAssignment(assignmentId, surveyorUid)
    if (!assignment.assetId && !assignment.complaintWorkOrder) {
      throw new Error('Asset ID is required to submit a survey.')
    }
    validateAssignmentBeforeSubmission(surveyData, surveyorUid, assignment)
    if (assignment.complaintWorkOrder && String(surveyData.observations || '').trim().length < 3) {
      throw new Error('Add at least 3 characters of field observations before submitting the complaint survey.')
    }
    const existing = await getSurveyForAssignment(assignmentId, assignment, surveyorUid)
    if (existing?.status === 'Approved' || existing?.status === 'Submitted') {
      throw new Error(`Survey '${existing.id}' has already been submitted and cannot be submitted again.`)
    }
    const surveyId = existing?.id || assignment.surveyId || surveyData.id || generateEntityId('SVY')
    const reportData = { ...(existing || {}), ...surveyData }
    delete reportData.assignment
    delete reportData.reviewerUid
    delete reportData.reviewRemarks
    delete reportData.reviewStatus
    delete reportData.reviewerName
    delete reportData.reviewDate

  const structuredDetail = [
    reportData.poleTilt && reportData.poleTilt !== 'None' ? `Pole Tilt: ${reportData.poleTilt}` : null,
    reportData.foundation && reportData.foundation !== 'Intact' ? `Foundation: ${reportData.foundation}` : null,
    reportData.corrosion && reportData.corrosion !== 'None' ? `Corrosion: ${reportData.corrosion}` : null,
    reportData.treeClearance && reportData.treeClearance !== 'Sufficient' ? `Vegetation: ${reportData.treeClearance}` : null,
    reportData.waterlogging && reportData.waterlogging !== 'None' ? `Waterlogging: ${reportData.waterlogging}` : null,
    reportData.observations ? `Notes: ${reportData.observations}` : null,
  ].filter(Boolean).join('. ') || reportData.detail || 'Normal operational condition observed.'

  const surveyPayload = {
    ...reportData,
    id: surveyId,
    assignmentId,
    assetId: assignment.assetId || '',
    projectId: assignment.projectId || '',
    name: assignment.complaintWorkOrder
      ? `${assignment.referenceNumber || assignment.complaintId} · Complaint field survey`
      : `${assignment.area || surveyData.area.trim()} · ${reportData.assetType || 'Pole'} ${assignment.assetId}`,
    area: assignment.area || surveyData.area.trim(),
    type: reportData.assetType || 'Pole',
    priority: reportData.risk || 'Medium',
    status: 'Submitted',
    ...(assignment.departmentId || assignment.organizationId
      ? {
          departmentId: assignment.departmentId || assignment.organizationId,
          organizationId: assignment.organizationId || assignment.departmentId,
        }
      : {}),
    surveyorUid,
    surveyorName,
    assignee: surveyorName,
    assignedByUid: assignment.assignedByUid || null,
    assignedEngineerUid: assignment.assignedEngineerUid || assignment.assignedByUid || null,
    coordinates: reportData.coordinates || '',
    detail: structuredDetail,
    poleMaterial: reportData.poleMaterial || 'Concrete',
    poleTilt: reportData.poleTilt || 'None',
    foundation: reportData.foundation || 'Intact',
    corrosion: reportData.corrosion || 'None',
    conductorType: reportData.conductorType || 'Bare',
    treeClearance: reportData.treeClearance || 'Sufficient',
    waterlogging: reportData.waterlogging || 'None',
    risk: reportData.risk || 'Medium',
    observations: reportData.observations || '',
    photos: Array.isArray(reportData.photos) ? reportData.photos : [],
    submittedDate: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    submittedAt: now,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    ...(assignment.complaintWorkOrder
      ? {
          workOrderId: assignmentId,
          complaintId: assignment.complaintId,
          referenceNumber: assignment.referenceNumber,
        }
      : {}),
  }
  if (!assignment.departmentId && !assignment.organizationId) {
    delete surveyPayload.departmentId
    delete surveyPayload.organizationId
  }

  const logRef = push(child(ref(database), 'audit_logs'))
  const logId = logRef.key

  const auditLog = {
    id: logId,
    action: assignment.complaintWorkOrder ? 'COMPLAINT_FIELD_SURVEY_SUBMITTED' : 'SURVEY_SUBMITTED',
    targetId: assignment.complaintWorkOrder ? assignmentId : surveyId,
    targetType: assignment.complaintWorkOrder ? 'complaint_work_orders' : 'surveys',
    details: `Survey ${surveyId} submitted by ${surveyorName}${assignment.complaintWorkOrder
      ? ` for complaint ${assignment.referenceNumber || assignment.complaintId}`
      : ` for asset ${surveyPayload.assetId}`}`,
    actorUid: surveyorUid,
    actorName: surveyorName,
    actorRole: 'field_surveyor',
    status: 'Completed',
    timestamp: now,
    createdAt: now,
  }
  const pathUpdates = assignment.complaintWorkOrder
    ? {
        [`complaint_work_orders/${assignmentId}/survey`]: surveyPayload,
        [`complaint_work_orders/${assignmentId}/status`]: 'COMPLETED',
        [`complaint_work_orders/${assignmentId}/completionRemarks`]: String(surveyPayload.observations || '').trim(),
        [`complaint_work_orders/${assignmentId}/completedAt`]: now,
        [`complaint_work_orders/${assignmentId}/updatedAt`]: now,
        [`audit_logs/${logId}`]: auditLog,
      }
    : {
        [`surveys/${surveyId}`]: surveyPayload,
        [`assignments/${assignmentId}/status`]: 'Submitted',
        [`assignments/${assignmentId}/surveyId`]: surveyId,
        [`assignments/${assignmentId}/updatedAt`]: now,
        [`audit_logs/${logId}`]: auditLog,
      }

  await multiPathUpdate(pathUpdates)

    // Dispatch notification to assigning engineer if available
    const assignedByUid = surveyData.assignedByUid || surveyData.assignment?.assignedByUid
    if (assignedByUid) {
      createNotification({
        recipientUid: assignedByUid,
        title: assignment.complaintWorkOrder ? 'Complaint Field Survey Completed' : 'Survey Submitted for Review',
        message: assignment.complaintWorkOrder
          ? `Field survey for complaint ${assignment.referenceNumber || assignment.complaintId} was completed by ${surveyorName}.`
          : `Field survey ${surveyId} submitted by ${surveyorName} for asset ${surveyPayload.assetId}.`,
        type: 'survey_submitted',
        relatedEntityType: 'survey',
        relatedEntityId: surveyId,
        actionUrl: assignment.complaintWorkOrder ? '/department' : '/engineer',
      }, currentUser).catch((e) => console.warn('[workflowService] Notification dispatch skipped:', e?.message))
    }

    const departmentAdminUid = surveyData.departmentAdminUid || surveyData.assignment?.departmentAdminUid
    if (departmentAdminUid && departmentAdminUid !== assignedByUid) {
      createNotification({
        recipientUid: departmentAdminUid,
        title: 'New Survey Submission',
        message: `Field survey ${surveyId} submitted by ${surveyorName} for asset ${surveyPayload.assetId}.`,
        type: 'survey_submitted',
        relatedEntityType: 'survey',
        relatedEntityId: surveyId,
        actionUrl: '/department',
      }, currentUser).catch((e) => console.warn('[workflowService] Dept notification dispatch skipped:', e?.message))
    }

    return surveyPayload
  } catch (error) {
    throw unwrapSurveyPersistenceError(error)
  } finally {
    pendingSurveySubmissions.delete(opKey)
  }
}

/**
 * Step 5: Subscribes to surveys. Uses query-scoped filtering when surveyorUid is provided.
 *
 * @param {(data: Array<any>) => void} onData - Callback receiving surveys.
 * @param {(error: Error) => void} [onError] - Error callback.
 * @param {string|null} [surveyorUid] - Optional filter for field surveyor.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeSurveys(onData, onError, filter = null) {
  assertDatabase()
  const surveysRef = child(ref(database), 'surveys')
  const options = typeof filter === 'string'
    ? { surveyorUid: filter }
    : filter || {}
  const surveyorUid = String(options.surveyorUid || '').trim()
  const departmentId = String(options.departmentId || '').trim()
  const q = surveyorUid
    ? query(surveysRef, orderByChild('surveyorUid'), equalTo(surveyorUid))
    : departmentId
      ? query(surveysRef, orderByChild('departmentId'), equalTo(departmentId))
      : options.isSuperAdmin
        ? surveysRef
        : null

  if (!q) {
    const error = new Error('A surveyor, department, or administrative filter is required to load surveys.')
    error.code = 'permission-denied'
    if (onError) onError(error)
    return () => {}
  }

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      onData(snapshotToArray(snapshot))
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[workflowService] subscribeSurveys error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Step 5: Reviews a survey and persists the decision ('Approved' or 'Revision Requested').
 *
 * @param {string} surveyId - ID of survey under review.
 * @param {Object} reviewData
 * @param {string} reviewData.status - 'Approved' | 'Revision Requested'.
 * @param {string} [reviewData.remarks] - Review comments.
 * @param {string} [reviewData.assignmentId] - Corresponding assignment ID.
 * @param {string} [reviewData.departmentId] - Owning department ID for scoped approval history.
 * @param {string} [reviewData.organizationId] - Owning organization ID for scoped approval history.
 * @param {Object} [currentUser] - Authenticated reviewing engineer.
 * @returns {Promise<Object>} Updated status details.
 */
export async function reviewSurvey(surveyId, reviewData, currentUser = null) {
  if (!surveyId) throw new Error('Survey ID is required.')
  const status = reviewData.status
  if (!['Approved', 'Revision Requested'].includes(status)) {
    throw new Error("Review decision status must be 'Approved' or 'Revision Requested'.")
  }

  const reviewerUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Survey certification review')
  }
  const reviewerName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Lead Engineer'
  const now = Date.now()
  const reviewRemarks = reviewData.remarks || ''
  const assignmentId = reviewData.assignmentId

  const opKey = `${reviewerUid}:${surveyId}`
  if (pendingSurveyReviews.has(opKey)) {
    throw new Error(`Review for survey '${surveyId}' is already in progress. Duplicate operation prevented.`)
  }
  pendingSurveyReviews.add(opKey)

  if (!database) {
    pendingSurveyReviews.delete(opKey)
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    const logRef = push(child(ref(database), 'audit_logs'))
    const logId = logRef.key

    const approvalId = reviewData.approvalId || generateEntityId('APH')

    const pathUpdates = {
      [`surveys/${surveyId}/status`]: status,
      [`surveys/${surveyId}/reviewStatus`]: status,
      [`surveys/${surveyId}/reviewRemarks`]: reviewRemarks,
      [`surveys/${surveyId}/reviewerUid`]: reviewerUid,
      [`surveys/${surveyId}/reviewerName`]: reviewerName,
      [`surveys/${surveyId}/reviewDate`]: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      [`surveys/${surveyId}/updatedAt`]: now,
      [`approval_history/${approvalId}`]: {
        id: approvalId,
        approvalId,
        date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        reviewer: reviewerName,
        reviewerUid,
        target: surveyId,
        targetType: 'survey',
        ...(reviewData.departmentId ? { departmentId: reviewData.departmentId } : {}),
        ...(reviewData.organizationId ? { organizationId: reviewData.organizationId } : {}),
        outcome: status,
        remarks: reviewRemarks || (status === 'Approved' ? 'Field survey verified and approved against standards.' : 'Corrections requested.'),
        badge: status,
        createdAt: now,
      },
      [`audit_logs/${logId}`]: {
        id: logId,
        action: status === 'Approved' ? 'SURVEY_APPROVED' : 'SURVEY_REVISION_REQUESTED',
        targetId: surveyId,
        targetType: 'surveys',
        details: `Survey ${surveyId} marked as ${status} by ${reviewerName}`,
        actorUid: reviewerUid,
        actorName: reviewerName,
        actorRole: 'engineer',
        status: 'Completed',
        timestamp: now,
        createdAt: now,
      },
    }

    if (assignmentId) {
      pathUpdates[`assignments/${assignmentId}/status`] = status === 'Approved' ? 'Completed' : 'Revision Requested'
      pathUpdates[`assignments/${assignmentId}/updatedAt`] = now
    }

    await multiPathUpdate(pathUpdates)

    // Dispatch notification to surveyor regarding verification outcome
    const targetSurveyorUid = reviewData.surveyorUid
    if (targetSurveyorUid) {
      createNotification({
        recipientUid: targetSurveyorUid,
        title: status === 'Approved' ? 'Survey Approved' : 'Survey Revision Requested',
        message: status === 'Approved'
          ? `Your survey ${surveyId} has been verified and approved by ${reviewerName}.`
          : `Revisions requested on survey ${surveyId} by ${reviewerName}: ${reviewRemarks || 'Please review observations.'}`,
        type: status === 'Approved' ? 'survey_approved' : 'survey_revision',
        relatedEntityType: 'survey',
        relatedEntityId: surveyId,
        actionUrl: '/surveyor',
      }, currentUser).catch((e) => console.warn('[workflowService] Notification dispatch skipped:', e?.message))
    }

    const departmentAdminUid = reviewData.departmentAdminUid
    if (departmentAdminUid && departmentAdminUid !== targetSurveyorUid) {
      createNotification({
        recipientUid: departmentAdminUid,
        title: `Survey Review: ${status}`,
        message: `Survey ${surveyId} review completed with decision '${status}' by ${reviewerName}.`,
        type: status === 'Approved' ? 'survey_approved' : 'survey_revision',
        relatedEntityType: 'survey',
        relatedEntityId: surveyId,
        actionUrl: '/department',
      }, currentUser).catch((e) => console.warn('[workflowService] Dept review notification skipped:', e?.message))
    }

    return {
      surveyId,
      status,
      reviewerUid,
      reviewerName,
      approvalId,
      updatedAt: now,
    }
  } catch (error) {
    throw classifyDatabaseError(error)
  } finally {
    pendingSurveyReviews.delete(opKey)
  }
}

/**
 * Subscribes to real-time engineering approval history at `/approval_history`.
 *
 * @param {(approvals: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeApprovalHistory(onData, onError) {
  if (!database) {
    return () => {}
  }
  const historyRef = child(ref(database), 'approval_history')
  const unsubscribe = onValue(
    historyRef,
    (snapshot) => {
      onData(snapshotToArray(snapshot))
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[workflowService] subscribeApprovalHistory error:', classified)
    },
  )
  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Step 6: Fetches historical surveys for a surveyor.
 *
 * @param {string} surveyorUid - Surveyor UID.
 * @returns {Promise<Array<any>>}
 */
export async function getSurveyorHistory(surveyorUid) {
  if (!surveyorUid) {
    throw new Error('Surveyor UID is required to retrieve survey history.')
  }
  assertDatabase()
  try {
    const surveysRef = child(ref(database), 'surveys')
    const surveysSnap = await get(query(
      surveysRef,
      orderByChild('surveyorUid'),
      equalTo(surveyorUid),
    ))
    return snapshotToArray(surveysSnap).filter((survey) => survey.status === 'Submitted' || survey.status === 'Approved' || survey.status === 'Revision Requested')
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}
