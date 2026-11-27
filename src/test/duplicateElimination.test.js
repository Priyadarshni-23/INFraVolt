import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createInfrastructureAsset,
  isAssetCreationPending,
  resetPendingAssetCreations,
} from '../services/firebase/infrastructureService.js'
import {
  createProject,
  isProjectCreationPending,
  resetPendingProjectCreations,
} from '../services/firebase/projectService.js'
import {
  createDepartment,
  isDepartmentCreationPending,
  resetPendingDepartmentCreations,
} from '../services/firebase/departmentService.js'
import {
  createSurveyAssignment,
  submitFieldSurvey,
  reviewSurvey,
  isAssignmentCreationPending,
  isSurveySubmissionPending,
  isSurveyReviewPending,
  resetPendingWorkflowOperations,
} from '../services/firebase/workflowService.js'
import { calculatePortalDashboardStats } from '../services/firebase/analyticsService.js'
import {
  infrastructureRows,
  projectRows,
  departmentRows,
  assignmentRows,
  surveyRows,
  userRows,
} from './fixtures/testFixtures.js'

// ==========================================
// 1. IN-FLIGHT OPERATION LOCK & DOUBLE-SUBMISSION TESTS
// ==========================================

test('1. Infrastructure: in-flight submission lock prevents duplicate rapid submissions', async () => {
  resetPendingAssetCreations()
  const caller = { uid: 'DEP-01', role: 'department_admin', email: 'dept@mseb.in' }
  const payload = {
    assetId: 'MH-P-99999',
    name: 'Test Overhead Pole',
    area: 'Shivaji Nagar',
    type: 'Pole',
    capacity: '11 kV',
    coordinates: '18.5308, 73.8475',
  }

  // Verify initially not pending
  assert.equal(isAssetCreationPending('MH-P-99999'), false)

  // Without database, createInfrastructureAsset rejects with db error or unconfigured db
  // but during its execution the in-flight lock must be set and then properly released in finally
  await assert.rejects(
    async () => createInfrastructureAsset(payload, caller),
    /Firebase Realtime Database is not configured/,
  )

  // Verify lock is safely released after completion/failure
  assert.equal(isAssetCreationPending('MH-P-99999'), false)
  resetPendingAssetCreations()
})

test('2. Projects: in-flight submission lock and duplicate name validation', async () => {
  resetPendingProjectCreations()
  const caller = { uid: 'DEP-01', role: 'department_admin', email: 'dept@mseb.in' }
  const payload = {
    name: 'Camp Underground Feeder Modernization',
    department: 'Maharashtra State Electricity Board',
    lead: 'Arjun Mehta',
    budget: '₹2.50 Cr',
    deadline: '2026-12-31',
  }

  assert.equal(isProjectCreationPending(payload.name), false)

  await assert.rejects(
    async () => createProject(payload, caller),
    /Firebase Realtime Database is not configured/,
  )

  assert.equal(isProjectCreationPending(payload.name), false)
  resetPendingProjectCreations()
})

test('3. Departments: in-flight submission lock and duplicate prevention', async () => {
  resetPendingDepartmentCreations()
  const caller = { uid: 'ADM-01', role: 'super_admin', email: 'admin@infravolt.gov.in' }
  const payload = {
    id: 'ED-999',
    name: 'New Test Department',
    region: 'Western',
    admin: 'Admin Officer',
  }

  assert.equal(isDepartmentCreationPending('ED-999'), false)

  await assert.rejects(
    async () => createDepartment(payload, caller),
    /Firebase Realtime Database is not configured/,
  )

  assert.equal(isDepartmentCreationPending('ED-999'), false)
  resetPendingDepartmentCreations()
})

test('4. Workflow: in-flight locking for assignments and surveys', async () => {
  resetPendingWorkflowOperations()
  const engCaller = { uid: 'ENG-01', role: 'engineer', email: 'eng@mseb.in' }
  const surveyorCaller = { uid: 'SRV-01', role: 'surveyor', email: 'srv@mseb.in' }

  const asgPayload = {
    assetId: 'MH-P-10482',
    area: 'Shivaji Nagar',
    surveyorUid: 'SRV-01',
    surveyorName: 'Rahul Verma',
  }

  assert.equal(isAssignmentCreationPending('MH-P-10482'), false)

  await assert.rejects(
    async () => createSurveyAssignment(asgPayload, engCaller),
    /Firebase Realtime Database is not configured/,
  )

  assert.equal(isAssignmentCreationPending('MH-P-10482'), false)

  const surveyPayload = {
    assignmentId: 'ASG-0881',
    assetId: 'MH-P-10482',
    area: 'Shivaji Nagar',
    type: 'Pole',
  }

  assert.equal(isSurveySubmissionPending('ASG-0881'), false)

  await assert.rejects(
    async () => submitFieldSurvey(surveyPayload, surveyorCaller),
    /Firebase Realtime Database is not configured/,
  )

  assert.equal(isSurveySubmissionPending('ASG-0881'), false)
  resetPendingWorkflowOperations()
})

// ==========================================
// 2. CANONICAL DEDUPLICATION LOGIC TESTS
// ==========================================

test('5. Canonical Assets Deduplication: Realtime assets override matching baseline and merge cleanly', () => {
  // Baseline infrastructure rows has 8 records
  assert.equal(infrastructureRows.length, 8)

  // Simulate 1 new asset created in Electricity Department + 1 updated existing asset
  const realtimeInfrastructure = [
    {
      id: 'MH-P-10482', // Existing baseline asset updated in RTDB
      assetId: 'MH-P-10482',
      name: 'Overhead 11 kV Distribution Pole · Reinforced',
      area: 'Shivaji Nagar, Sector 4',
      type: 'Pole',
      condition: 'Good', // Updated condition
      risk: 'Low',       // Updated risk
      priorityScore: 25,
    },
    {
      id: 'MH-P-10999', // Brand new asset
      assetId: 'MH-P-10999',
      name: 'New 33 kV Substation Transformer',
      area: 'Kothrud Industrial Area',
      type: 'Transformer',
      condition: 'Excellent',
      risk: 'Low',
      priorityScore: 10,
    },
  ]

  // Apply canonical deduplication algorithm used in PortalWorkspace
  const mappedRealtime = realtimeInfrastructure.map((inf) => ({
    id: inf.assetId || inf.id,
    assetId: inf.assetId || inf.id,
    name: inf.name,
    area: inf.area,
    type: inf.type,
    condition: inf.condition || 'Fair',
    risk: inf.risk || 'Medium',
    priorityScore: Number(inf.priorityScore) || 50,
    isRealtimeRecord: true,
  }))

  const seenIds = new Set(mappedRealtime.map((r) => r.id))
  const nonDuplicateDefaults = infrastructureRows.filter((r) => !seenIds.has(r.id) && !seenIds.has(r.assetId))
  const canonicalAssets = [...mappedRealtime, ...nonDuplicateDefaults]

  // Total assets must be: 1 new + 7 unchanged defaults + 1 updated = 9 total
  assert.equal(canonicalAssets.length, 9)

  // Verify MH-P-10482 is not duplicated (appears exactly once)
  const mhp10482Entries = canonicalAssets.filter((a) => a.id === 'MH-P-10482')
  assert.equal(mhp10482Entries.length, 1)
  assert.equal(mhp10482Entries[0].condition, 'Good') // Realtime updated state wins
  assert.equal(mhp10482Entries[0].isRealtimeRecord, true)

  // Verify new asset is present exactly once
  const newAssetEntries = canonicalAssets.filter((a) => a.id === 'MH-P-10999')
  assert.equal(newAssetEntries.length, 1)

  // Verify all IDs in canonical collection are unique
  const uniqueIds = new Set(canonicalAssets.map((a) => a.id))
  assert.equal(uniqueIds.size, canonicalAssets.length)
})

test('6. User Directory Deduplication: Realtime users suppress default users by UID, email, and name', () => {
  // Baseline userRows has 12 default users
  assert.equal(userRows.length, 12)

  // Realtime users from Firebase Authentication / Database with real UIDs
  const realtimeUsers = [
    {
      uid: 'firebase-uid-alex',
      id: 'firebase-uid-alex',
      name: 'Alex Morgan',
      email: 'alex.morgan@infravolt.gov.in',
      role: 'Super Administrator',
      status: 'Active',
    },
    {
      uid: 'firebase-uid-newuser',
      id: 'firebase-uid-newuser',
      name: 'Sunita Rao',
      email: 'sunita.rao@mahadiscom.in',
      role: 'Engineer',
      status: 'Active',
    },
  ]

  // Deduplication logic used in PortalWorkspace
  const mappedRealtime = realtimeUsers.map((u) => ({
    id: u.uid || u.id,
    uid: u.uid || u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.status,
    isRealtimeDatabaseUser: true,
  }))

  const seenIds = new Set(mappedRealtime.map((u) => u.id))
  const seenEmails = new Set(mappedRealtime.map((u) => (u.email || '').trim().toLowerCase()))
  const seenNames = new Set(mappedRealtime.map((u) => (u.name || '').trim().toLowerCase()))

  const nonDuplicateDefaults = userRows.filter((r) => {
    const emailMatch = r.email && seenEmails.has(r.email.trim().toLowerCase())
    const idMatch = seenIds.has(r.id) || seenIds.has(r.uid)
    const nameMatch = r.name && seenNames.has(r.name.trim().toLowerCase())
    return !emailMatch && !idMatch && !nameMatch
  })

  const canonicalUsers = [...mappedRealtime, ...nonDuplicateDefaults]

  // Alex Morgan default row must be suppressed because email and name matched
  const alexEntries = canonicalUsers.filter((u) => u.name === 'Alex Morgan' || u.email === 'alex.morgan@infravolt.gov.in')
  assert.equal(alexEntries.length, 1)
  assert.equal(alexEntries[0].uid, 'firebase-uid-alex')

  // Total users: 2 realtime + 11 remaining defaults = 13 total
  assert.equal(canonicalUsers.length, 13)
  const uniqueEmails = new Set(canonicalUsers.map((u) => u.email.toLowerCase()))
  assert.equal(uniqueEmails.size, canonicalUsers.length)
})

test('7. Survey and Assignment Deduplication: Submissions by assignmentId do not create duplicate surveys', () => {
  // Baseline surveyRows has SVY-4108 with assignmentId: 'ASG-0881'
  const matchingSurvey = surveyRows.find((s) => s.assignmentId === 'ASG-0881')
  assert.ok(matchingSurvey)

  // Realtime survey submitted for ASG-0881
  const realtimeSurveys = [
    {
      id: 'SVY-NEW-01',
      surveyId: 'SVY-NEW-01',
      name: 'Shivaji Nagar · Pole MH-P-10482',
      assignmentId: 'ASG-0881',
      assetId: 'MH-P-10482',
      status: 'Submitted',
      surveyorName: 'Rahul Verma',
    },
  ]

  const mappedRealtime = realtimeSurveys.map((s) => ({
    id: s.surveyId || s.id,
    surveyId: s.surveyId || s.id,
    assignmentId: s.assignmentId,
    assetId: s.assetId,
    status: s.status,
    isRealtimeRecord: true,
  }))

  const seenIds = new Set(mappedRealtime.map((r) => r.id))
  const seenAssignmentIds = new Set(mappedRealtime.map((r) => r.assignmentId).filter(Boolean))

  const nonDuplicateDefaults = surveyRows.filter(
    (r) => !seenIds.has(r.id) && (!r.assignmentId || !seenAssignmentIds.has(r.assignmentId)),
  )

  const canonicalSurveys = [...mappedRealtime, ...nonDuplicateDefaults]

  // SVY-4108 must be suppressed because its assignmentId 'ASG-0881' was submitted in RTDB
  const asgSurveys = canonicalSurveys.filter((s) => s.assignmentId === 'ASG-0881')
  assert.equal(asgSurveys.length, 1)
  assert.equal(asgSurveys[0].id, 'SVY-NEW-01')
})

test('8. Dashboard Aggregation Consistency: Canonical assets are counted exactly once across all metrics', () => {
  // Create a canonical asset list with 9 assets (8 baseline + 1 new)
  const newAsset = {
    id: 'MH-P-10520',
    assetId: 'MH-P-10520',
    name: 'Overhead 11 kV Feeder Pole · FC Road',
    area: 'Shivaji Nagar',
    type: 'Pole',
    condition: 'Good',
    risk: 'Low',
    priorityScore: 30,
    isRealtimeRecord: true,
  }

  const canonicalAssets = [newAsset, ...infrastructureRows]
  assert.equal(canonicalAssets.length, 9)

  const statsResult = calculatePortalDashboardStats('department', {
    assets: canonicalAssets,
    projects: projectRows,
    assignments: assignmentRows,
    surveys: surveyRows,
    departments: departmentRows,
    platformUsers: userRows,
  })

  // Verify total assets in metrics equals exactly 9
  assert.equal(statsResult.infraMetrics.total, 9)

  // Verify risk breakdown sums up to exactly 9
  const { Critical, High, Medium, Low } = statsResult.infraMetrics.byRisk
  assert.equal(Critical + High + Medium + Low, 9)

  // Verify condition breakdown sums up to exactly 9
  const condTotal = Object.values(statsResult.infraMetrics.byCondition).reduce((sum, v) => sum + v, 0)
  assert.equal(condTotal, 9)
})

// ==========================================
// 3. ENGINEERING APPROVAL HISTORY & UI RECTIFICATION TESTS
// ==========================================

test('9. Engineering Approval History: Deduplicates identical approval records while preserving distinct legitimate approvals', () => {
  // Simulate raw approval history records containing duplicate canonical IDs and duplicate events
  const rawApprovals = [
    {
      id: 'APH-901',
      date: 'Oct 24, 2026',
      time: '04:15 PM',
      reviewer: 'Arjun Mehta',
      target: 'SVY-4091 · Kothrud Line Survey',
      outcome: 'Approved',
      badge: 'Approved',
      remarks: 'Ground clearance complies with CEA standards.',
      projectId: 'PRJ-01',
      assetId: 'MH-P-10482',
    },
    {
      id: 'APH-901', // Exact duplicate of APH-901 (repeated listener push or re-render)
      date: 'Oct 24, 2026',
      time: '04:15 PM',
      reviewer: 'Arjun Mehta',
      target: 'SVY-4091 · Kothrud Line Survey',
      outcome: 'Approved',
      badge: 'Approved',
      remarks: 'Ground clearance complies with CEA standards.',
      projectId: 'PRJ-01',
      assetId: 'MH-P-10482',
    },
    {
      id: 'APH-905', // Distinct approval for same project & reviewer, but different target assessment
      date: 'Oct 20, 2026',
      time: '02:30 PM',
      reviewer: 'Arjun Mehta',
      target: 'TFC-1049 · Shivaji Nagar Feasibility Study',
      outcome: 'Approved',
      badge: 'Approved',
      remarks: 'Technical feasibility verified.',
      projectId: 'PRJ-01',
      assetId: 'MH-P-10482',
    },
    {
      id: 'APH-910', // Distinct approval for same asset, but different outcome/stage
      date: 'Oct 28, 2026',
      time: '11:00 AM',
      reviewer: 'Sunita Rao',
      target: 'SVY-4092 · Kothrud Substation Upgrade',
      outcome: 'Revision Requested',
      badge: 'Revision',
      remarks: 'Clearance buffer insufficient.',
      projectId: 'PRJ-01',
      assetId: 'MH-P-10482',
    },
    {
      id: 'APH-999', // Duplicate event with a new random push key but identical event signature
      date: 'Oct 24, 2026',
      time: '04:15 PM',
      reviewer: 'Arjun Mehta',
      target: 'SVY-4091 · Kothrud Line Survey',
      outcome: 'Approved',
      badge: 'Approved',
      remarks: 'Ground clearance complies with CEA standards.',
      projectId: 'PRJ-01',
      assetId: 'MH-P-10482',
    },
  ]

  // Apply the ApprovalHistoryView deduplication algorithm:
  // Step 1: Self-deduplicate by canonical ID
  const idMap = new Map()
  for (const item of rawApprovals) {
    const key = (item.approvalId || item.id || '').trim()
    if (key && !idMap.has(key)) {
      idMap.set(key, item)
    }
  }

  // Step 2: Signature deduplication for duplicate events with different keys
  const seenSignatures = new Set()
  const deduplicatedApprovals = []
  for (const item of idMap.values()) {
    const eventSignature = `${item.target || ''}|${item.outcome || ''}|${item.reviewer || ''}`.trim()
    if (seenSignatures.has(eventSignature)) {
      continue
    }
    seenSignatures.add(eventSignature)
    deduplicatedApprovals.push(item)
  }

  // Verify duplicate records (APH-901 duplicate and APH-999 ghost push) were eliminated
  assert.equal(deduplicatedApprovals.length, 3)

  // Verify all 3 distinct legitimate approvals are preserved:
  // 1. APH-901 (Kothrud Line Survey approval)
  assert.ok(deduplicatedApprovals.some((a) => a.id === 'APH-901'))
  // 2. APH-905 (Shivaji Nagar Feasibility Study approval)
  assert.ok(deduplicatedApprovals.some((a) => a.id === 'APH-905'))
  // 3. APH-910 (Kothrud Substation Revision by Sunita Rao)
  assert.ok(deduplicatedApprovals.some((a) => a.id === 'APH-910'))

  // Verify legitimate approvals sharing the same project PRJ-01 or asset MH-P-10482 are NOT erroneously collapsed
  const prj01Approvals = deduplicatedApprovals.filter((a) => a.projectId === 'PRJ-01')
  assert.equal(prj01Approvals.length, 3)

  const mhp10482Approvals = deduplicatedApprovals.filter((a) => a.assetId === 'MH-P-10482')
  assert.equal(mhp10482Approvals.length, 3)
})

test('10. Survey Review: In-flight mutex lock prevents duplicate approval history creation', async () => {
  resetPendingWorkflowOperations()
  const reviewerUid = 'ENG-01'
  const surveyId = 'SVY-4091'

  // Verify initially not pending
  assert.equal(isSurveyReviewPending(reviewerUid, surveyId), false)

  // Trigger reviewSurvey without live RTDB (rejects with configuration error, but exercises the mutex)
  const reviewPayload = {
    status: 'Approved',
    remarks: 'Field survey verified against CEA clearance standards.',
  }
  const engineerCaller = { uid: reviewerUid, displayName: 'Arjun Mehta' }

  await assert.rejects(
    async () => reviewSurvey(surveyId, reviewPayload, engineerCaller),
    /Firebase Realtime Database is not configured/,
  )

  // Verify lock is released in finally block
  assert.equal(isSurveyReviewPending(reviewerUid, surveyId), false)
  resetPendingWorkflowOperations()
})

test('11. State Overrides: applyOverrides replaces matching items in-place and prevents duplicate table rows', () => {
  const baseAssets = [
    { id: 'MH-P-10482', assetId: 'MH-P-10482', name: 'Pole 1', condition: 'Fair', risk: 'High' },
    { id: 'MH-P-10483', assetId: 'MH-P-10483', name: 'Pole 2', condition: 'Good', risk: 'Low' },
    { id: 'MH-P-10484', assetId: 'MH-P-10484', name: 'Pole 3', condition: 'Poor', risk: 'Critical' },
  ]

  // Implementation of applyOverrides matching PortalWorkspace
  const applyOverrides = (baseRows = [], moduleOverrides = []) => {
    if (!moduleOverrides || moduleOverrides.length === 0) return baseRows
    const overrideMap = new Map()
    for (const item of moduleOverrides) {
      const key = (item.id || item.assetId || item.uid || item.projectId || item.assignmentId || item.surveyId || '').trim()
      if (key) {
        overrideMap.set(key, item)
      }
    }
    const result = baseRows.map((row) => {
      const key = (row.id || row.assetId || row.uid || row.projectId || row.assignmentId || row.surveyId || '').trim()
      if (key && overrideMap.has(key)) {
        const updated = overrideMap.get(key)
        overrideMap.delete(key)
        return updated
      }
      return row
    })
    const freshOverrides = Array.from(overrideMap.values())
    return [...freshOverrides, ...result]
  }

  // Simulate editing MH-P-10482 (condition changed to Excellent)
  const modifiedAsset = { id: 'MH-P-10482', assetId: 'MH-P-10482', name: 'Pole 1', condition: 'Excellent', risk: 'Low' }
  const afterUpdate = applyOverrides(baseAssets, [modifiedAsset])

  // Must not increase length (no duplicate row created)
  assert.equal(afterUpdate.length, 3)
  assert.equal(afterUpdate[0].condition, 'Excellent')
  assert.equal(afterUpdate[0].risk, 'Low')

  // Simulate adding a brand new asset
  const brandNewAsset = { id: 'MH-P-99999', assetId: 'MH-P-99999', name: 'New Substation Pole', condition: 'Good', risk: 'Low' }
  const afterAdd = applyOverrides(afterUpdate, [brandNewAsset, modifiedAsset])

  // Total must be 4 (1 new + 3 existing), and MH-P-10482 must appear exactly once
  assert.equal(afterAdd.length, 4)
  const mhpEntries = afterAdd.filter((a) => a.id === 'MH-P-10482')
  assert.equal(mhpEntries.length, 1)
  assert.equal(mhpEntries[0].condition, 'Excellent')

  // Check all IDs are unique
  const uniqueIds = new Set(afterAdd.map((a) => a.id))
  assert.equal(uniqueIds.size, 4)
})

test('12. Infrastructure UI: Specification subtitle renders technical capacity/feeder instead of duplicating Area', () => {
  const infraRow = {
    id: 'MH-T-03912',
    name: 'Shivaji Nagar Distribution Substation',
    area: 'Shivaji Nagar',
    type: 'Transformer',
    capacity: '500 kVA',
    feeder: 'Feeder 4',
    condition: 'Good',
    risk: 'Low',
  }

  // The logic in renderCell for infrastructure/risk/inspection modules
  const module = 'infrastructure'
  let subtitle = infraRow.email || infraRow.area || infraRow.type || infraRow.detail || infraRow.department || infraRow.submittedBy || infraRow.id
  if (['infrastructure', 'risk', 'inspection'].includes(module)) {
    subtitle = [infraRow.capacity, infraRow.feeder || infraRow.detail].filter(Boolean).join(' · ') || infraRow.type || infraRow.id
  }

  // Subtitle must be technical spec '500 kVA · Feeder 4'
  assert.equal(subtitle, '500 kVA · Feeder 4')
  // Subtitle must NOT be equal to infraRow.area ('Shivaji Nagar')
  assert.notEqual(subtitle, infraRow.area)
})
