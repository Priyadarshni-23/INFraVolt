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
  update,
} from 'firebase/database'
import { database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import {
  isVerifiedFieldSurveyorProfile,
  loadWorkflowActor,
} from './surveyRequestService.js'

export const COMPLAINT_WORK_ORDER_STATUSES = Object.freeze({
  PENDING_ENGINEER_ASSIGNMENT: 'PENDING_ENGINEER_ASSIGNMENT',
  ASSIGNED_TO_SURVEYOR: 'ASSIGNED_TO_SURVEYOR',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
})

function requireDatabase(db) {
  if (!db) throw new Error('Firebase Realtime Database is not configured.')
}

function permissionError(message) {
  const error = new Error(message)
  error.code = 'permission-denied'
  return error
}

function cleanText(value, maxLength = 500) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function assertComplaintScope(complaint, actor) {
  const assignedDepartmentId = String(complaint?.assignedDepartmentId || '').trim()
  const assignedOrganizationId = String(complaint?.assignedOrganizationId || '').trim()
  if (
    !assignedDepartmentId
    || !assignedOrganizationId
    || (assignedDepartmentId !== actor.departmentId
      && assignedOrganizationId !== actor.organizationId
      && assignedDepartmentId !== actor.organizationId)
  ) {
    throw permissionError('This complaint is not assigned to your department or organization.')
  }
}

function profileBelongsToActorOrganization(profile, actor) {
  const organizationIds = [
    profile?.organizationId,
    profile?.verification?.organizationId,
  ].map((value) => String(value || '').trim()).filter(Boolean)
  const departmentIds = [
    profile?.departmentId,
    profile?.verification?.departmentId,
  ].map((value) => String(value || '').trim()).filter(Boolean)
  return organizationIds.includes(actor.organizationId) || departmentIds.includes(actor.departmentId)
}

export function buildComplaintWorkOrderRecord({
  complaint,
  id,
  departmentId,
  organizationId,
  createdByUid,
  instructions = '',
  priority = 'High',
  now = Date.now(),
}) {
  return {
    id,
    complaintId: complaint.id,
    ...(String(complaint.assetId || '').trim()
      ? { assetId: String(complaint.assetId).trim() }
      : {}),
    referenceNumber: complaint.referenceNumber || '',
    title: complaint.title || '',
    category: complaint.category || '',
    description: complaint.description || '',
    address: complaint.address || {},
    coordinates: complaint.coordinates || {},
    noticedAt: complaint.noticedAt || '',
    departmentId,
    organizationId,
    status: COMPLAINT_WORK_ORDER_STATUSES.PENDING_ENGINEER_ASSIGNMENT,
    instructions: cleanText(instructions),
    priority,
    createdByUid,
    createdAt: now,
    updatedAt: now,
  }
}

function buildTrackingUpdates(complaint, fields) {
  const updates = {}
  const keys = [complaint?.trackingKeys?.phoneKey, complaint?.trackingKeys?.emailKey]
    .filter((key) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key))
  for (const key of keys) {
    for (const [field, value] of Object.entries(fields)) {
      updates[`citizen_complaint_tracking/${key}/${field}`] = value
    }
  }
  return updates
}

export async function dispatchComplaintToEngineering(complaint, currentUser, {
  instructions = '',
  priority = 'High',
} = {}, { db = database } = {}) {
  requireDatabase(db)
  const actor = await loadWorkflowActor(currentUser, ['department'])
  const complaintId = String(complaint?.id || '').trim()
  if (!complaintId) throw new Error('A valid complaint ID is required.')

  const complaintRef = child(ref(db), `citizen_complaints/${complaintId}`)
  const snapshot = await get(complaintRef)
  if (!snapshot.exists()) throw new Error('Complaint record was not found.')
  const live = snapshot.val() || {}
  assertComplaintScope(live, actor)
  if (
    live.reviewStatus !== 'Approved'
    || live.isForwardedToDepartment !== true
    || !['Forwarded to Department', 'In Progress'].includes(live.status)
  ) {
    throw new Error('Only approved and Department-forwarded complaints can be dispatched to engineering.')
  }
  if (live.fieldWorkOrderId) {
    throw new Error('This complaint already has a field work order.')
  }

  const workOrderId = `CWO-${complaintId}`
  const now = Date.now()
  const cleanInstructions = cleanText(instructions)
  const cleanPriority = ['Low', 'Medium', 'High', 'Critical'].includes(priority) ? priority : 'High'
  const workOrder = buildComplaintWorkOrderRecord({
    complaint: { ...live, id: complaintId },
    id: workOrderId,
    departmentId: actor.departmentId,
    organizationId: actor.organizationId,
    createdByUid: actor.uid,
    instructions: cleanInstructions,
    priority: cleanPriority,
    now,
  })

  const historyRef = push(child(complaintRef, 'statusHistory'))
  const auditRef = push(child(ref(db), `citizen_complaint_audit_logs/${complaintId}`))
  const remark = 'Dispatched to the organization engineering team for field work.'
  const historyEntry = {
    id: historyRef.key,
    status: 'In Progress',
    timestamp: now,
    publicRemark: remark,
    actorRoleLabel: live.assignedDepartmentName || 'Electricity Department',
  }
  const updates = {
    [`complaint_work_orders/${workOrderId}`]: workOrder,
    [`citizen_complaints/${complaintId}/fieldWorkOrderId`]: workOrderId,
    [`citizen_complaints/${complaintId}/status`]: 'In Progress',
    [`citizen_complaints/${complaintId}/resolutionStatus`]: 'In Progress',
    [`citizen_complaints/${complaintId}/publicRemarks`]: remark,
    [`citizen_complaints/${complaintId}/departmentProgress`]: 'Dispatched to engineering team',
    [`citizen_complaints/${complaintId}/departmentRemarks`]: cleanInstructions || remark,
    [`citizen_complaints/${complaintId}/departmentUpdatedBy`]: actor.uid,
    [`citizen_complaints/${complaintId}/departmentUpdatedAt`]: now,
    [`citizen_complaints/${complaintId}/updatedAt`]: now,
    [`citizen_complaints/${complaintId}/statusHistory/${historyRef.key}`]: historyEntry,
    [`citizen_complaint_audit_logs/${complaintId}/${auditRef.key}`]: {
      id: auditRef.key,
      complaintId,
      referenceNumber: live.referenceNumber || '',
      adminUid: actor.uid,
      actorUid: actor.uid,
      actorRole: 'department',
      action: 'DEPARTMENT_DISPATCHED_TO_ENGINEERING',
      previousStatus: live.status,
      newStatus: 'In Progress',
      remarks: cleanInstructions || remark,
      publicRemarks: remark,
      timestamp: now,
      recordedAtMs: now,
    },
    ...buildTrackingUpdates(live, {
      status: 'In Progress',
      resolutionStatus: 'In Progress',
      publicRemarks: remark,
      departmentProgress: 'Dispatched to engineering team',
      updatedAt: now,
      [`statusHistory/${historyRef.key}`]: historyEntry,
    }),
  }

  try {
    await update(ref(db), updates)
    return workOrder
  } catch (error) {
    throw classifyDatabaseError(error, {
      path: `complaint_work_orders/${workOrderId}`,
      resourceLabel: 'complaint work order',
    })
  }
}

export function subscribeComplaintWorkOrders(currentUser, onData, onError) {
  if (typeof onData !== 'function') throw new Error('Callback function is required.')
  requireDatabase(database)
  let cancelled = false
  let unsubscribe = null

  loadWorkflowActor(currentUser, ['department', 'engineer', 'surveyor'])
    .then((actor) => {
      if (cancelled) return
      const isSurveyor = actor.role === 'surveyor'
      const workOrdersQuery = query(
        child(ref(database), 'complaint_work_orders'),
        orderByChild(isSurveyor ? 'assignedSurveyorUid' : 'organizationId'),
        equalTo(isSurveyor ? actor.uid : actor.organizationId),
      )
      unsubscribe = onValue(
        workOrdersQuery,
        (snapshot) => {
          const records = snapshot.val() || {}
          const workOrders = Object.entries(records)
            .filter(([, value]) => value && typeof value === 'object')
            .map(([id, value]) => ({ ...value, id: value.id || id }))
            .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
          onData(workOrders)
        },
        (error) => onError?.(classifyDatabaseError(error, {
          path: 'complaint_work_orders',
          resourceLabel: 'complaint work orders',
        })),
      )
    })
    .catch((error) => {
      if (!cancelled) {
        onError?.(classifyDatabaseError(error, {
          path: 'complaint_work_orders',
          resourceLabel: 'complaint work orders',
        }))
      }
    })

  return () => {
    cancelled = true
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

export async function assignComplaintWorkOrderToSurveyor(workOrder, surveyor, currentUser, {
  db = database,
} = {}) {
  requireDatabase(db)
  const actor = await loadWorkflowActor(currentUser, ['engineer'])
  const workOrderId = String(workOrder?.id || '').trim()
  const surveyorUid = String(surveyor?.uid || surveyor?.userId || surveyor?.id || '').trim()
  if (!workOrderId || !surveyorUid) throw new Error('A work order and verified Surveyor are required.')
  if (String(workOrder.organizationId || '') !== actor.organizationId) {
    throw permissionError('This work order belongs to a different organization.')
  }

  const surveyorSnapshot = await get(child(ref(db), `users/${surveyorUid}`))
  if (!surveyorSnapshot.exists()) throw new Error('Surveyor profile was not found.')
  const surveyorProfile = surveyorSnapshot.val() || {}
  const role = String(surveyorProfile.role || surveyorProfile.rawRole || '').toLowerCase().replace(/[\s-]/g, '_')
  if (!['field_surveyor', 'surveyor'].includes(role)) {
    throw permissionError('Only a Field Surveyor can be assigned to a complaint work order.')
  }
  if (String(surveyorProfile.accountStatus || '').toLowerCase() !== 'active') {
    throw permissionError('Only active Field Surveyors can be assigned.')
  }
  if (!isVerifiedFieldSurveyorProfile(surveyorProfile) || !profileBelongsToActorOrganization(surveyorProfile, actor)) {
    throw permissionError('The selected Surveyor must have verified identity and employment in your organization.')
  }

  const orderRef = child(ref(db), `complaint_work_orders/${workOrderId}`)
  const now = Date.now()
  const result = await runTransaction(orderRef, (current) => {
    if (
      !current
      || current.status !== COMPLAINT_WORK_ORDER_STATUSES.PENDING_ENGINEER_ASSIGNMENT
      || current.organizationId !== actor.organizationId
    ) return
    return {
      ...current,
      status: COMPLAINT_WORK_ORDER_STATUSES.ASSIGNED_TO_SURVEYOR,
      assignedEngineerUid: actor.uid,
      assignedEngineerName: actor.profile.name || actor.profile.displayName || '',
      assignedSurveyorUid: surveyorUid,
      assignedSurveyorName: surveyorProfile.name || surveyorProfile.displayName || '',
      assignedAt: now,
      updatedAt: now,
    }
  }, { applyLocally: false })
  if (!result.committed) {
    throw new Error('This work order has already been claimed or assigned to a Surveyor.')
  }
  return result.snapshot.val()
}

export async function updateComplaintWorkOrderStatus(workOrder, currentUser, {
  nextStatus,
} = {}, { db = database } = {}) {
  requireDatabase(db)
  const actor = await loadWorkflowActor(currentUser, ['surveyor'])
  const workOrderId = String(workOrder?.id || '').trim()
  if (!workOrderId) throw new Error('A valid complaint work order is required.')
  if (nextStatus !== COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS) {
    throw new Error('Complete a complaint work order by submitting its field survey.')
  }

  const orderRef = child(ref(db), `complaint_work_orders/${workOrderId}`)
  const now = Date.now()
  const result = await runTransaction(orderRef, (current) => {
    if (!current || current.assignedSurveyorUid !== actor.uid) return
    const canStart = current.status === COMPLAINT_WORK_ORDER_STATUSES.ASSIGNED_TO_SURVEYOR
      && nextStatus === COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS
    if (!canStart) return
    return {
      ...current,
      status: nextStatus,
      updatedAt: now,
      workStartedAt: now,
    }
  }, { applyLocally: false })
  if (!result.committed) {
    throw new Error('The work order is not assigned to you or cannot transition to that status.')
  }
  return result.snapshot.val()
}

export async function isComplaintWorkOrderCompleted(workOrderId, {
  complaintId = '',
  organizationId = '',
  db = database,
} = {}) {
  requireDatabase(db)
  if (!workOrderId) return false
  const snapshot = await get(child(ref(db), `complaint_work_orders/${workOrderId}`))
  const workOrder = snapshot.val()
  return snapshot.exists()
    && workOrder?.status === COMPLAINT_WORK_ORDER_STATUSES.COMPLETED
    && (!complaintId || workOrder.complaintId === complaintId)
    && (!organizationId || workOrder.organizationId === organizationId)
}
