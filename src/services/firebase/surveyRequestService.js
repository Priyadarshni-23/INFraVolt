import {
  child,
  equalTo,
  get,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  runTransaction,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import {
  getAuthoritativeOrgIdFromDepartment,
  isExplicitOrganizationRecord,
} from './profileService.js'
import { multiPathUpdate, snapshotToArray } from './dbService.js'
import { logFirebaseProfileDiagnostic } from './firebaseDiagnostics.js'
import { assertOperationalSubscriptionAccess } from './subscriptionService.js'
import { isProjectAssetRelationshipValid } from './projectAssetRelationship.js'

export const SURVEY_REQUEST_STATUSES = [
  'PENDING_ENGINEER_ASSIGNMENT',
  'ASSIGNING',
  'ASSIGNED',
  'IN_PROGRESS',
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REQUIRES_CHANGES',
  'REJECTED',
]

const activeRequestStatuses = new Set([
  'CREATING',
  'PENDING_ENGINEER_ASSIGNMENT',
  'ASSIGNING',
  'ASSIGNED',
  'IN_PROGRESS',
  'SUBMITTED',
  'UNDER_REVIEW',
  'REQUIRES_CHANGES',
])

const terminalRequestStatuses = new Set(['APPROVED', 'REJECTED', 'FAILED'])

function permissionError(message) {
  const error = new Error(message)
  error.code = 'permission-denied'
  return error
}

function normalizeRole(value) {
  const role = String(value || '').toLowerCase().replace(/[\s-]/g, '_')
  if (['department_admin', 'electricity_department'].includes(role)) return 'department'
  if (role === 'field_surveyor') return 'surveyor'
  return role
}

function isApprovedVerificationStatus(value) {
  return ['VERIFIED', 'APPROVED', 'ACTIVE'].includes(String(value || '').trim().toUpperCase())
}

export function isVerifiedFieldSurveyorProfile(profile) {
  const identityStatus = profile?.verification?.identityStatus || profile?.identityStatus
  const employmentStatus = profile?.verification?.employmentStatus || profile?.employmentStatus
  return (
    (profile?.identityVerified === true || isApprovedVerificationStatus(identityStatus))
    && (profile?.employmentVerified === true || isApprovedVerificationStatus(employmentStatus))
  )
}

function makeRequestLockId(departmentId, assetId, projectId = '') {
  return encodeURIComponent(`${departmentId}|${assetId}|${projectId}`).replace(/\./g, '%2E')
}

function assertActiveDepartment(department) {
  if (!department) {
    throw permissionError('The authenticated user does not belong to a registered department.')
  }
  const status = String(department.status || '').toLowerCase()
  const verificationStatus = String(department.verificationStatus || '').toUpperCase()
  if (
    status !== 'active'
    || ['SUSPENDED', 'REJECTED', 'INACTIVE'].includes(verificationStatus)
  ) {
    throw permissionError('Survey workflow access requires an active, verified department.')
  }
}

export async function loadWorkflowActor(currentUser = null, allowedRoles = []) {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
  const uid = auth?.currentUser?.uid
  if (!uid) {
    const error = new Error('Authentication required for survey workflow operations.')
    error.code = 'auth/unauthenticated'
    throw error
  }

  let profileSnapshot
  try {
    profileSnapshot = await get(child(ref(database), `users/${uid}`))
  } catch (error) {
    logFirebaseProfileDiagnostic('profile-read-failed', {
      source: 'surveyRequestService.loadWorkflowActor',
      authenticatedUser: currentUser || auth?.currentUser,
      targetUid: uid,
      error,
    })
    throw error
  }
  if (!profileSnapshot.exists()) {
    throw permissionError('The authenticated user profile could not be verified.')
  }
  const profile = profileSnapshot.val() || {}
  const role = normalizeRole(profile.role || profile.rawRole)
  if (String(profile.accountStatus || '').toLowerCase() !== 'active') {
    throw permissionError('Only active users can access the survey workflow.')
  }
  if (role === 'surveyor' && !isVerifiedFieldSurveyorProfile(profile)) {
    throw permissionError('Field Surveyor identity and employment verification must be approved.')
  }
  if (allowedRoles.length && !allowedRoles.includes(role)) {
    throw permissionError(`The ${role || 'current'} role is not authorized for this survey workflow operation.`)
  }

  const departmentId = String(
    profile.departmentId
    || profile.verification?.departmentId
    || profile.organizationId
    || profile.verification?.organizationId
    || '',
  ).trim()
  if (!departmentId) {
    throw permissionError('A verified department is required for survey workflow operations.')
  }
  const departmentSnapshot = await get(child(ref(database), `departments/${departmentId}`))
  const department = departmentSnapshot.exists() ? departmentSnapshot.val() : null
  assertActiveDepartment(department)

  const organizationId = String(
    profile.organizationId
    || profile.verification?.organizationId
    || department.organizationId
    || getAuthoritativeOrgIdFromDepartment({ ...department, id: departmentId })
    || (isExplicitOrganizationRecord({ ...department, id: departmentId }) ? departmentId : ''),
  ).trim()
  if (!organizationId) {
    throw permissionError('The authenticated department is not linked to an authoritative organization.')
  }

  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, role, 'Survey workflow')
  }

  return { uid, role, profile, departmentId, organizationId, department }
}

function assertRecordScope(record, actor, label) {
  const recordDepartmentId = String(record.departmentId || '').trim()
  const recordOrganizationId = String(record.organizationId || '').trim()
  if (recordDepartmentId !== actor.departmentId) {
    throw permissionError(`${label} belongs to a different department.`)
  }
  if (recordOrganizationId && recordOrganizationId !== actor.organizationId) {
    throw permissionError(`${label} belongs to a different organization.`)
  }
}

function requestTargetKey(departmentId, assetId, projectId) {
  return makeRequestLockId(departmentId, assetId, projectId)
}

export async function createSurveyRequest(data, currentUser = null) {
  const projectId = String(data?.projectId || '').trim()
  if (!projectId) {
    throw new Error('Please select a project before submitting the survey request.')
  }

  const actor = await loadWorkflowActor(currentUser, ['department'])
  const assetId = String(data?.assetId || '').trim()
  if (!assetId) {
    throw new Error('Select an existing infrastructure asset for the field survey request.')
  }

  const assetSnapshot = await get(child(ref(database), `infrastructure/${assetId}`))
  if (!assetSnapshot.exists()) {
    throw new Error(`Infrastructure asset '${assetId}' was not found.`)
  }
  const asset = assetSnapshot.val() || {}
  assertRecordScope(asset, actor, 'The selected infrastructure asset')

  let project = null
  if (projectId) {
    const projectSnapshot = await get(child(ref(database), `projects/${projectId}`))
    if (!projectSnapshot.exists()) {
      throw new Error(`Project '${projectId}' was not found.`)
    }
    project = projectSnapshot.val() || {}
    assertRecordScope(project, actor, 'The selected project')
    if (!isProjectAssetRelationshipValid({
      project,
      projectKey: projectId,
      asset,
      assetKey: assetId,
      departmentId: actor.departmentId,
      organizationId: actor.organizationId,
    })) {
      throw permissionError('The selected project and asset do not match their recorded relationship or ownership.')
    }
  }

  const targetKey = requestTargetKey(actor.departmentId, assetId, projectId)
  const requestRef = push(child(ref(database), 'survey_requests'))
  const requestId = `SREQ-${requestRef.key}`
  const lockRef = child(ref(database), `survey_request_locks/${targetKey}`)
  const now = Date.now()
  const lockPayload = {
    requestId,
    departmentId: actor.departmentId,
    assetId,
    projectId,
    status: 'CREATING',
    updatedAt: now,
  }

  const lockResult = await runTransaction(lockRef, (current) => {
    if (current && activeRequestStatuses.has(current.status)) {
      const creatingExpired = current.status === 'CREATING'
        && Number(current.updatedAt) < Date.now() - 120000
      if (!creatingExpired) return
    } else if (current && !terminalRequestStatuses.has(current.status)) {
      return
    }
    return lockPayload
  }, { applyLocally: false })
  if (!lockResult.committed) {
    throw new Error('An active field survey request already exists for this asset and project.')
  }

  const request = {
    id: requestId,
    requestLockId: targetKey,
    assetId,
    assetName: asset.name || assetId,
    area: asset.area || project?.area || '',
    projectId: projectId || '',
    projectName: project?.name || '',
    departmentId: actor.departmentId,
    organizationId: actor.organizationId,
    requestingAdminUid: actor.uid,
    status: 'PENDING_ENGINEER_ASSIGNMENT',
    instructions: String(data?.instructions || '').trim(),
    createdAt: now,
    updatedAt: now,
  }

  try {
    await multiPathUpdate({
      [`survey_requests/${requestId}`]: request,
      [`survey_request_locks/${targetKey}/status`]: request.status,
      [`survey_request_locks/${targetKey}/updatedAt`]: Date.now(),
    })
    return request
  } catch (error) {
    const rollback = await runTransaction(lockRef, (current) => {
      if (current?.requestId !== requestId || current.status !== 'CREATING') return
      return { ...current, status: 'FAILED', updatedAt: Date.now() }
    }, { applyLocally: false })
    if (!rollback.committed) {
      console.error('[surveyRequestService] Failed to release an uncommitted survey request lock.', {
        requestId,
        error: rollback,
      })
    }
    throw error
  }
}

export function subscribeSurveyRequests(onData, onError) {
  if (typeof onData !== 'function') {
    throw new Error('Callback function is required.')
  }
  let cancelled = false
  let unsubscribe = null

  loadWorkflowActor(null, ['department', 'engineer'])
    .then((actor) => {
      if (cancelled) return
      const requestsQuery = query(
        child(ref(database), 'survey_requests'),
        orderByChild('departmentId'),
        equalTo(actor.departmentId),
      )
      unsubscribe = onValue(
        requestsQuery,
        (snapshot) => onData(snapshotToArray(snapshot)),
        (error) => {
          if (onError) onError(error)
          else console.error('[surveyRequestService] Survey request subscription failed:', error)
        },
      )
    })
    .catch((error) => {
      if (onError) onError(error)
      else console.error('[surveyRequestService] Unable to authorize survey request subscription:', error)
    })

  return () => {
    cancelled = true
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

export function surveyRequestStatusUpdates(request, status, updatedAt = Date.now(), reviewReason = '') {
  const updates = {
    [`survey_requests/${request.id}/status`]: status,
    [`survey_requests/${request.id}/updatedAt`]: updatedAt,
  }
  if (['REQUIRES_CHANGES', 'REJECTED'].includes(status)) {
    updates[`survey_requests/${request.id}/reviewReason`] = reviewReason
  } else if (status === 'UNDER_REVIEW' || status === 'SUBMITTED') {
    updates[`survey_requests/${request.id}/reviewReason`] = ''
  }
  if (request.requestLockId) {
    updates[`survey_request_locks/${request.requestLockId}/status`] = status
    updates[`survey_request_locks/${request.requestLockId}/updatedAt`] = updatedAt
  }
  return updates
}
