/**
 * INFraVolt — Sidebar Navigation Badge Calculation Utilities
 * Computes dynamic, real-time badge counts for portal sidebar navigation.
 * Guarantees zero-count badges are omitted and never display demo/hardcoded numbers.
 */

/**
 * Counts surveys genuinely requiring review by an authorized engineer.
 *
 * @param {Array<Object>} surveys - Canonical surveys from real-time database.
 * @param {Object|null} user - Currently authenticated user profile.
 * @param {Array<Object>} [assignments=[]] - Canonical assignments list.
 * @param {Array<Object>} [projects=[]] - Canonical or engineer projects.
 * @returns {number} Count of surveys pending review. Returns 0 if none.
 */
export function countPendingSurveyReviews(surveys = [], user = null, assignments = [], projects = []) {
  if (!Array.isArray(surveys) || surveys.length === 0) return 0

  const engineerUid = user?.uid ? String(user.uid).trim() : null
  const engineerName = (user?.displayName || user?.name || '').trim().toLowerCase()

  // Build lookup index for assignments by canonical ID
  const assignmentMap = new Map()
  if (Array.isArray(assignments)) {
    for (const asg of assignments) {
      if (!asg) continue
      const asgId = String(asg.id || asg.assignmentId || '').trim()
      if (asgId) {
        assignmentMap.set(asgId, asg)
      }
    }
  }

  // Build index of asset IDs belonging to engineer's lead/assigned projects
  const engineerProjectAssetIds = new Set()
  if (Array.isArray(projects) && engineerUid) {
    for (const p of projects) {
      if (!p) continue
      const isLead = p.leadUid === engineerUid || (engineerName && String(p.lead || '').trim().toLowerCase() === engineerName)
      const isAssigned = Array.isArray(p.assignedEngineerUids) && p.assignedEngineerUids.includes(engineerUid)
      const assetId = String(p.assetId || p.id || '').trim()
      if ((isLead || isAssigned) && assetId) {
        engineerProjectAssetIds.add(assetId)
      }
    }
  }

  // Deduplicate by canonical survey ID
  const seenSurveyIds = new Set()
  let pendingCount = 0

  for (const s of surveys) {
    if (!s || typeof s !== 'object') continue

    // Valid canonical survey ID required
    const surveyId = String(s.id || s.surveyId || '').trim()
    if (!surveyId || seenSurveyIds.has(surveyId)) continue

    // Exclude static demo or invalid records
    if (s.isStaticFallback || s.isDemo) continue

    // Normalize status string
    const rawStatus = String(s.status || '').trim().toLowerCase()
    if (!rawStatus) continue

    // Exclude finalized/reviewed surveys: Approved, Signed Off, Completed
    if (rawStatus === 'approved' || rawStatus === 'signed off' || rawStatus === 'completed' || rawStatus === 'complete') {
      continue
    }

    // Exclude non-reviewable states: Drafts, Rejections, Revision Requests
    if (
      rawStatus === 'draft'
      || rawStatus === 'revision requested'
      || rawStatus === 'correction requested'
      || rawStatus === 'rejected'
      || rawStatus === 'cancelled'
    ) {
      continue
    }

    // Accept only genuine pending review statuses
    const isPendingReview = (
      rawStatus === 'submitted'
      || rawStatus === 'under review'
      || rawStatus === 'pending'
      || rawStatus === 'pending review'
    )
    if (!isPendingReview) {
      continue
    }

    // Respect engineer assignment and authorization scope
    const matchingAsg = s.assignmentId ? assignmentMap.get(String(s.assignmentId).trim()) : null
    const assignedBy = String(s.assignedByUid || s.engineerUid || matchingAsg?.assignedByUid || '').trim()
    const assignedByName = String(s.assignedByName || matchingAsg?.assignedByName || '').trim().toLowerCase()

    if (engineerUid) {
      // If the survey is explicitly assigned by/to another engineer, exclude it
      if (assignedBy && assignedBy !== engineerUid) {
        continue
      }
      if (!assignedBy && assignedByName && engineerName && assignedByName !== engineerName) {
        continue
      }

      // If the engineer has designated project assets, prioritize project-scoped review
      if (engineerProjectAssetIds.size > 0 && s.assetId && !assignedBy && !assignedByName) {
        const surveyAssetId = String(s.assetId).trim()
        if (!engineerProjectAssetIds.has(surveyAssetId)) {
          continue
        }
      }
    }

    seenSurveyIds.add(surveyId)
    pendingCount++
  }

  return pendingCount
}

/**
 * Counts user accounts pending administrator review for Super Admin.
 *
 * @param {Array<Object>} users - Platform users from real-time database.
 * @param {Array<Object>} [overrides=[]] - Active module overrides.
 * @returns {number} Count of pending user approvals.
 */
export function countPendingUserApprovals(users = [], overrides = []) {
  if (!Array.isArray(users) || users.length === 0) return 0

  const overrideMap = new Map()
  if (Array.isArray(overrides)) {
    for (const item of overrides) {
      const key = String(item.id || item.uid || '').trim()
      if (key) overrideMap.set(key, item)
    }
  }

  const seenUids = new Set()
  let pendingCount = 0

  for (const u of users) {
    if (!u || typeof u !== 'object') continue
    const uid = String(u.uid || u.id || '').trim()
    if (!uid || seenUids.has(uid)) continue
    seenUids.add(uid)

    // Override takes precedence if user action occurred during session
    const effectiveUser = overrideMap.get(uid) || u
    const status = String(effectiveUser.status || '').trim().toLowerCase()
    if (status === 'pending') {
      pendingCount++
    }
  }

  return pendingCount
}

/**
 * Counts critical risk infrastructure assets requiring urgent intervention in Electricity Department.
 *
 * @param {Array<Object>} assets - Canonical infrastructure records.
 * @param {Array<Object>} [overrides=[]] - Active module overrides.
 * @returns {number} Count of critical assets requiring intervention.
 */
export function countCriticalInterventions(assets = [], overrides = []) {
  if (!Array.isArray(assets) || assets.length === 0) return 0

  const overrideMap = new Map()
  if (Array.isArray(overrides)) {
    for (const item of overrides) {
      const key = String(item.assetId || item.id || '').trim()
      if (key) overrideMap.set(key, item)
    }
  }

  const seenAssetIds = new Set()
  let criticalCount = 0

  for (const a of assets) {
    if (!a || typeof a !== 'object') continue
    const assetId = String(a.assetId || a.id || '').trim()
    if (!assetId || seenAssetIds.has(assetId)) continue
    seenAssetIds.add(assetId)

    const effective = overrideMap.get(assetId) || a
    const risk = String(effective.risk || '').trim().toLowerCase()
    const condition = String(effective.condition || '').trim().toLowerCase()
    const score = Number(effective.priorityScore || 0)

    if (risk === 'critical' || condition === 'critical' || score >= 85) {
      criticalCount++
    }
  }

  return criticalCount
}

/**
 * Counts active assignments waiting to be performed by a Field Surveyor.
 *
 * @param {Array<Object>} assignments - Canonical assignments.
 * @param {Object|null} user - Field surveyor user profile.
 * @param {Array<Object>} [overrides=[]] - Active module overrides.
 * @returns {number} Count of pending surveyor assignments.
 */
export function countPendingSurveyorAssignments(assignments = [], user = null, overrides = []) {
  if (!Array.isArray(assignments) || assignments.length === 0) return 0

  const surveyorUid = user?.uid ? String(user.uid).trim() : null
  const surveyorName = (user?.displayName || user?.name || '').trim().toLowerCase()

  const overrideMap = new Map()
  if (Array.isArray(overrides)) {
    for (const item of overrides) {
      const key = String(item.assignmentId || item.id || '').trim()
      if (key) overrideMap.set(key, item)
    }
  }

  const seenIds = new Set()
  let pendingCount = 0

  for (const asg of assignments) {
    if (!asg || typeof asg !== 'object') continue
    const id = String(asg.id || asg.assignmentId || '').trim()
    if (!id || seenIds.has(id)) continue
    seenIds.add(id)

    const effective = overrideMap.get(id) || asg

    // Check surveyor scoping
    if (surveyorUid) {
      const asgSurveyorUid = String(effective.surveyorUid || '').trim()
      const asgAssignee = String(effective.surveyorName || effective.assignee || '').trim().toLowerCase()
      const isAssigned = (asgSurveyorUid && asgSurveyorUid === surveyorUid)
        || (!asgSurveyorUid && surveyorName && asgAssignee === surveyorName)
      if (!isAssigned) continue
    }

    const status = String(effective.status || '').trim().toLowerCase()
    if (status !== 'completed' && status !== 'approved' && status !== 'cancelled') {
      pendingCount++
    }
  }

  return pendingCount
}

/**
 * Master dispatcher for sidebar navigation badges across all portal roles.
 *
 * @param {Object} params
 * @param {string} params.role - Portal role ('super-admin', 'department', 'engineer', 'surveyor').
 * @param {string} params.slug - Navigation module slug.
 * @param {Array<Object>} [params.surveys=[]] - Live surveys array.
 * @param {Object|null} [params.user=null] - Authenticated user context.
 * @param {Array<Object>} [params.assignments=[]] - Live assignments array.
 * @param {Array<Object>} [params.projects=[]] - Live projects array.
 * @param {Array<Object>} [params.realtimeUsers=[]] - Live users array.
 * @param {Array<Object>} [params.canonicalAssets=[]] - Live infrastructure array.
 * @param {Object} [params.overrides={}] - In-memory overrides map.
 * @returns {number} Badge count to display. Returns 0 if no badge should be shown.
 */
export function getSidebarBadgeCount({
  role,
  slug,
  surveys = [],
  user = null,
  assignments = [],
  projects = [],
  realtimeUsers = [],
  canonicalAssets = [],
  overrides = {},
}) {
  if (role === 'engineer' && slug === 'surveys') {
    return countPendingSurveyReviews(surveys, user, assignments, projects)
  }

  if (role === 'super-admin' && slug === 'approvals') {
    return countPendingUserApprovals(realtimeUsers, overrides['approvals'] || [])
  }

  if (role === 'department' && slug === 'priority-engine') {
    return countCriticalInterventions(canonicalAssets, overrides['priority-engine'] || [])
  }

  if (role === 'surveyor' && slug === 'assignments') {
    return countPendingSurveyorAssignments(assignments, user, overrides['assignments'] || [])
  }

  return 0
}
