import test from 'node:test'
import assert from 'node:assert/strict'
import * as portalData from '../portals/portalData.js'
import {
  calculateAssessmentMetrics,
  calculateDepartmentMetrics,
  calculateInfrastructureMetrics,
  calculatePortalDashboardStats,
  calculateProjectMetrics,
  calculateSurveyMetrics,
} from '../services/firebase/analyticsService.js'
import {
  calculateSpatialInsights,
  filterInfrastructure,
} from '../services/firebase/infrastructureService.js'
import { infrastructureRows as fixtureInfraRows, projectRows as fixtureProjectRows } from './fixtures/testFixtures.js'

test('Phase 1 & 2: Production portalData contains zero business records', () => {
  assert.strictEqual(portalData.departmentRows.length, 0, 'departmentRows must be empty')
  assert.strictEqual(portalData.userRows.length, 0, 'userRows must be empty')
  assert.strictEqual(portalData.infrastructureRows.length, 0, 'infrastructureRows must be empty')
  assert.strictEqual(portalData.projectRows.length, 0, 'projectRows must be empty')
  assert.strictEqual(portalData.assignmentRows.length, 0, 'assignmentRows must be empty')
  assert.strictEqual(portalData.surveyRows.length, 0, 'surveyRows must be empty')
  assert.strictEqual(portalData.approvalRows.length, 0, 'approvalRows must be empty')
  assert.strictEqual(portalData.auditRows.length, 0, 'auditRows must be empty')
  assert.strictEqual(portalData.activityRows.length, 0, 'activityRows must be empty')
  assert.strictEqual(portalData.assignedSurveyors.length, 0, 'assignedSurveyors must be empty')
  assert.strictEqual(portalData.feasibilityRecords.length, 0, 'feasibilityRecords must be empty')
  assert.strictEqual(portalData.undergroundUtilityData.length, 0, 'undergroundUtilityData must be empty')
  assert.strictEqual(portalData.soilAndFloodData.length, 0, 'soilAndFloodData must be empty')
  assert.strictEqual(portalData.technicalRemarksList.length, 0, 'technicalRemarksList must be empty')
  assert.strictEqual(portalData.approvalHistoryList.length, 0, 'approvalHistoryList must be empty')
  assert.strictEqual(portalData.streetDetailsList.length, 0, 'streetDetailsList must be empty')
  assert.deepStrictEqual(portalData.getModuleRows('infrastructure'), [], 'getModuleRows must return empty array')
})

test('Phase 1 & 2: Sample demo IDs and names do not exist in production portalData', () => {
  const serialized = JSON.stringify(portalData)

  const forbiddenDemoStrings = [
    'PRJ-2401',
    'PRJ-2394',
    'PRJ-2378',
    'MH-P-10482',
    'MH-T-2081',
    'MH-L-0376',
    'MH-P-10391',
    'MH-C-0982',
    'MH-T-2190',
    'MH-P-10519',
    'MH-L-0412',
    'Arjun Mehta',
    'Rahul Verma',
    'Priya Sharma',
    'Alex Morgan',
  ]

  for (const demoStr of forbiddenDemoStrings) {
    assert.strictEqual(
      serialized.includes(demoStr),
      false,
      `Forbidden demo string "${demoStr}" must not exist in production portalData.js`,
    )
  }
})

test('Phase 3 & 7: Empty database collections produce honest zero metrics across analytics', () => {
  const infraMetrics = calculateInfrastructureMetrics([])
  assert.strictEqual(infraMetrics.total, 0)
  assert.strictEqual(infraMetrics.criticalCount, 0)
  assert.strictEqual(infraMetrics.assessedCount, 0)
  assert.strictEqual(infraMetrics.coverageRate, 0)
  assert.deepStrictEqual(infraMetrics.byRisk, { Critical: 0, High: 0, Medium: 0, Low: 0 })

  const projectMetrics = calculateProjectMetrics([])
  assert.strictEqual(projectMetrics.total, 0)
  assert.strictEqual(projectMetrics.activeCount, 0)
  assert.strictEqual(projectMetrics.delayedCount, 0)
  assert.strictEqual(projectMetrics.completedCount, 0)

  const surveyMetrics = calculateSurveyMetrics([], [])
  assert.strictEqual(surveyMetrics.totalAssignments, 0)
  assert.strictEqual(surveyMetrics.pendingAssignments, 0)
  assert.strictEqual(surveyMetrics.activeAssignments, 0)
  assert.strictEqual(surveyMetrics.totalSurveys, 0)
  assert.strictEqual(surveyMetrics.submittedSurveys, 0)

  const assessmentMetrics = calculateAssessmentMetrics([])
  assert.strictEqual(assessmentMetrics.totalAssessments, 0)
  assert.strictEqual(assessmentMetrics.safetyRemarksCount, 0)
  assert.strictEqual(assessmentMetrics.totalFeasibility, 0)
  assert.strictEqual(assessmentMetrics.totalRemarks, 0)

  const departmentMetrics = calculateDepartmentMetrics([], { assets: [], projects: [], assignments: [] })
  assert.strictEqual(departmentMetrics.totalDepartments, 0)
  assert.strictEqual(departmentMetrics.activeDepartments, 0)
})

test('Phase 3 & 7: calculatePortalDashboardStats does not inject artificial fallback numbers for empty states', () => {
  const emptyContext = {
    assets: [],
    projects: [],
    assignments: [],
    surveys: [],
    assessments: [],
    departments: [],
    platformUsers: [],
    user: { uid: 'test-user', displayName: 'Current Engineer' },
  }

  // Engineer role
  const engineerDashboard = calculatePortalDashboardStats('engineer', emptyContext)
  const engineerStatsMap = Object.fromEntries(engineerDashboard.stats.map(([k, v]) => [k, v]))
  assert.strictEqual(engineerStatsMap['Assigned projects'], '0', 'Engineer projects must be 0')
  assert.strictEqual(engineerStatsMap['Assessment tasks'], '0', 'Assessment tasks must not fall back to 18')
  assert.strictEqual(engineerStatsMap['Pending assessments'], '0', 'Pending assessments must not fall back to 4')
  assert.strictEqual(engineerStatsMap['Completed assessments'], '0', 'Completed assessments must not fall back to 12')
  assert.strictEqual(engineerStatsMap['Surveys to review'], '0', 'Surveys to review must be 0')

  // Surveyor role
  const surveyorDashboard = calculatePortalDashboardStats('surveyor', emptyContext)
  const surveyorStatsMap = Object.fromEntries(surveyorDashboard.stats.map(([k, v]) => [k, v]))
  assert.strictEqual(surveyorStatsMap['Assigned surveys'], '0', 'Assigned surveys must be 0')
  assert.strictEqual(surveyorStatsMap['Pending surveys'], '0', 'Pending surveys must be 0')
  assert.strictEqual(surveyorStatsMap['Due today'], '0', 'Due today must not fall back to 1')

  // Department role
  const deptDashboard = calculatePortalDashboardStats('department', emptyContext)
  const deptStatsMap = Object.fromEntries(deptDashboard.stats.map(([k, v]) => [k, v]))
  assert.strictEqual(deptStatsMap['Infrastructure assets'], '0', 'Dept assets must be 0')
  assert.strictEqual(deptStatsMap['Active projects'], '0', 'Dept projects must be 0')

  // Super Admin role
  const adminDashboard = calculatePortalDashboardStats('super-admin', emptyContext)
  const adminStatsMap = Object.fromEntries(adminDashboard.stats.map(([k, v]) => [k, v]))
  assert.strictEqual(adminStatsMap['Registered users'], '0', 'User count must not fall back to 1')
  assert.strictEqual(adminStatsMap['Total assets'], '0', 'Admin assets must be 0')
})

test('Phase 3 & 7: GIS spatial calculations produce clean empty state with zero markers on empty data', () => {
  const spatial = calculateSpatialInsights([], [], [])
  assert.strictEqual(spatial.totalAssets, 0, 'Total assets must be 0')
  assert.strictEqual(spatial.totalWithCoordinates, 0, 'Total with coordinates must be 0')
  assert.deepStrictEqual(spatial.byArea, {}, 'Area breakdown must be empty')
  assert.strictEqual(spatial.criticalLocations.length, 0, 'Critical locations must be 0')

  const filtered = filterInfrastructure([], { area: 'All', type: 'All', risk: 'All' })
  assert.deepStrictEqual(filtered, [], 'Filtered assets must be empty')
})

test('Phase 6: Automated test fixtures remain isolated and functional', () => {
  assert.strictEqual(fixtureInfraRows.length, 8, 'Isolated test fixture must contain 8 assets for deduplication tests')
  assert.strictEqual(fixtureProjectRows.length, 5, 'Isolated test fixture must contain 5 projects for tests')
  assert.ok(fixtureInfraRows.some((a) => a.id === 'MH-P-10482'), 'Test fixture preserves MH-P-10482 for unit tests')
})
