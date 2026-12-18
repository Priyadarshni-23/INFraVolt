import {
  child,
  get,
  onValue,
  push,
  ref,
  set,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import {
  normalizeRateItemCode,
  validateRateVersionPayload,
} from '../../utils/rateCatalogueUtils.js'

function assertDatabase() {
  if (!database) throw new Error('Firebase Realtime Database is not configured.')
}

function callerRole(user) {
  return String(user?.role || user?.rawRole || '').trim().toLowerCase().replace(/-/g, '_')
}

function assertAuthenticatedUser(user) {
  const uid = String(user?.uid || '').trim()
  if (!uid || auth?.currentUser?.uid !== uid) {
    const error = new Error('The active Firebase user does not match the rate-catalogue caller.')
    error.code = 'permission-denied'
    throw error
  }
  if (String(user.accountStatus || user.status || '').toLowerCase() !== 'active') {
    const error = new Error('An active account is required to manage rate data.')
    error.code = 'permission-denied'
    throw error
  }
  return uid
}

function assertDepartmentAdmin(user, departmentId, organizationId) {
  const uid = assertAuthenticatedUser(user)
  if (callerRole(user) !== 'department'
    || !departmentId
    || !organizationId
    || String(user.departmentId || '') !== departmentId
    || String(user.organizationId || '') !== organizationId) {
    const error = new Error('Only the authenticated Department Admin can manage rates for their own department.')
    error.code = 'permission-denied'
    throw error
  }
  return uid
}

function assertSuperAdmin(user) {
  const uid = assertAuthenticatedUser(user)
  if (callerRole(user) !== 'super_admin') {
    const error = new Error('Only an authorized Super Admin can approve or reject rates.')
    error.code = 'permission-denied'
    throw error
  }
  return uid
}

function ratePath(departmentId, itemCode, versionId) {
  return `rate_catalogue/${departmentId}/${itemCode}/${versionId}`
}

function makeAuditEntry({ action, departmentId, organizationId, itemCode, versionId, uid, role, details = '' }) {
  const auditRef = push(child(ref(database), `rate_catalogue_audit/${departmentId}/${itemCode}`))
  const timestamp = Date.now()
  return {
    path: `rate_catalogue_audit/${departmentId}/${itemCode}/${auditRef.key}`,
    value: {
      id: auditRef.key,
      departmentId,
      organizationId,
      itemCode,
      versionId,
      action,
      actorUid: uid,
      actorRole: role,
      details,
      timestamp,
    },
  }
}

async function writeWithAudit(pathUpdates, audit) {
  try {
    await update(ref(database), {
      ...pathUpdates,
      [audit.path]: audit.value,
    })
  } catch (error) {
    const firstPath = Object.keys(pathUpdates)[0] || audit.path
    throw classifyDatabaseError(error, { path: firstPath, resourceLabel: 'rate catalogue' })
  }
}

function flattenRateSnapshot(snapshot, departmentId = '') {
  if (!snapshot.exists()) return []
  const rootValue = snapshot.val() || {}
  const departments = departmentId
    ? [[departmentId, rootValue]]
    : Object.entries(rootValue)
  return departments.flatMap(([deptId, itemGroups]) => (
    Object.entries(itemGroups || {}).flatMap(([itemCode, versions]) => (
      Object.entries(versions || {}).map(([versionId, version]) => ({
        ...version,
        departmentId: version?.departmentId || deptId,
        itemCode: version?.itemCode || itemCode,
        versionId: version?.versionId || versionId,
      }))
    ))
  ))
}

export function subscribeRateCatalogue({ departmentId, onData, onError, includeAll = false } = {}) {
  assertDatabase()
  if (typeof onData !== 'function') throw new Error('A rate-catalogue data callback is required.')
  if (!includeAll && !String(departmentId || '').trim()) {
    throw new Error('A department ID is required to load its rate catalogue.')
  }
  const path = includeAll ? 'rate_catalogue' : `rate_catalogue/${departmentId}`
  const targetRef = child(ref(database), path)
  const unsubscribe = onValue(
    targetRef,
    (snapshot) => onData(flattenRateSnapshot(snapshot, includeAll ? '' : departmentId)),
    (error) => onError?.(classifyDatabaseError(error, { path, resourceLabel: 'rate catalogue' })),
  )
  return () => unsubscribe()
}

export function subscribeRateCatalogueAudit({ departmentId, itemCode, onData, onError } = {}) {
  assertDatabase()
  if (!departmentId || !itemCode) throw new Error('Department and item code are required to load rate history.')
  const path = `rate_catalogue_audit/${departmentId}/${normalizeRateItemCode(itemCode)}`
  const targetRef = child(ref(database), path)
  const unsubscribe = onValue(
    targetRef,
    (snapshot) => {
      const value = snapshot.exists() ? snapshot.val() : {}
      onData?.(Object.entries(value).map(([id, record]) => ({ ...record, id })).sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0)))
    },
    (error) => onError?.(classifyDatabaseError(error, { path, resourceLabel: 'rate audit history' })),
  )
  return () => unsubscribe()
}

export function subscribeCostConfiguration({ departmentId, onData, onError } = {}) {
  assertDatabase()
  if (!departmentId) throw new Error('A department ID is required to load cost configuration.')
  const path = `cost_configuration/${departmentId}/taxVersions`
  const targetRef = child(ref(database), path)
  const unsubscribe = onValue(
    targetRef,
    (snapshot) => {
      const versions = snapshot.exists()
        ? Object.entries(snapshot.val()).map(([versionId, value]) => ({ ...value, versionId }))
        : []
      onData?.(versions.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)))
    },
    (error) => onError?.(classifyDatabaseError(error, { path, resourceLabel: 'cost configuration' })),
  )
  return () => unsubscribe()
}

export function subscribeDepartmentCostEstimates({ departmentId, onData, onError } = {}) {
  assertDatabase()
  if (!departmentId) throw new Error('A department ID is required to load saved estimates.')
  const path = `cost_estimates/${departmentId}`
  const targetRef = child(ref(database), path)
  const unsubscribe = onValue(
    targetRef,
    (snapshot) => {
      const values = snapshot.exists() ? snapshot.val() : {}
      onData?.(Object.entries(values).map(([id, record]) => ({ ...record, id }))
        .sort((a, b) => Number(b.generatedAt || 0) - Number(a.generatedAt || 0)))
    },
    (error) => onError?.(classifyDatabaseError(error, { path, resourceLabel: 'cost estimates' })),
  )
  return () => unsubscribe()
}

export async function createRateDraft(user, { departmentId, organizationId, data } = {}) {
  assertDatabase()
  const uid = assertDepartmentAdmin(user, String(departmentId || ''), String(organizationId || ''))
  const fields = validateRateVersionPayload(data)
  const existingRef = child(ref(database), `rate_catalogue/${departmentId}/${fields.itemCode}`)
  const existing = await get(existingRef)
  if (existing.exists()) {
    throw new Error(`Item code '${fields.itemCode}' already exists. Create a new version instead of a duplicate item.`)
  }
  const versionRef = push(existingRef)
  const now = Date.now()
  const record = {
    ...fields,
    id: versionRef.key,
    versionId: versionRef.key,
    versionNumber: 1,
    departmentId,
    organizationId,
    status: 'Draft',
    createdByUid: uid,
    createdAt: now,
    updatedByUid: uid,
    updatedAt: now,
  }
  const audit = makeAuditEntry({
    action: 'CREATED',
    departmentId,
    organizationId,
    itemCode: fields.itemCode,
    versionId: versionRef.key,
    uid,
    role: 'department',
  })
  await writeWithAudit({ [ratePath(departmentId, fields.itemCode, versionRef.key)]: record }, audit)
  return record
}

export async function updateRateDraft(user, { departmentId, organizationId, itemCode, versionId, data } = {}) {
  assertDatabase()
  const uid = assertDepartmentAdmin(user, String(departmentId || ''), String(organizationId || ''))
  const code = normalizeRateItemCode(itemCode)
  const path = ratePath(departmentId, code, versionId)
  const snapshot = await get(child(ref(database), path))
  if (!snapshot.exists()) throw new Error('The rate version no longer exists.')
  const existing = snapshot.val()
  if (existing.status !== 'Draft' || existing.createdByUid !== uid) {
    const error = new Error('Only the author can edit a Draft rate version.')
    error.code = 'permission-denied'
    throw error
  }
  const fields = validateRateVersionPayload({ ...existing, ...data, itemCode: code })
  const now = Date.now()
  const updated = {
    ...existing,
    ...fields,
    id: versionId,
    versionId,
    updatedByUid: uid,
    updatedAt: now,
  }
  const audit = makeAuditEntry({
    action: 'DRAFT_UPDATED',
    departmentId,
    organizationId,
    itemCode: code,
    versionId,
    uid,
    role: 'department',
  })
  await writeWithAudit({ [path]: updated }, audit)
  return updated
}

export async function createRateRevision(user, { departmentId, organizationId, itemCode, sourceVersion } = {}) {
  assertDatabase()
  const uid = assertDepartmentAdmin(user, String(departmentId || ''), String(organizationId || ''))
  const code = normalizeRateItemCode(itemCode)
  const fields = validateRateVersionPayload({ ...sourceVersion, itemCode: code })
  const versionsRef = child(ref(database), `rate_catalogue/${departmentId}/${code}`)
  const snapshot = await get(versionsRef)
  if (!snapshot.exists()) throw new Error('Cannot create a revision without an existing catalogue entry.')
  const versions = Object.values(snapshot.val() || {})
  const versionRef = push(versionsRef)
  const now = Date.now()
  const record = {
    ...fields,
    id: versionRef.key,
    versionId: versionRef.key,
    versionNumber: Math.max(0, ...versions.map((version) => Number(version?.versionNumber) || 0)) + 1,
    departmentId,
    organizationId,
    status: 'Draft',
    createdByUid: uid,
    createdAt: now,
    updatedByUid: uid,
    updatedAt: now,
  }
  const audit = makeAuditEntry({
    action: 'REVISION_CREATED',
    departmentId,
    organizationId,
    itemCode: code,
    versionId: versionRef.key,
    uid,
    role: 'department',
    details: `Revision ${record.versionNumber}`,
  })
  await writeWithAudit({ [ratePath(departmentId, code, versionRef.key)]: record }, audit)
  return record
}

export async function submitRateForApproval(user, { departmentId, organizationId, itemCode, versionId } = {}) {
  assertDatabase()
  const uid = assertDepartmentAdmin(user, String(departmentId || ''), String(organizationId || ''))
  const code = normalizeRateItemCode(itemCode)
  const path = ratePath(departmentId, code, versionId)
  const snapshot = await get(child(ref(database), path))
  if (!snapshot.exists()) throw new Error('The rate version no longer exists.')
  const existing = snapshot.val()
  if (existing.status !== 'Draft' || existing.createdByUid !== uid) {
    const error = new Error('Only the author can submit a Draft rate version.')
    error.code = 'permission-denied'
    throw error
  }
  const now = Date.now()
  const updated = { ...existing, status: 'Pending Approval', submittedAt: now, updatedAt: now, updatedByUid: uid }
  const audit = makeAuditEntry({
    action: 'SUBMITTED',
    departmentId,
    organizationId,
    itemCode: code,
    versionId,
    uid,
    role: 'department',
  })
  await writeWithAudit({ [path]: updated }, audit)
  return updated
}

async function decideRate(user, { departmentId, organizationId, itemCode, versionId, decision, reason = '' } = {}) {
  assertDatabase()
  const uid = assertSuperAdmin(user)
  const code = normalizeRateItemCode(itemCode)
  const path = ratePath(departmentId, code, versionId)
  const snapshot = await get(child(ref(database), path))
  if (!snapshot.exists()) throw new Error('The rate version no longer exists.')
  const existing = snapshot.val()
  if (existing.status !== 'Pending Approval') {
    throw new Error('Only a Pending Approval rate can receive an approval decision.')
  }
  if (decision === 'Approved' && existing.createdByUid === uid) {
    const error = new Error('A Super Admin cannot approve a rate version they created.')
    error.code = 'permission-denied'
    throw error
  }
  if (decision === 'Rejected' && !String(reason).trim()) {
    throw new Error('A reason is required when rejecting a rate.')
  }
  const now = Date.now()
  const updated = {
    ...existing,
    status: decision,
    decisionReason: String(reason).trim(),
    ...(decision === 'Approved'
      ? { approvedByUid: uid, approvedAt: now }
      : { rejectedByUid: uid, rejectedAt: now }),
    updatedByUid: uid,
    updatedAt: now,
  }
  const audit = makeAuditEntry({
    action: decision.toUpperCase(),
    departmentId,
    organizationId,
    itemCode: code,
    versionId,
    uid,
    role: 'super_admin',
    details: String(reason).trim(),
  })
  await writeWithAudit({ [path]: updated }, audit)
  return updated
}

export function approveRateVersion(user, input) {
  return decideRate(user, { ...input, decision: 'Approved' })
}

export function rejectRateVersion(user, input) {
  return decideRate(user, { ...input, decision: 'Rejected' })
}

export async function archiveRateVersion(user, { departmentId, organizationId, itemCode, versionId } = {}) {
  assertDatabase()
  const uid = assertSuperAdmin(user)
  const code = normalizeRateItemCode(itemCode)
  const path = ratePath(departmentId, code, versionId)
  const snapshot = await get(child(ref(database), path))
  if (!snapshot.exists()) throw new Error('The rate version no longer exists.')
  const existing = snapshot.val()
  if (existing.status !== 'Approved') throw new Error('Only an approved rate version can be archived.')
  const now = Date.now()
  const updated = { ...existing, status: 'Archived', archivedByUid: uid, archivedAt: now, updatedAt: now }
  const audit = makeAuditEntry({
    action: 'ARCHIVED',
    departmentId,
    organizationId,
    itemCode: code,
    versionId,
    uid,
    role: 'super_admin',
  })
  await writeWithAudit({ [path]: updated }, audit)
  return updated
}

export async function createDepartmentTaxConfiguration(user, { departmentId, organizationId, taxRatePercent, effectiveFrom } = {}) {
  assertDatabase()
  const uid = assertSuperAdmin(user)
  const rate = Number(taxRatePercent)
  if (!departmentId || !organizationId) throw new Error('Department and organization are required for tax configuration.')
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('Tax rate must be between 0 and 100 percent.')
  const date = String(effectiveFrom || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new Error('A valid tax effective-from date is required.')
  }
  const versionsRef = child(ref(database), `cost_configuration/${departmentId}/taxVersions`)
  const configRef = push(versionsRef)
  const now = Date.now()
  const config = {
    id: configRef.key,
    versionId: configRef.key,
    departmentId,
    organizationId,
    taxRateBps: Math.round(rate * 100),
    effectiveFrom: date,
    createdByUid: uid,
    createdAt: now,
  }
  try {
    await set(configRef, config)
  } catch (error) {
    throw classifyDatabaseError(error, { path: `cost_configuration/${departmentId}/taxVersions`, resourceLabel: 'cost configuration' })
  }
  return config
}

export async function saveCostEstimate(user, {
  departmentId,
  organizationId,
  status = 'Draft',
  projectId = '',
  assetId = '',
  surveyId = '',
  assignmentId = '',
  assessmentId = '',
  alternativeId = '',
  sourceSurveyUpdatedAt = 0,
  sourceAssessmentUpdatedAt = 0,
  calculation,
  taxConfig = null,
} = {}) {
  assertDatabase()
  const uid = assertDepartmentAdmin(user, String(departmentId || ''), String(organizationId || ''))
  if (!calculation || !Array.isArray(calculation.lines)) throw new Error('Calculated BOQ lines are required to save an estimate.')
  if (!['Draft', 'Finalized'].includes(status)) throw new Error('Estimate status must be Draft or Finalized.')
  if (status === 'Finalized' && !calculation.canFinalize) {
    throw new Error('The estimate cannot be finalized until all quantities, approved rates, units, and tax configuration are complete.')
  }
  const targetRef = push(child(ref(database), `cost_estimates/${departmentId}`))
  const generatedAt = Date.now()
  const estimate = {
    id: targetRef.key,
    departmentId,
    organizationId,
    projectId: projectId || '',
    assetId: assetId || '',
    surveyId: surveyId || '',
    assignmentId: assignmentId || '',
    assessmentId: assessmentId || '',
    alternativeId: alternativeId || '',
    sourceSurveyUpdatedAt: Number(sourceSurveyUpdatedAt) || 0,
    sourceAssessmentUpdatedAt: Number(sourceAssessmentUpdatedAt) || 0,
    status,
    currency: calculation.currency || '',
    lines: calculation.lines,
    totals: {
      materialSubtotal: calculation.materialSubtotal,
      labourSubtotal: calculation.labourSubtotal,
      otherChargesSubtotal: calculation.otherChargesSubtotal,
      preTaxSubtotal: calculation.preTaxSubtotal,
      taxRateBps: calculation.taxRateBps,
      taxAmount: calculation.taxAmount,
      finalTotal: calculation.finalTotal,
      currencyIssue: calculation.currencyIssue,
    },
    taxConfig: taxConfig ? { ...taxConfig } : null,
    generatedByUid: uid,
    generatedAt,
  }
  try {
    await set(targetRef, estimate)
  } catch (error) {
    throw classifyDatabaseError(error, { path: `cost_estimates/${departmentId}/${targetRef.key}`, resourceLabel: 'cost estimates' })
  }
  return estimate
}
