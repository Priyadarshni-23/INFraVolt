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
import {
  createAuditLog,
  multiPathUpdate,
  snapshotToArray,
} from './dbService.js'
import { createNotification } from './notificationService.js'
import { requireAuthenticatedUid } from './workflowService.js'
import { assertOperationalSubscriptionAccess } from './subscriptionService.js'
import { getInfrastructure } from './infrastructureService.js'
import { getVerifiedUserDepartmentId } from './ownershipService.js'

/**
 * In-flight operation lock to prevent duplicate project creations from rapid repeated clicks or concurrent requests.
 */
const pendingProjectCreations = new Set()

export function isProjectCreationPending(deptId, projectName) {
  const key = `${(deptId || '').trim().toLowerCase()}:${(projectName || '').trim().toLowerCase()}`
  return pendingProjectCreations.has(key)
}

export function resetPendingProjectCreations() {
  pendingProjectCreations.clear()
}

/**
 * Permissible project operational statuses.
 */
export const VALID_PROJECT_STATUSES = [
  'Planned',
  'Ongoing',
  'Approved',
  'Delayed',
  'Completed',
  'On Hold',
  'Cancelled',
]

/**
 * Standard infrastructure modernization delivery milestones.
 */
export const DEFAULT_PROJECT_MILESTONES = [
  { name: 'Field Survey & GPS Tagging', done: false },
  { name: 'Engineering Feasibility & Clearance', done: false },
  { name: 'Materials Dispatch & Trenching', done: false },
  { name: 'Pole Erection & Cable Stringing', done: false },
  { name: 'Charging, Testing & Commissioning', done: false },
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
 * Generates a standardized project ID (e.g. PRJ-2415).
 * @returns {string}
 */
export function generateProjectId() {
  const rand = Math.floor(2400 + Math.random() * 95)
  return `PRJ-${rand}`
}

/**
 * Subscribes to real-time modernization projects at `/projects`.
 * Uses a department-constrained query for non-admin views, with optional client-side lead filtering.
 *
 * @param {(projects: Array<Object>) => void} onData - Data callback.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @param {Object} [options] - Optional filters.
 * @param {string} [options.leadUid] - Filter projects led by specific engineer.
 * @param {string} [options.departmentId] - Filter projects for specific department.
 * @param {boolean} [options.isSuperAdmin] - Super Admin may read the full collection.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeProjects(onData, onError, options = {}) {
  if (!database) {
    console.warn('[projectService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const projectsRef = child(ref(database), 'projects')
  let q = projectsRef
  if (!options.isSuperAdmin) {
    if (!options.departmentId) {
      const error = new Error('A verified department ID is required to load projects.')
      error.code = 'permission-denied'
      if (onError) onError(error)
      return () => {}
    }
    q = query(projectsRef, orderByChild('departmentId'), equalTo(options.departmentId))
  }

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      let list = snapshotToArray(snapshot)
      if (options.leadUid) {
        list = list.filter((project) => project.leadUid === options.leadUid)
      }
      if (options.departmentId) {
        list = list.filter((p) => p.departmentId === options.departmentId)
      }
      onData(list)
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[projectService] subscribeProjects error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Retrieves a single project record from `/projects/{projectId}`.
 *
 * @param {string} projectId - Target project ID.
 * @returns {Promise<Object|null>}
 */
export async function getProject(projectId) {
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('Valid Project ID is required.')
  }
  assertDatabase()

  try {
    const targetRef = child(ref(database), `projects/${projectId.trim()}`)
    const snap = await get(targetRef)
    if (!snap.exists()) return null
    return { id: snap.key, ...snap.val() }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Creates and persists a new infrastructure project under `/projects/{projectId}`.
 *
 * @param {Object} projectData - Project attributes.
 * @param {string} [projectData.id] - Optional project ID (e.g. 'PRJ-2405').
 * @param {string} projectData.name - Project title.
 * @param {string} projectData.budget - Budget string (e.g. '₹1.25 Cr').
 * @param {string} projectData.deadline - Target completion date.
 * @param {string} [projectData.departmentId] - Linked department ID.
 * @param {string} [projectData.department] - Linked department name.
 * @param {string} [projectData.lead] - Lead engineer name.
 * @param {string} [projectData.leadUid] - Lead engineer Auth UID.
 * @param {string} [projectData.area] - Feeder area.
 * @param {string} [projectData.assetId] - Target infrastructure asset ID.
 * @param {Array<Object>} [projectData.milestones] - Milestones array.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} Created project record.
 */
export async function createProject(projectData, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Project creation')
  }
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Lead Engineer'
  const rawRole = currentUser?.role || 'engineer'
  const actorRole = rawRole.toLowerCase().replace('-', '_')

  if (actorRole === 'field_surveyor' || actorRole === 'surveyor' || actorRole === 'applicant') {
    const error = new Error('Unauthorized: Surveyors and Applicants cannot create project records.')
    error.code = 'permission-denied'
    throw error
  }

  if (!projectData.name || typeof projectData.name !== 'string' || !projectData.name.trim()) {
    throw new Error('Project Title is required.')
  }
  if (!projectData.budget || typeof projectData.budget !== 'string' || !projectData.budget.trim()) {
    throw new Error('Project Budget is required.')
  }
  if (!projectData.deadline || typeof projectData.deadline !== 'string' || !projectData.deadline.trim()) {
    throw new Error('Target Completion Date is required.')
  }

  if (projectData.status && !VALID_PROJECT_STATUSES.includes(projectData.status)) {
    throw new Error(`Invalid project status '${projectData.status}'. Must be one of: ${VALID_PROJECT_STATUSES.join(', ')}`)
  }

  const deptId = projectData.departmentId?.trim() || ''
  const trimmedName = projectData.name.trim()
  const opKey = `${deptId.toLowerCase()}:${trimmedName.toLowerCase()}`

  if (pendingProjectCreations.has(opKey)) {
    throw new Error(`Creation of project '${trimmedName}' is already in progress. Duplicate operation prevented.`)
  }
  pendingProjectCreations.add(opKey)

  // Engineer scoping: When an engineer creates a project, they cannot assign it to another engineer as lead
  let leadUid = projectData.leadUid?.trim() || actorUid
  let leadName = projectData.lead?.trim() || projectData.leadName?.trim() || actorName
  if (actorRole === 'engineer') {
    leadUid = actorUid
    leadName = actorName
  }

  const projectId = (projectData.id || projectData.projectId || generateProjectId()).trim()

  if (!database) {
    pendingProjectCreations.delete(opKey)
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    const verifiedDepartmentId = await getVerifiedUserDepartmentId(currentUser, {
      requestedDepartmentId: deptId || null,
    })
    if (projectData.assetId) {
      const asset = await getInfrastructure(projectData.assetId.trim())
      if (!asset || asset.departmentId !== verifiedDepartmentId) {
        const error = new Error('The project asset must belong to the same verified department.')
        error.code = 'permission-denied'
        throw error
      }
    }

    // Prevent duplicate project ID check
    const targetRef = child(ref(database), `projects/${projectId}`)
    const existingSnap = await get(targetRef)
    if (existingSnap.exists()) {
      throw new Error(`Project ID '${projectId}' already exists. Duplicates are not allowed.`)
    }

    // Check for duplicate project name in same department
    const projectCollectionRef = child(ref(database), 'projects')
    const projectQuery = actorRole === 'super_admin'
      ? projectCollectionRef
      : query(projectCollectionRef, orderByChild('departmentId'), equalTo(verifiedDepartmentId))
    const allProjectsSnap = await get(projectQuery)
    if (allProjectsSnap.exists()) {
      const existingProjects = Object.values(allProjectsSnap.val())
      const nameConflict = existingProjects.find((p) =>
        p &&
        p.name &&
        p.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
        p.departmentId === verifiedDepartmentId
      )
      if (nameConflict) {
        throw new Error(`A project with the name '${trimmedName}' already exists in this department (ID: ${nameConflict.id || nameConflict.projectId}). Duplicates are not allowed.`)
      }
    }

    const milestones = Array.isArray(projectData.milestones) && projectData.milestones.length > 0
      ? projectData.milestones
      : DEFAULT_PROJECT_MILESTONES.map((m) => ({ ...m }))

    const doneCount = milestones.filter((m) => m.done).length
    const progress = Math.round((doneCount / milestones.length) * 100)

    const status = projectData.status && VALID_PROJECT_STATUSES.includes(projectData.status)
      ? projectData.status
      : 'Planned'

    const now = Date.now()
    const payload = {
      id: projectId,
      projectId: projectId,
      projectCode: projectData.projectCode?.trim() || projectId,
      name: projectData.name.trim(),
      projectName: projectData.name.trim(),
      departmentId: verifiedDepartmentId,
      department: projectData.department?.trim() || projectData.departmentName?.trim() || 'Electricity Distribution',
      departmentName: projectData.department?.trim() || projectData.departmentName?.trim() || 'Electricity Distribution',
      assetId: projectData.assetId?.trim() || '',
      area: projectData.area?.trim() || '',
      lead: leadName,
      leadName: leadName,
      leadUid: leadUid,
      assignedEngineerUids: projectData.assignedEngineerUids || [leadUid],
      budget: projectData.budget.trim(),
      spent: projectData.spent?.trim() || '₹0.0 L',
      deadline: projectData.deadline.trim(),
      status,
      progress,
      milestones,
      description: projectData.description?.trim() || '',
      createdAt: now,
      updatedAt: now,
      createdByUid: actorUid,
      createdByName: actorName,
    }

    await update(targetRef, payload)

    // Append audit log
    createAuditLog({
      action: 'PROJECT_CREATED',
      targetId: projectId,
      targetType: 'projects',
      details: `Created project '${payload.name}' in ${payload.area} (Budget: ${payload.budget})`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[projectService] Audit log write skipped:', e?.message))

    // Dispatch notification to lead engineer if assigned
    if (payload.leadUid && payload.leadUid !== actorUid) {
      createNotification({
        recipientUid: payload.leadUid,
        title: 'Assigned as Project Lead',
        message: `You have been assigned as lead engineer for project ${projectId}: ${payload.name}.`,
        type: 'project',
        relatedEntityType: 'project',
        relatedEntityId: projectId,
        actionUrl: '/engineer',
      }, currentUser).catch((e) => console.warn('[projectService] Notification dispatch skipped:', e?.message))
    }

    return payload
  } catch (error) {
    throw classifyDatabaseError(error)
  } finally {
    pendingProjectCreations.delete(opKey)
  }
}

/**
 * Updates an existing project record at `/projects/{projectId}`.
 *
 * @param {string} projectId - Target project ID.
 * @param {Object} updates - Attributes to update.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>}
 */
export async function updateProject(projectId, updates, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Project update')
  }
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Authorized User'
  const rawRole = currentUser?.role || 'engineer'
  const actorRole = rawRole.toLowerCase().replace('-', '_')

  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('Valid Project ID is required.')
  }

  if (actorRole === 'field_surveyor' || actorRole === 'surveyor' || actorRole === 'applicant') {
    const error = new Error('Unauthorized: Field Surveyors cannot modify project records.')
    error.code = 'permission-denied'
    throw error
  }

  if (updates.status && !VALID_PROJECT_STATUSES.includes(updates.status)) {
    throw new Error(`Invalid project status '${updates.status}'. Must be one of: ${VALID_PROJECT_STATUSES.join(', ')}`)
  }

  if (updates.progress !== undefined) {
    const progNum = Number(updates.progress)
    if (isNaN(progNum) || progNum < 0 || progNum > 100) {
      throw new Error(`Invalid project progress '${updates.progress}'. Must be a number between 0 and 100.`)
    }
  }

  if (actorRole === 'engineer') {
    const isReassigningLead =
      (updates.leadUid && updates.leadUid !== actorUid) ||
      (updates.lead && updates.lead !== actorName) ||
      (updates.leadName && updates.leadName !== actorName)

    if (isReassigningLead) {
      const error = new Error('Unauthorized: Engineers cannot reassign project lead or transfer project ownership.')
      error.code = 'permission-denied'
      throw error
    }
    if (updates.departmentId || updates.department || updates.departmentName) {
      const error = new Error('Unauthorized: Engineers cannot reassign a project to another department.')
      error.code = 'permission-denied'
      throw error
    }
  }

  assertDatabase()

  const cleanProjectId = projectId.trim()
  const now = Date.now()
  const pathUpdates = {}

  Object.entries(updates).forEach(([key, val]) => {
    // Protect immutable identity metadata
    if (key !== 'id' && key !== 'projectId' && key !== 'createdAt' && key !== 'createdByUid') {
      pathUpdates[`projects/${cleanProjectId}/${key}`] = val
    }
  })

  // Recalculate progress if milestones updated
  if (Array.isArray(updates.milestones)) {
    const doneCount = updates.milestones.filter((m) => m.done).length
    const progress = Math.round((doneCount / updates.milestones.length) * 100)
    pathUpdates[`projects/${cleanProjectId}/progress`] = progress
  }

  pathUpdates[`projects/${cleanProjectId}/updatedAt`] = now

  try {
    await multiPathUpdate(pathUpdates)

    createAuditLog({
      action: 'PROJECT_UPDATED',
      targetId: cleanProjectId,
      targetType: 'projects',
      details: `Updated attributes for ${cleanProjectId}: ${Object.keys(updates).join(', ')}`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[projectService] Audit log write skipped:', e?.message))

    // Dispatch notification if status updated
    const targetLeadUid = updates.leadUid
    if (updates.status && targetLeadUid && targetLeadUid !== actorUid) {
      createNotification({
        recipientUid: targetLeadUid,
        title: 'Project Status Updated',
        message: `Project ${cleanProjectId} status changed to '${updates.status}'.`,
        type: 'project_status',
        relatedEntityType: 'project',
        relatedEntityId: cleanProjectId,
        actionUrl: '/engineer',
      }, currentUser).catch((e) => console.warn('[projectService] Notification dispatch skipped:', e?.message))
    }

    return { id: cleanProjectId, projectId: cleanProjectId, ...updates, updatedAt: now }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Toggles a milestone state and automatically recalculates progress and completion status.
 *
 * @param {string} projectId - Target project ID.
 * @param {number} milestoneIndex - Index of milestone in project's milestones array.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} Updated project object.
 */
export async function toggleProjectMilestone(projectId, milestoneIndex, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Project milestone signoff')
  }
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Authorized User'
  const rawRole = currentUser?.role || 'engineer'
  const actorRole = rawRole.toLowerCase().replace('-', '_')

  if (actorRole === 'field_surveyor' || actorRole === 'surveyor' || actorRole === 'applicant') {
    const error = new Error('Unauthorized: Field Surveyors cannot sign off project milestones.')
    error.code = 'permission-denied'
    throw error
  }

  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('Valid Project ID is required.')
  }
  assertDatabase()

  const cleanProjectId = projectId.trim()
  const project = await getProject(cleanProjectId)
  if (!project) {
    throw new Error(`Project ${cleanProjectId} not found.`)
  }

  if (actorRole === 'engineer') {
    const isLead = project.leadUid === actorUid
    const isAssigned = Array.isArray(project.assignedEngineerUids) && project.assignedEngineerUids.includes(actorUid)
    if (!isLead && !isAssigned) {
      const error = new Error(`Unauthorized: Only the assigned Lead Engineer can sign off milestones for project ${cleanProjectId}.`)
      error.code = 'permission-denied'
      throw error
    }
  }

  const milestones = Array.isArray(project.milestones) ? [...project.milestones] : [...DEFAULT_PROJECT_MILESTONES]
  if (milestoneIndex < 0 || milestoneIndex >= milestones.length) {
    throw new Error(`Milestone index ${milestoneIndex} out of bounds for project ${cleanProjectId}.`)
  }

  const targetMilestone = { ...milestones[milestoneIndex] }
  targetMilestone.done = !targetMilestone.done
  targetMilestone.completedAt = targetMilestone.done ? Date.now() : null
  milestones[milestoneIndex] = targetMilestone

  const total = milestones.length
  const doneCount = milestones.filter((m) => m.done).length
  const progress = Math.round((doneCount / total) * 100)

  // Status auto-transitions
  let status = project.status
  if (progress === 100 && status === 'Ongoing') {
    status = 'Completed'
  } else if (progress > 0 && status === 'Planned') {
    status = 'Ongoing'
  }

  const now = Date.now()
  const pathUpdates = {
    [`projects/${cleanProjectId}/milestones`]: milestones,
    [`projects/${cleanProjectId}/progress`]: progress,
    [`projects/${cleanProjectId}/status`]: status,
    [`projects/${cleanProjectId}/updatedAt`]: now,
  }

  try {
    await multiPathUpdate(pathUpdates)

    createAuditLog({
      action: 'PROJECT_MILESTONE_UPDATED',
      targetId: cleanProjectId,
      targetType: 'projects',
      details: `Milestone '${targetMilestone.name}' ${targetMilestone.done ? 'signed off' : 'reopened'} (${progress}%)`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[projectService] Audit log write skipped:', e?.message))

    // Dispatch notification to project lead
    if (project?.leadUid && project.leadUid !== actorUid) {
      createNotification({
        recipientUid: project.leadUid,
        title: 'Project Milestone Updated',
        message: `Milestone '${targetMilestone.name}' updated for project ${cleanProjectId} (${progress}% completed).`,
        type: 'project_milestone',
        relatedEntityType: 'project',
        relatedEntityId: cleanProjectId,
        actionUrl: '/engineer',
      }, currentUser).catch((e) => console.warn('[projectService] Notification dispatch skipped:', e?.message))
    }

    return {
      ...project,
      milestones,
      progress,
      status,
      updatedAt: now,
    }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Updates a project's delivery status.
 *
 * @param {string} projectId - Target project ID.
 * @param {string} status - New status.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>}
 */
export async function updateProjectStatus(projectId, status, currentUser = null) {
  return updateProject(projectId, { status }, currentUser)
}

/**
 * Filters a list of projects by status, area, department, and search query.
 *
 * @param {Array<Object>} projects - List of project records.
 * @param {Object} filters
 * @param {string} [filters.status] - Status filter ('All status' or specific).
 * @param {string} [filters.area] - Area filter ('All' or specific).
 * @param {string} [filters.department] - Department filter ('All departments' or specific).
 * @param {string} [filters.search] - Search text.
 * @returns {Array<Object>} Filtered projects.
 */
export function filterProjects(projects, { status = 'All status', area = 'All', department = 'All departments', search = '' } = {}) {
  if (!Array.isArray(projects)) return []

  return projects.filter((proj) => {
    const matchesStatus = status === 'All status' || (proj.status && proj.status.toLowerCase() === status.toLowerCase())
    const matchesArea = area === 'All' || (proj.area && proj.area.toLowerCase().includes(area.toLowerCase()))
    const matchesDept = department === 'All departments' ||
      (proj.department && proj.department.toLowerCase() === department.toLowerCase()) ||
      (proj.departmentId && proj.departmentId.toLowerCase() === department.toLowerCase())

    const q = search.trim().toLowerCase()
    const matchesSearch = !q ||
      (proj.name && proj.name.toLowerCase().includes(q)) ||
      (proj.id && proj.id.toLowerCase().includes(q)) ||
      (proj.lead && proj.lead.toLowerCase().includes(q)) ||
      (proj.area && proj.area.toLowerCase().includes(q)) ||
      (proj.assetId && proj.assetId.toLowerCase().includes(q))

    return matchesStatus && matchesArea && matchesDept && matchesSearch
  })
}
