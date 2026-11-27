/**
 * Analytics and Operational Intelligence Service for INFraVolt.
 * Aggregates live database records and calculates operational metrics
 * without mock or hardcoded statistics.
 */

/**
 * Calculates operational metrics for infrastructure assets.
 *
 * @param {Array<Object>} assets - Raw infrastructure asset records.
 * @returns {Object} Calculated infrastructure metrics.
 */
export function calculateInfrastructureMetrics(assets = []) {
  const list = Array.isArray(assets) ? assets : []
  const total = list.length

  const byType = {}
  const byCondition = {
    Critical: 0,
    Poor: 0,
    Fair: 0,
    Good: 0,
    Excellent: 0,
  }
  const byRisk = {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
  }
  const byArea = {}
  const byStatus = {}

  let requiringMaintenanceCount = 0
  let criticalCount = 0

  for (const asset of list) {
    if (!asset) continue

    // Group by Type
    const type = asset.type || 'Other'
    byType[type] = (byType[type] || 0) + 1

    // Group by Condition
    const cond = asset.condition || 'Fair'
    if (Object.prototype.hasOwnProperty.call(byCondition, cond)) {
      byCondition[cond] += 1
    } else {
      byCondition[cond] = (byCondition[cond] || 0) + 1
    }

    // Group by Risk
    const risk = asset.risk || 'Medium'
    if (Object.prototype.hasOwnProperty.call(byRisk, risk)) {
      byRisk[risk] += 1
    } else {
      byRisk[risk] = (byRisk[risk] || 0) + 1
    }

    // Group by Area
    const area = asset.area || 'Unassigned'
    byArea[area] = (byArea[area] || 0) + 1

    // Group by Status
    const status = asset.status || 'Active'
    byStatus[status] = (byStatus[status] || 0) + 1

    // Maintenance requirement calculation
    const hasMaintenanceNote = Boolean(asset.maintenance && String(asset.maintenance).trim().length > 0)
    const isMaintenanceNeeded =
      cond === 'Critical' ||
      cond === 'Poor' ||
      risk === 'Critical' ||
      hasMaintenanceNote ||
      (Number(asset.priorityScore) || 0) >= 80

    if (isMaintenanceNeeded) {
      requiringMaintenanceCount += 1
    }

    // Criticality
    if (risk === 'Critical' || cond === 'Critical' || (Number(asset.priorityScore) || 0) >= 90) {
      criticalCount += 1
    }
  }

  const assessedCount = list.filter((a) => a && (a.status === 'Assessed' || a.assessed)).length
  const coverageRate = total > 0 ? Math.round((assessedCount / total) * 100) : 0

  return {
    total,
    assessedCount,
    coverageRate,
    byType,
    byCondition,
    byRisk,
    byArea,
    byStatus,
    requiringMaintenanceCount,
    criticalCount,
  }
}

/**
 * Calculates operational metrics for capital and modernization projects.
 *
 * @param {Array<Object>} projects - Raw project records.
 * @returns {Object} Calculated project metrics.
 */
export function calculateProjectMetrics(projects = []) {
  const list = Array.isArray(projects) ? projects : []
  const total = list.length

  const byStatus = {
    Planned: 0,
    Approved: 0,
    Ongoing: 0,
    'In progress': 0,
    Delayed: 0,
    Completed: 0,
  }
  const byDepartment = {}
  const byLead = {}

  let totalProgress = 0
  let activeCount = 0
  let delayedCount = 0
  let completedCount = 0

  const now = Date.now()

  for (const proj of list) {
    if (!proj) continue

    const status = proj.status || 'Planned'
    if (Object.prototype.hasOwnProperty.call(byStatus, status)) {
      byStatus[status] += 1
    } else {
      byStatus[status] = (byStatus[status] || 0) + 1
    }

    const dept = proj.department || proj.departmentName || 'Unassigned'
    byDepartment[dept] = (byDepartment[dept] || 0) + 1

    const lead = proj.lead || proj.leadName || 'Unassigned'
    byLead[lead] = (byLead[lead] || 0) + 1

    const progress = Math.max(0, Math.min(100, Number(proj.progress) || 0))
    totalProgress += progress

    // Is it delayed?
    let isDelayed = status === 'Delayed'
    if (!isDelayed && proj.deadline && progress < 100 && status !== 'Completed') {
      const parsedDeadline = Date.parse(proj.deadline)
      if (!Number.isNaN(parsedDeadline) && parsedDeadline < now) {
        isDelayed = true
      }
    }

    if (isDelayed) {
      delayedCount += 1
    }

    if (status === 'Completed' || progress === 100) {
      completedCount += 1
    } else if (status === 'Ongoing' || status === 'In progress' || status === 'Approved') {
      activeCount += 1
    }
  }

  const averageProgress = total > 0 ? Math.round(totalProgress / total) : 0

  return {
    total,
    activeCount,
    delayedCount,
    completedCount,
    averageProgress,
    byStatus,
    byDepartment,
    byLead,
  }
}

/**
 * Calculates operational metrics for field assignments and surveys.
 *
 * @param {Array<Object>} assignments - Raw assignment records.
 * @param {Array<Object>} surveys - Raw survey records.
 * @returns {Object} Calculated survey metrics.
 */
export function calculateSurveyMetrics(assignments = [], surveys = []) {
  const asgList = Array.isArray(assignments) ? assignments : []
  const svyList = Array.isArray(surveys) ? surveys : []

  const totalAssignments = asgList.length
  const totalSurveys = svyList.length

  let pendingAssignments = 0
  let activeAssignments = 0
  let completedAssignments = 0

  for (const asg of asgList) {
    if (!asg) continue
    const s = String(asg.status || '').toLowerCase()
    if (s === 'completed' || s === 'done' || s === 'approved') {
      completedAssignments += 1
    } else if (s === 'in progress' || s === 'active' || s === 'in field') {
      activeAssignments += 1
    } else {
      pendingAssignments += 1
    }
  }

  let submittedSurveys = 0
  let approvedSurveys = 0
  let revisionRequestedSurveys = 0
  let underReviewSurveys = 0

  const byPriority = {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
  }

  for (const svy of svyList) {
    if (!svy) continue
    const s = String(svy.status || '').toLowerCase()
    if (s === 'approved' || s === 'signed off') {
      approvedSurveys += 1
    } else if (s === 'correction requested' || s === 'revision requested' || s === 'rejected') {
      revisionRequestedSurveys += 1
    } else if (s === 'submitted') {
      submittedSurveys += 1
    } else {
      underReviewSurveys += 1
    }

    const priority = svy.priority || svy.risk || 'Medium'
    if (Object.prototype.hasOwnProperty.call(byPriority, priority)) {
      byPriority[priority] += 1
    } else {
      byPriority[priority] = (byPriority[priority] || 0) + 1
    }
  }

  const denominator = totalAssignments || totalSurveys
  const completionRate = denominator > 0
    ? Math.round(((approvedSurveys + completedAssignments) / (totalAssignments + totalSurveys || 1)) * 100)
    : 0

  return {
    totalAssignments,
    totalSurveys,
    pendingAssignments,
    activeAssignments,
    completedAssignments,
    submittedSurveys,
    approvedSurveys,
    revisionRequestedSurveys,
    underReviewSurveys,
    completionRate,
    byPriority,
  }
}

/**
 * Calculates metrics across engineering assessments.
 *
 * @param {Object} assessments
 * @param {Array<Object>} [assessments.feasibility]
 * @param {Array<Object>} [assessments.technicalRemarks]
 * @param {Array<Object>} [assessments.underground]
 * @param {Array<Object>} [assessments.soilFlood]
 * @returns {Object}
 */
export function calculateAssessmentMetrics({
  feasibility = [],
  technicalRemarks = [],
  underground = [],
  soilFlood = [],
} = {}) {
  const fList = Array.isArray(feasibility) ? feasibility : []
  const rList = Array.isArray(technicalRemarks) ? technicalRemarks : []
  const uList = Array.isArray(underground) ? underground : []
  const sList = Array.isArray(soilFlood) ? soilFlood : []

  const totalFeasibility = fList.length
  const totalRemarks = rList.length
  const totalUnderground = uList.length
  const totalSoilFlood = sList.length
  const totalAssessments = totalFeasibility + totalRemarks + totalUnderground + totalSoilFlood

  const safetyRemarksCount = rList.filter((r) =>
    r && (
      String(r.category || '').toLowerCase().includes('safety') ||
      String(r.priority || '').toLowerCase() === 'critical'
    )
  ).length

  const highConflictUtilityCount = uList.filter((u) =>
    u && String(u.overallConflictRisk || '').toLowerCase().includes('high')
  ).length

  const highFloodRiskCount = sList.filter((s) =>
    s && String(s.floodRiskLevel || '').toLowerCase().includes('high')
  ).length

  return {
    totalAssessments,
    totalFeasibility,
    totalRemarks,
    totalUnderground,
    totalSoilFlood,
    safetyRemarksCount,
    highConflictUtilityCount,
    highFloodRiskCount,
  }
}

/**
 * Calculates department workload and resource distribution metrics.
 *
 * @param {Array<Object>} departments
 * @param {Object} context
 * @returns {Object}
 */
export function calculateDepartmentMetrics(departments = [], { assets = [], projects = [], assignments = [] } = {}) {
  const deptList = Array.isArray(departments) ? departments : []
  const totalDepartments = deptList.length

  const activeDepartments = deptList.filter((d) => String(d?.status || '').toLowerCase() === 'active').length
  const pendingDepartments = deptList.filter((d) => String(d?.status || '').toLowerCase() === 'pending').length

  const distribution = deptList.map((dept) => {
    const deptId = dept.departmentId || dept.id
    const deptName = dept.name || ''

    const deptAssets = assets.filter((a) => a && (a.departmentId === deptId || (a.area && deptName.includes(a.area))))
    const deptProjects = projects.filter((p) => p && (p.departmentId === deptId || p.department === deptName))
    const deptAssignments = assignments.filter((asg) => asg && (asg.departmentId === deptId || asg.area === dept.region))

    return {
      id: deptId,
      name: deptName,
      region: dept.region || 'Western',
      status: dept.status || 'Active',
      assetCount: deptAssets.length,
      projectCount: deptProjects.length,
      assignmentCount: deptAssignments.length,
    }
  })

  return {
    totalDepartments,
    activeDepartments,
    pendingDepartments,
    distribution,
  }
}

/**
 * Computes live role-tailored dashboard metrics and stat cards based on real records.
 *
 * @param {string} role - 'super-admin' | 'department' | 'engineer' | 'surveyor'
 * @param {Object} context - Live collections
 * @returns {Object}
 */
export function calculatePortalDashboardStats(role, {
  user = null,
  assets = [],
  projects = [],
  assignments = [],
  surveys = [],
  departments = [],
  platformUsers = [],
  assessments = {},
} = {}) {
  const infraMetrics = calculateInfrastructureMetrics(assets)
  const projectMetrics = calculateProjectMetrics(projects)
  const surveyMetrics = calculateSurveyMetrics(assignments, surveys)
  const assessmentMetrics = calculateAssessmentMetrics(assessments)
  const departmentMetrics = calculateDepartmentMetrics(departments, { assets, projects, assignments })

  const userCount = Array.isArray(platformUsers) ? platformUsers.length : 0
  const engineersCount = platformUsers.filter((u) => u && (u.role === 'Engineer' || u.rawRole === 'engineer')).length
  const surveyorsCount = platformUsers.filter((u) => u && (u.role === 'Field surveyor' || u.rawRole === 'surveyor')).length
  const pendingApprovalsCount = platformUsers.filter((u) => u && String(u.status || u.accountStatus || '').toLowerCase() === 'pending').length

  let stats = []

  if (role === 'super-admin') {
    stats = [
      ['Departments', String(departmentMetrics.totalDepartments || departments.length), `${departmentMetrics.activeDepartments || departments.length} active`, 'building'],
      ['Registered users', String(userCount), `${engineersCount} engineers, ${surveyorsCount} surveyors`, 'users'],
      ['Engineers', String(engineersCount), 'Technical staff', 'engineers'],
      ['Field surveyors', String(surveyorsCount), 'Active field workforce', 'surveyors'],
      ['Total assets', String(infraMetrics.total), `${infraMetrics.coverageRate}% evaluated`, 'assessments'],
      ['Active projects', String(projectMetrics.activeCount), `${projectMetrics.delayedCount} delayed`, 'projects'],
      ['Pending approvals', String(pendingApprovalsCount), `${pendingApprovalsCount} requiring action`, 'approvals'],
      ['Critical assets', String(infraMetrics.criticalCount), `${infraMetrics.requiringMaintenanceCount} need maintenance`, 'critical'],
    ]
  } else if (role === 'department') {
    const polesCount = infraMetrics.byType.Pole || 0
    const transformersCount = infraMetrics.byType.Transformer || 0
    const linesCount = infraMetrics.byType['Electrical line'] || infraMetrics.byType.Line || 0

    stats = [
      ['Infrastructure assets', String(infraMetrics.total), `${infraMetrics.coverageRate}% coverage`, 'assets'],
      ['Poles', String(polesCount), `${infraMetrics.byCondition.Critical || 0} critical poles`, 'poles'],
      ['Transformers', String(transformersCount), `${transformersCount > 0 ? 'Assessed' : '0 registered'}`, 'transformers'],
      ['Electrical lines', String(linesCount), 'High-voltage corridors', 'lines'],
      ['Assessed locations', String(infraMetrics.assessedCount), `${infraMetrics.coverageRate}% verified`, 'assessed'],
      ['Critical locations', String(infraMetrics.criticalCount), `${infraMetrics.byRisk.Critical || 0} immediate risks`, 'critical'],
      ['Pending field surveys', String(surveyMetrics.pendingAssignments), `${surveyMetrics.activeAssignments} in progress`, 'surveys'],
      ['Active projects', String(projectMetrics.activeCount), `${projectMetrics.completedCount} completed`, 'projects'],
    ]
  } else if (role === 'engineer') {
    const engineerUid = user?.uid
    const engineerName = user?.displayName || user?.name

    const myProjects = projects.filter((p) =>
      p && ((engineerUid && p.leadUid === engineerUid) || (engineerName && p.lead === engineerName))
    )
    const mySurveysToReview = surveys.filter((s) => s && String(s.status || '').toLowerCase() === 'submitted')

    stats = [
      ['Assigned projects', String(myProjects.length), `${projectMetrics.activeCount} network-wide`, 'projects'],
      ['Assessment tasks', String(assessmentMetrics.totalAssessments), 'Technical reviews', 'assessments'],
      ['Pending assessments', String(assessmentMetrics.safetyRemarksCount), 'Requiring signoff', 'pending'],
      ['Completed assessments', String(assessmentMetrics.totalFeasibility + assessmentMetrics.totalRemarks), 'Approved', 'completed'],
      ['High-risk identified', String(infraMetrics.criticalCount), 'Needs urgent works', 'critical'],
      ['Surveys to review', String(mySurveysToReview.length), 'Field submissions', 'surveys'],
    ]
  } else if (role === 'surveyor') {
    const surveyorUid = user?.uid
    const surveyorName = user?.displayName || user?.name

    const myAssignments = assignments.filter((a) =>
      !surveyorUid || a.surveyorUid === surveyorUid || (surveyorName && a.surveyorName === surveyorName)
    )
    const myPending = myAssignments.filter((a) => String(a.status || '').toLowerCase() !== 'completed')
    const myCompleted = surveys.filter((s) =>
      !surveyorUid || s.surveyorUid === surveyorUid || (surveyorName && s.surveyorName === surveyorName)
    )
    const dueTodayCount = myPending.filter((a) => String(a.deadline || '').toLowerCase().includes('today')).length

    stats = [
      ['Assigned surveys', String(myAssignments.length), `${myPending.length} remaining`, 'surveys'],
      ['Pending surveys', String(myPending.length), 'Priority work orders', 'pending'],
      ['Completed surveys', String(myCompleted.length), 'Submitted & approved', 'completed'],
      ['Due today', String(dueTodayCount), dueTodayCount > 0 ? 'Urgent attention' : 'None scheduled', 'today'],
      ['Reports in review', String(surveyMetrics.underReviewSurveys + surveyMetrics.submittedSurveys), `${surveyMetrics.revisionRequestedSurveys} need correction`, 'review'],
      ['High-risk reported', String(infraMetrics.criticalCount), 'Critical hazards', 'critical'],
    ]
  }

  return {
    stats,
    infraMetrics,
    projectMetrics,
    surveyMetrics,
    assessmentMetrics,
    departmentMetrics,
  }
}
