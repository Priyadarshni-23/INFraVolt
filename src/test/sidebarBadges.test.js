import test from 'node:test'
import assert from 'node:assert/strict'
import {
  countPendingSurveyReviews,
  countPendingUserApprovals,
  countCriticalInterventions,
  countPendingSurveyorAssignments,
  getSidebarBadgeCount,
} from '../utils/sidebarBadges.js'

test('1. Empty surveys → no Survey Reviews badge (returns 0)', () => {
  const result = countPendingSurveyReviews([], { uid: 'eng-101' })
  assert.equal(result, 0)

  const badge = getSidebarBadgeCount({
    role: 'engineer',
    slug: 'surveys',
    surveys: [],
    user: { uid: 'eng-101' },
  })
  assert.equal(badge, 0)
})

test('2. Zero pending reviews → badge hidden (returns 0)', () => {
  const surveys = [
    { id: 'SVY-1', status: 'Approved', assetId: 'AST-1' },
    { id: 'SVY-2', status: 'Revision Requested', assetId: 'AST-2' },
    { id: 'SVY-3', status: 'Completed', assetId: 'AST-3' },
    { id: 'SVY-4', status: 'Signed Off', assetId: 'AST-4' },
  ]
  const count = countPendingSurveyReviews(surveys, { uid: 'eng-101' })
  assert.equal(count, 0)

  const badge = getSidebarBadgeCount({
    role: 'engineer',
    slug: 'surveys',
    surveys,
    user: { uid: 'eng-101' },
  })
  assert.equal(badge, 0)
})

test('3. One pending survey → badge displays 1', () => {
  const surveys = [
    { id: 'SVY-1', status: 'Submitted', assetId: 'AST-101', assignedByUid: 'eng-101' },
    { id: 'SVY-2', status: 'Approved', assetId: 'AST-102', assignedByUid: 'eng-101' },
  ]
  const count = countPendingSurveyReviews(surveys, { uid: 'eng-101' })
  assert.equal(count, 1)

  const badge = getSidebarBadgeCount({
    role: 'engineer',
    slug: 'surveys',
    surveys,
    user: { uid: 'eng-101' },
  })
  assert.equal(badge, 1)
})

test('4. Four genuinely pending surveys → badge displays 4', () => {
  const surveys = [
    { id: 'SVY-101', status: 'Submitted', assetId: 'AST-1' },
    { id: 'SVY-102', status: 'Submitted', assetId: 'AST-2' },
    { id: 'SVY-103', status: 'Under Review', assetId: 'AST-3' },
    { id: 'SVY-104', status: 'Pending Review', assetId: 'AST-4' },
    { id: 'SVY-105', status: 'Approved', assetId: 'AST-5' },
    { id: 'SVY-106', status: 'Draft', assetId: 'AST-6' },
  ]
  const count = countPendingSurveyReviews(surveys, { uid: 'eng-101' })
  assert.equal(count, 4)

  const badge = getSidebarBadgeCount({
    role: 'engineer',
    slug: 'surveys',
    surveys,
    user: { uid: 'eng-101' },
  })
  assert.equal(badge, 4)
})

test('5. Approved surveys → excluded from pending count', () => {
  const surveys = [
    { id: 'SVY-201', status: 'Approved', assetId: 'AST-201' },
    { id: 'SVY-202', status: 'approved', assetId: 'AST-202' },
    { id: 'SVY-203', status: 'Signed Off', assetId: 'AST-203' },
    { id: 'SVY-204', status: 'Completed', assetId: 'AST-204' },
  ]
  assert.equal(countPendingSurveyReviews(surveys, { uid: 'eng-101' }), 0)
})

test('6. Draft surveys → excluded from pending count', () => {
  const surveys = [
    { id: 'SVY-301', status: 'Draft', assetId: 'AST-301' },
    { id: 'SVY-302', status: 'draft', assetId: 'AST-302' },
  ]
  assert.equal(countPendingSurveyReviews(surveys, { uid: 'eng-101' }), 0)
})

test('7. Duplicate survey records → counted only once', () => {
  const surveys = [
    { id: 'SVY-401', status: 'Submitted', assetId: 'AST-401' },
    { id: 'SVY-401', status: 'Submitted', assetId: 'AST-401' }, // Duplicate by id
    { surveyId: 'SVY-402', status: 'Submitted', assetId: 'AST-402' },
    { id: 'SVY-402', status: 'Submitted', assetId: 'AST-402' }, // Duplicate by surveyId/id
  ]
  const count = countPendingSurveyReviews(surveys, { uid: 'eng-101' })
  assert.equal(count, 2)
})

test('8. Survey review action → badge updates correctly in real time', () => {
  const initialSurveys = [
    { id: 'SVY-501', status: 'Submitted', assetId: 'AST-501' },
    { id: 'SVY-502', status: 'Submitted', assetId: 'AST-502' },
  ]
  assert.equal(countPendingSurveyReviews(initialSurveys, { uid: 'eng-101' }), 2)

  // Simulate engineer approving SVY-501
  const updatedSurveys = initialSurveys.map((s) => (s.id === 'SVY-501' ? { ...s, status: 'Approved' } : s))
  assert.equal(countPendingSurveyReviews(updatedSurveys, { uid: 'eng-101' }), 1)

  // Simulate engineer requesting revision on SVY-502
  const finalSurveys = updatedSurveys.map((s) => (s.id === 'SVY-502' ? { ...s, status: 'Revision Requested' } : s))
  assert.equal(countPendingSurveyReviews(finalSurveys, { uid: 'eng-101' }), 0)
})

test('9. Firebase collection empty → no badge displayed', () => {
  const emptyParams = {
    role: 'engineer',
    slug: 'surveys',
    surveys: [],
    user: { uid: 'eng-101' },
    assignments: [],
    projects: [],
    realtimeUsers: [],
    canonicalAssets: [],
    overrides: {},
  }
  assert.equal(getSidebarBadgeCount(emptyParams), 0)
})

test('10. Firebase unavailable → no fabricated badge displayed', () => {
  assert.equal(countPendingSurveyReviews(null, { uid: 'eng-101' }), 0)
  assert.equal(countPendingSurveyReviews(undefined, { uid: 'eng-101' }), 0)
  assert.equal(countPendingUserApprovals(null), 0)
  assert.equal(countCriticalInterventions(null), 0)
  assert.equal(countPendingSurveyorAssignments(null), 0)

  // Static fallback or demo flagged items are rejected
  const staticItems = [
    { id: 'SVY-STATIC-1', status: 'Submitted', isStaticFallback: true },
    { id: 'SVY-STATIC-2', status: 'Submitted', isDemo: true },
  ]
  assert.equal(countPendingSurveyReviews(staticItems, { uid: 'eng-101' }), 0)
})

test('11. Engineer role sees only authorized review counts', () => {
  const assignments = [
    { id: 'ASG-1', assignedByUid: 'eng-alpha', surveyorUid: 'surv-1' },
    { id: 'ASG-2', assignedByUid: 'eng-beta', surveyorUid: 'surv-2' },
  ]

  const surveys = [
    // Assigned by Engineer Alpha
    { id: 'SVY-A1', status: 'Submitted', assignmentId: 'ASG-1', assignedByUid: 'eng-alpha' },
    // Assigned by Engineer Beta
    { id: 'SVY-B1', status: 'Submitted', assignmentId: 'ASG-2', assignedByUid: 'eng-beta' },
    // Assigned via assignment ASG-1
    { id: 'SVY-A2', status: 'Submitted', assignmentId: 'ASG-1' },
    // General unassigned review
    { id: 'SVY-GEN', status: 'Submitted' },
  ]

  const engineerAlpha = { uid: 'eng-alpha', displayName: 'Engineer Alpha' }
  const engineerBeta = { uid: 'eng-beta', displayName: 'Engineer Beta' }

  // Engineer Alpha sees SVY-A1, SVY-A2 (via ASG-1), and SVY-GEN, but NOT SVY-B1
  const countAlpha = countPendingSurveyReviews(surveys, engineerAlpha, assignments)
  assert.equal(countAlpha, 3)

  // Engineer Beta sees SVY-B1 and SVY-GEN, but NOT SVY-A1 or SVY-A2
  const countBeta = countPendingSurveyReviews(surveys, engineerBeta, assignments)
  assert.equal(countBeta, 2)
})

test('12. Other portal sidebar badges are verified for zero-count behavior', () => {
  // Super Admin: approvals badge
  assert.equal(countPendingUserApprovals([]), 0)
  assert.equal(
    countPendingUserApprovals([
      { uid: 'u1', status: 'Active' },
      { uid: 'u2', status: 'Rejected' },
    ]),
    0,
  )
  assert.equal(
    countPendingUserApprovals([
      { uid: 'u1', status: 'Pending' },
      { uid: 'u2', status: 'Active' },
    ]),
    1,
  )

  // Electricity Department: priority-engine badge
  assert.equal(countCriticalInterventions([]), 0)
  assert.equal(
    countCriticalInterventions([
      { assetId: 'a1', risk: 'Low', condition: 'Good', priorityScore: 20 },
      { assetId: 'a2', risk: 'Medium', condition: 'Fair', priorityScore: 50 },
    ]),
    0,
  )
  assert.equal(
    countCriticalInterventions([
      { assetId: 'a1', risk: 'Critical', condition: 'Critical', priorityScore: 95 },
      { assetId: 'a2', risk: 'Low', condition: 'Good', priorityScore: 20 },
    ]),
    1,
  )

  // Field Surveyor: assignments badge
  assert.equal(countPendingSurveyorAssignments([], { uid: 'surv-1' }), 0)
  assert.equal(
    countPendingSurveyorAssignments(
      [
        { id: 'asg-1', surveyorUid: 'surv-1', status: 'Completed' },
        { id: 'asg-2', surveyorUid: 'surv-1', status: 'Approved' },
      ],
      { uid: 'surv-1' },
    ),
    0,
  )
  assert.equal(
    countPendingSurveyorAssignments(
      [
        { id: 'asg-1', surveyorUid: 'surv-1', status: 'Assigned' },
        { id: 'asg-2', surveyorUid: 'surv-1', status: 'In progress' },
        { id: 'asg-3', surveyorUid: 'surv-2', status: 'Assigned' }, // Different surveyor
      ],
      { uid: 'surv-1' },
    ),
    2,
  )

  // Modules without badges across all portals return 0
  const unbadgedSlugs = [
    ['super-admin', 'dashboard'],
    ['super-admin', 'departments'],
    ['super-admin', 'users'],
    ['super-admin', 'infrastructure'],
    ['super-admin', 'projects'],
    ['super-admin', 'audit'],
    ['super-admin', 'settings'],
    ['department', 'dashboard'],
    ['department', 'gis-map'],
    ['department', 'cost-estimator'],
    ['department', 'reports'],
    ['department', 'projects'],
    ['department', 'engineers'],
    ['engineer', 'dashboard'],
    ['engineer', 'surveyors'],
    ['engineer', 'feasibility'],
    ['engineer', 'projects'],
    ['engineer', 'settings'],
    ['surveyor', 'dashboard'],
    ['surveyor', 'history'],
    ['surveyor', 'settings'],
  ]

  for (const [portalRole, navSlug] of unbadgedSlugs) {
    const badge = getSidebarBadgeCount({
      role: portalRole,
      slug: navSlug,
      surveys: [{ id: 's1', status: 'Submitted' }],
      realtimeUsers: [{ uid: 'u1', status: 'Pending' }],
      canonicalAssets: [{ assetId: 'a1', risk: 'Critical' }],
    })
    assert.equal(badge, 0, `Module ${navSlug} in ${portalRole} must never show a badge`)
  }
})
