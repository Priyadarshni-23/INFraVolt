import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateAssessmentMetrics,
  calculateDepartmentMetrics,
  calculateInfrastructureMetrics,
  calculatePortalDashboardStats,
  calculateProjectMetrics,
  calculateSurveyMetrics,
} from '../services/firebase/analyticsService.js'

test('1. Infrastructure Analytics: aggregates assets by type, condition, and risk accurately', () => {
  const assets = [
    { id: 'A1', type: 'Pole', condition: 'Poor', risk: 'Critical', area: 'Shivaji Nagar', priorityScore: 94, status: 'Assessed' },
    { id: 'A2', type: 'Transformer', condition: 'Fair', risk: 'High', area: 'Camp Area', priorityScore: 86, status: 'Assessed' },
    { id: 'A3', type: 'Electrical line', condition: 'Good', risk: 'Medium', area: 'Kothrud', priorityScore: 40, status: 'Assessed' },
    { id: 'A4', type: 'Pole', condition: 'Critical', risk: 'Critical', area: 'Hadapsar', priorityScore: 96, status: 'Assessed' },
    { id: 'A5', type: 'Transformer', condition: 'Excellent', risk: 'Low', area: 'Baner', priorityScore: 20, status: 'Pending assessment' },
  ]

  const metrics = calculateInfrastructureMetrics(assets)
  assert.equal(metrics.total, 5)
  assert.equal(metrics.byType.Pole, 2)
  assert.equal(metrics.byType.Transformer, 2)
  assert.equal(metrics.byType['Electrical line'], 1)

  assert.equal(metrics.byCondition.Critical, 1)
  assert.equal(metrics.byCondition.Poor, 1)
  assert.equal(metrics.byCondition.Fair, 1)
  assert.equal(metrics.byCondition.Good, 1)
  assert.equal(metrics.byCondition.Excellent, 1)

  assert.equal(metrics.byRisk.Critical, 2)
  assert.equal(metrics.byRisk.High, 1)
  assert.equal(metrics.byRisk.Low, 1)

  assert.equal(metrics.criticalCount, 2)
  assert.equal(metrics.requiringMaintenanceCount, 3) // A1 (critical/score 94), A2 (score 86), A4 (critical/score 96)
  assert.equal(metrics.coverageRate, 80) // 4 out of 5 assessed
})

test('2. Infrastructure Analytics: handles empty datasets and missing fields gracefully', () => {
  const emptyMetrics = calculateInfrastructureMetrics([])
  assert.equal(emptyMetrics.total, 0)
  assert.equal(emptyMetrics.coverageRate, 0)
  assert.equal(emptyMetrics.criticalCount, 0)
  assert.equal(emptyMetrics.requiringMaintenanceCount, 0)

  const malformed = calculateInfrastructureMetrics([null, {}, { type: null }])
  assert.equal(malformed.total, 3)
  assert.equal(malformed.byType.Other, 2)
})

test('3. Project Analytics: calculates status distribution, progress average, and delayed projects', () => {
  const pastDate = new Date(Date.now() - 1000 * 60 * 60 * 24 * 5).toISOString()
  const futureDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString()

  const projects = [
    { id: 'P1', status: 'Ongoing', progress: 70, lead: 'Arjun Mehta', department: 'Maharashtra SEB', deadline: futureDate },
    { id: 'P2', status: 'Ongoing', progress: 40, lead: 'Kavita Rao', department: 'Maharashtra SEB', deadline: pastDate }, // Overdue deadline -> delayed
    { id: 'P3', status: 'Completed', progress: 100, lead: 'Vikram Joshi', department: 'Maharashtra SEB', deadline: pastDate },
    { id: 'P4', status: 'Planned', progress: 0, lead: 'Meera Nair', department: 'Maharashtra SEB', deadline: futureDate },
  ]

  const metrics = calculateProjectMetrics(projects)
  assert.equal(metrics.total, 4)
  assert.equal(metrics.averageProgress, 53) // (70 + 40 + 100 + 0) / 4 = 52.5 -> 53
  assert.equal(metrics.completedCount, 1)
  assert.equal(metrics.delayedCount, 1)
  assert.equal(metrics.activeCount, 2) // P1 (ongoing), P2 (ongoing)
})

test('4. Survey Analytics: computes completion rates and status distribution', () => {
  const assignments = [
    { id: 'ASG-1', status: 'In progress' },
    { id: 'ASG-2', status: 'Pending' },
    { id: 'ASG-3', status: 'Completed' },
  ]
  const surveys = [
    { id: 'SVY-1', status: 'Approved', priority: 'Critical' },
    { id: 'SVY-2', status: 'Submitted', priority: 'High' },
    { id: 'SVY-3', status: 'Correction requested', priority: 'Low' },
  ]

  const metrics = calculateSurveyMetrics(assignments, surveys)
  assert.equal(metrics.totalAssignments, 3)
  assert.equal(metrics.totalSurveys, 3)
  assert.equal(metrics.activeAssignments, 1)
  assert.equal(metrics.pendingAssignments, 1)
  assert.equal(metrics.completedAssignments, 1)
  assert.equal(metrics.approvedSurveys, 1)
  assert.equal(metrics.submittedSurveys, 1)
  assert.equal(metrics.revisionRequestedSurveys, 1)
  assert.equal(metrics.byPriority.Critical, 1)
  assert.ok(metrics.completionRate > 0)
})

test('5. Engineering Assessment Analytics: tallies assessment records and safety alerts', () => {
  const assessments = {
    feasibility: [{ id: 'F1', verdict: 'Feasible' }, { id: 'F2', verdict: 'Mitigation Required' }],
    technicalRemarks: [
      { id: 'R1', category: 'Safety Hazard', priority: 'Critical' },
      { id: 'R2', category: 'Routine Inspection', priority: 'Low' },
    ],
    underground: [
      { id: 'U1', overallConflictRisk: 'High Conflict' },
      { id: 'U2', overallConflictRisk: 'Low Conflict' },
    ],
    soilFlood: [
      { id: 'S1', floodRiskLevel: 'High (Monsoon waterlogging)' },
      { id: 'S2', floodRiskLevel: 'Low' },
    ],
  }

  const metrics = calculateAssessmentMetrics(assessments)
  assert.equal(metrics.totalAssessments, 8)
  assert.equal(metrics.totalFeasibility, 2)
  assert.equal(metrics.totalRemarks, 2)
  assert.equal(metrics.totalUnderground, 2)
  assert.equal(metrics.totalSoilFlood, 2)
  assert.equal(metrics.safetyRemarksCount, 1)
  assert.equal(metrics.highConflictUtilityCount, 1)
  assert.equal(metrics.highFloodRiskCount, 1)
})

test('6. Department Analytics: computes workload and regional project distribution', () => {
  const depts = [
    { id: 'ED-001', name: 'Maharashtra SEB', region: 'Western', status: 'Active' },
    { id: 'ED-002', name: 'Tamil Nadu G&D', region: 'Southern', status: 'Active' },
  ]
  const assets = [
    { id: 'A1', departmentId: 'ED-001' },
    { id: 'A2', departmentId: 'ED-001' },
    { id: 'A3', departmentId: 'ED-002' },
  ]
  const projects = [
    { id: 'P1', departmentId: 'ED-001' },
  ]

  const metrics = calculateDepartmentMetrics(depts, { assets, projects, assignments: [] })
  assert.equal(metrics.totalDepartments, 2)
  assert.equal(metrics.activeDepartments, 2)
  assert.equal(metrics.distribution.length, 2)
  assert.equal(metrics.distribution[0].assetCount, 2)
  assert.equal(metrics.distribution[0].projectCount, 1)
  assert.equal(metrics.distribution[1].assetCount, 1)
})

test('7. Portal Dashboard Integration: produces complete real operational metrics for Super Admin', () => {
  const context = {
    platformUsers: [
      { uid: 'U1', role: 'Engineer', accountStatus: 'active' },
      { uid: 'U2', role: 'Field surveyor', accountStatus: 'active' },
      { uid: 'U3', role: 'Applicant', accountStatus: 'pending' },
    ],
    departments: [{ id: 'ED-1', status: 'Active' }, { id: 'ED-2', status: 'Active' }],
    assets: [{ id: 'A1', risk: 'Critical', condition: 'Poor' }],
    projects: [{ id: 'P1', status: 'Ongoing', progress: 50 }],
  }

  const superAdminDashboard = calculatePortalDashboardStats('super-admin', context)
  assert.ok(Array.isArray(superAdminDashboard.stats))
  assert.equal(superAdminDashboard.stats.length, 8)

  const [departmentsCard, usersCard] = superAdminDashboard.stats
  assert.equal(departmentsCard[0], 'Departments')
  assert.equal(departmentsCard[1], '2')
  assert.equal(usersCard[0], 'Registered users')
  assert.equal(usersCard[1], '3')
})

test('8. Portal Dashboard Integration: produces complete real operational metrics for Electricity Department', () => {
  const context = {
    assets: [
      { id: 'A1', type: 'Pole', risk: 'Critical', condition: 'Critical' },
      { id: 'A2', type: 'Transformer', risk: 'Low', condition: 'Good' },
    ],
    projects: [{ id: 'P1', status: 'Ongoing' }],
    assignments: [{ id: 'ASG-1', status: 'Pending' }],
    surveys: [],
  }

  const deptDashboard = calculatePortalDashboardStats('department', context)
  assert.ok(Array.isArray(deptDashboard.stats))
  assert.equal(deptDashboard.stats.length, 8)

  const [infraCard, polesCard, transformersCard] = deptDashboard.stats
  assert.equal(infraCard[0], 'Infrastructure assets')
  assert.equal(infraCard[1], '2')
  assert.equal(polesCard[0], 'Poles')
  assert.equal(polesCard[1], '1')
  assert.equal(transformersCard[0], 'Transformers')
  assert.equal(transformersCard[1], '1')
})

test('9. Portal Dashboard Integration: produces engineer and surveyor role-scoped stats', () => {
  const engineerUser = { uid: 'ENG-01', name: 'Arjun Mehta' }
  const contextEng = {
    user: engineerUser,
    projects: [
      { id: 'P1', leadUid: 'ENG-01', status: 'Ongoing' },
      { id: 'P2', leadUid: 'ENG-OTHER', status: 'Ongoing' },
    ],
    surveys: [{ id: 'S1', status: 'Submitted' }],
  }

  const engDashboard = calculatePortalDashboardStats('engineer', contextEng)
  assert.equal(engDashboard.stats[0][0], 'Assigned projects')
  assert.equal(engDashboard.stats[0][1], '1') // Only projects where leadUid === 'ENG-01'

  const surveyorUser = { uid: 'SRV-01', name: 'Rahul Verma' }
  const contextSrv = {
    user: surveyorUser,
    assignments: [
      { id: 'A1', surveyorUid: 'SRV-01', status: 'In progress', deadline: 'Today, 4:00 PM' },
      { id: 'A2', surveyorUid: 'SRV-OTHER', status: 'Pending' },
    ],
    surveys: [{ id: 'S1', surveyorUid: 'SRV-01', status: 'Approved' }],
  }

  const srvDashboard = calculatePortalDashboardStats('surveyor', contextSrv)
  assert.equal(srvDashboard.stats[0][0], 'Assigned surveys')
  assert.equal(srvDashboard.stats[0][1], '1') // Scoped to surveyor
  assert.equal(srvDashboard.stats[2][0], 'Completed surveys')
  assert.equal(srvDashboard.stats[2][1], '1')
})
