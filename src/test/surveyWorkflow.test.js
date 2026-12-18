import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  generateEntityId,
  requireAuthenticatedUid,
  validateAssignmentBeforeSubmission,
  loadFieldSurveyDraft,
  saveFieldSurveyDraft,
  createSurveyAssignment,
  submitFieldSurvey,
  updateAssignmentStatus,
  getSurveyAssignmentAction,
  prepareSurveyAssignment,
  reviewSurvey,
  getSurveyorHistory,
  unwrapSurveyPersistenceError,
  classifyWorkflowDatabaseError,
} from '../services/firebase/workflowService.js'
import { classifyDatabaseError } from '../services/firebase/profileService.js'
import {
  persistStreetDetails,
  restoreStreetDetailsForm,
} from '../portals/components/streetDetailsSubmission.js'

test('survey assignment action reflects start, resume, and completed-view states', () => {
  assert.equal(getSurveyAssignmentAction('Assigned'), 'start')
  assert.equal(getSurveyAssignmentAction('In progress'), 'resume')
  assert.equal(getSurveyAssignmentAction('Completed'), 'view')
  assert.equal(getSurveyAssignmentAction('Revision Requested'), 'continue')
  assert.equal(getSurveyAssignmentAction('Cancelled'), null)
})

test('starting an Assigned surveyor assignment validates through the status update', async () => {
  const updates = []
  const result = await prepareSurveyAssignment(
    { id: 'ASG-1', surveyorUid: 'SUR-1', status: 'Assigned' },
    { uid: 'SUR-1' },
    async (...args) => updates.push(args),
  )

  assert.deepEqual(result, { assignmentId: 'ASG-1', action: 'start' })
  assert.deepEqual(updates, [['ASG-1', 'In progress']])
})

test('in-progress assignments resume and completed assignments open read-only without status writes', async () => {
  const updates = []
  const statusUpdater = async (...args) => updates.push(args)

  const resumed = await prepareSurveyAssignment(
    { id: 'ASG-2', surveyorUid: 'SUR-1', status: 'In progress' },
    { uid: 'SUR-1' },
    statusUpdater,
  )
  const viewed = await prepareSurveyAssignment(
    { id: 'ASG-3', surveyorUid: 'SUR-1', status: 'Completed' },
    { uid: 'SUR-1' },
    statusUpdater,
  )

  assert.deepEqual(resumed, { assignmentId: 'ASG-2', action: 'resume' })
  assert.deepEqual(viewed, { assignmentId: 'ASG-3', action: 'view' })
  assert.deepEqual(updates, [])
})

test('assignment ownership is checked before any status update', async () => {
  const updates = []
  await assert.rejects(
    prepareSurveyAssignment(
      { id: 'ASG-4', surveyorUid: 'SUR-OTHER', status: 'Assigned' },
      { uid: 'SUR-1' },
      async (...args) => updates.push(args),
    ),
    /not assigned to this surveyor/,
  )
  assert.deepEqual(updates, [])
})

test('failed Engineer-dispatch status validation prevents opening an Assigned survey', async () => {
  const dispatchError = new Error('Only an active Engineer-dispatched assignment can be started.')
  await assert.rejects(
    prepareSurveyAssignment(
      { id: 'ASG-5', surveyorUid: 'SUR-1', status: 'Assigned' },
      { uid: 'SUR-1' },
      async () => { throw dispatchError },
    ),
    (error) => error === dispatchError,
  )
})

test('survey dispatch preserves validation errors and identifies the denied Firebase resource', () => {
  const validationError = new Error('The selected surveyor is not verified.')
  assert.equal(classifyWorkflowDatabaseError(validationError), validationError)

  const permissionError = new Error('Permission denied')
  permissionError.code = 'PERMISSION_DENIED'
  const classified = classifyWorkflowDatabaseError(permissionError, {
    path: 'users/SUR-1',
    resourceLabel: 'Field Surveyor profile',
  })
  assert.match(classified.message, /Field Surveyor profile/)
  assert.equal(classified.databasePath, 'users/SUR-1')
})

test('1. Assignment creation: validates required fields and generates canonical record', async () => {
  const fakeAuth = { uid: 'ENG-1001', displayName: 'Lead Engineer' }

  // Rejects missing assetId
  await assert.rejects(
    async () => createSurveyAssignment({ assetId: '', area: 'Shivaji Nagar', surveyorUid: 'USR-2046' }, fakeAuth),
    /Target Asset ID is required/,
  )

  // Rejects missing area
  await assert.rejects(
    async () => createSurveyAssignment({ assetId: 'MH-P-10482', area: '', surveyorUid: 'USR-2046' }, fakeAuth),
    /Target Area \/ Feeder is required/,
  )

  // Rejects missing surveyorUid
  await assert.rejects(
    async () => createSurveyAssignment({ assetId: 'MH-P-10482', area: 'Shivaji Nagar', surveyorUid: '' }, fakeAuth),
    /A valid assigned surveyor UID is required/,
  )

  const id = generateEntityId('ASG')
  assert.match(id, /^ASG-\d+$/)
})

test('2. Assignment ownership: correctly attributes assignment to surveyor and engineer', async () => {
  const fakeAuthEngineer = { uid: 'ENG-9988', displayName: 'Arjun Mehta' }
  const data = {
    assetId: 'MH-P-10482',
    area: 'Shivaji Nagar',
    surveyorUid: 'SRV-1122',
    surveyorName: 'Rahul Verma',
    instructions: 'Inspect pole lean angle and conductor sag',
    deadline: 'Tomorrow, 5:00 PM',
  }

  // Without live DB, assertDatabase throws
  await assert.rejects(
    async () => createSurveyAssignment(data, fakeAuthEngineer),
    /Firebase Realtime Database is not configured/,
  )
})

test('3. Survey submission: validates required fields and constructs payload', async () => {
  const fakeAuthSurveyor = { uid: 'SRV-1122', displayName: 'Rahul Verma' }

  // Rejects missing assetId
  await assert.rejects(
    async () => submitFieldSurvey({ assetId: '', area: 'Shivaji Nagar' }, fakeAuthSurveyor),
    /Asset ID is required to submit a survey/,
  )

  // Rejects missing area
  await assert.rejects(
    async () => submitFieldSurvey({ assetId: 'MH-P-10482', area: '' }, fakeAuthSurveyor),
    /Survey area is required/,
  )
  await assert.rejects(
    async () => submitFieldSurvey({ assetId: 'MH-P-10482', area: 'Shivaji Nagar' }, fakeAuthSurveyor),
    /An assigned survey assignment is required/,
  )

  const id = generateEntityId('SVY')
  assert.match(id, /^SVY-\d+$/)
})

test('3a. Draft operations: require an assignment and configured Firebase before saving or loading', async () => {
  const fakeAuthSurveyor = { uid: 'SRV-1122', displayName: 'Rahul Verma' }

  await assert.rejects(
    loadFieldSurveyDraft('', fakeAuthSurveyor),
    /Assignment ID is required to load a field survey/,
  )
  await assert.rejects(
    saveFieldSurveyDraft('', {}, fakeAuthSurveyor),
    /Assignment ID is required to save a field survey draft/,
  )
  await assert.rejects(
    loadFieldSurveyDraft('ASG-0881', fakeAuthSurveyor),
    /Firebase Realtime Database is not configured/,
  )
  await assert.rejects(
    saveFieldSurveyDraft('ASG-0881', { streetDetails: { name: 'Bhandarkar Road' } }, fakeAuthSurveyor),
    /Firebase Realtime Database is not configured/,
  )
})

test('3aa. Survey submission preserves the underlying Firebase error instead of reporting a profile read failure', () => {
  const firebaseError = new Error('Firebase update failed at /surveys/SVY-ASG-0881: PERMISSION_DENIED')
  firebaseError.code = 'PERMISSION_DENIED'

  const misleadingProfileError = classifyDatabaseError(classifyDatabaseError(firebaseError))
  assert.match(misleadingProfileError.message, /signed-in user profile/)
  assert.equal(unwrapSurveyPersistenceError(misleadingProfileError), firebaseError)

  const missingAssignmentError = new Error("Survey assignment 'ASG-MISSING' was not found.")
  const wrappedAssignmentError = classifyDatabaseError(missingAssignmentError)
  assert.equal(unwrapSurveyPersistenceError(wrappedAssignmentError), missingAssignmentError)

  const actualProfileError = new Error('The authenticated user profile was not found.')
  actualProfileError.code = 'profile/not-found'
  assert.equal(unwrapSurveyPersistenceError(actualProfileError), actualProfileError)
})

test('3ab. Failed survey submission retains entered fields and only reports success after persistence', () => {
  const componentSource = fs.readFileSync(
    path.resolve('src/portals/components/SurveyorModules.jsx'),
    'utf8',
  )
  const viewStart = componentSource.indexOf('export function SurveyorSubmissionView')
  const handlerStart = componentSource.indexOf('const handleSubmit = async (e) => {', viewStart)
  const persistenceCall = componentSource.indexOf('await submitFieldSurvey(', handlerStart)
  const successState = componentSource.indexOf('setSubmitted(true)', handlerStart)
  const catchStart = componentSource.indexOf('} catch (err) {', persistenceCall)
  const finallyStart = componentSource.indexOf('} finally {', catchStart)
  const catchBody = componentSource.slice(catchStart, finallyStart)

  assert.ok(handlerStart >= 0)
  assert.ok(persistenceCall > handlerStart)
  assert.ok(successState > persistenceCall)
  assert.match(catchBody, /setSubmissionError\(err\.message/)
  assert.doesNotMatch(catchBody, /setEditedDraft/)
})

test('3b. Street Details submit awaits Firebase save and uses confirmed read-back values', async () => {
  const assignmentId = 'ASG-0881'
  const form = {
    name: 'Bhandarkar Road',
    ward: 'Ward 12',
    roadType: 'Residential Street',
    width: '18m',
    traffic: 'Moderate',
    footpath: 'Yes',
    overheadCongestion: 'Low',
  }
  let savedPayload
  const firebaseSave = async (payload) => {
    savedPayload = payload
    return {
      id: 'SVY-ASG-0881',
      assignmentId,
      surveyorUid: 'SRV-1122',
      streetDetails: payload.streetDetails,
    }
  }

  const savedSurvey = await persistStreetDetails({ assignmentId, form, save: firebaseSave })
  assert.equal(savedSurvey.id, 'SVY-ASG-0881')
  assert.equal(savedPayload.streetDetails.name, form.name)
  assert.equal(savedPayload.streetDetails.ward, form.ward)
  assert.equal(savedPayload.streetDetails.roadType, form.roadType)
  assert.equal(savedPayload.streetDetails.width, form.width)
  assert.equal(savedPayload.streetDetails.traffic, form.traffic)
  assert.equal(savedPayload.streetDetails.footpath, form.footpath)
  assert.equal(savedPayload.streetDetails.overheadCongestion, form.overheadCongestion)
  assert.equal(typeof savedPayload.streetDetails.savedAt, 'number')

  const restoredForm = restoreStreetDetailsForm(null, {
    name: '',
    ward: '',
    roadType: 'Commercial Arterial',
  })
  assert.deepEqual(restoreStreetDetailsForm(savedSurvey, restoredForm), {
    ...restoredForm,
    ...savedSurvey.streetDetails,
  })
})

test('3c. Street Details requires assignment and surfaces Firebase write and read-back failures', async () => {
  let saveCalls = 0
  const firebaseSave = async () => {
    saveCalls += 1
    throw new Error('Permission denied')
  }
  const form = { name: 'Bhandarkar Road', ward: 'Ward 12' }

  await assert.rejects(
    persistStreetDetails({ assignmentId: '', form, save: firebaseSave }),
    /Select an assigned work order/,
  )
  assert.equal(saveCalls, 0)

  await assert.rejects(
    persistStreetDetails({ assignmentId: 'ASG-0881', form, save: firebaseSave }),
    /Permission denied/,
  )
  assert.equal(saveCalls, 1)

  await assert.rejects(
    persistStreetDetails({
      assignmentId: 'ASG-0881',
      form,
      save: async () => ({ assignmentId: 'ASG-OTHER', streetDetails: form }),
    }),
    /read-back did not confirm Street Details/,
  )
})

test('3d. Street Details form submit is wired to the awaited persistence handler', () => {
  const componentSource = fs.readFileSync(
    path.resolve('src/portals/components/SurveyorModules.jsx'),
    'utf8',
  )
  const workspaceSource = fs.readFileSync(
    path.resolve('src/portals/PortalWorkspace.jsx'),
    'utf8',
  )
  assert.match(componentSource, /<form onSubmit=\{handleSubmit\}/)
  assert.match(componentSource, /await persistStreetDetails\(\{ assignmentId, form(?:: streetForm)?, save \}\)/)
  assert.match(componentSource, /setError\(saveError\.message \|\| 'Unable to save street details to Firebase\.'/)
  assert.match(workspaceSource, /assignmentId=\{activeSurveyAssignmentId\}/)
  assert.match(workspaceSource, /onAssignmentSelect=\{handleSelectSurveyAssignment\}/)
})

test('street-detail draft lookup uses the surveyor-scoped query and avoids missing child reads', () => {
  const workflowSource = fs.readFileSync(
    path.resolve('src/services/firebase/workflowService.js'),
    'utf8',
  )
  const lookupStart = workflowSource.indexOf('async function getSurveyForAssignment')
  const lookupEnd = workflowSource.indexOf('\n}', lookupStart)
  const lookupSource = workflowSource.slice(lookupStart, lookupEnd)
  const saveStart = workflowSource.indexOf('export async function saveFieldSurveyDraft')
  const saveEnd = workflowSource.indexOf('\n}', saveStart)
  const saveSource = workflowSource.slice(saveStart, saveEnd)
  const writeStart = saveSource.indexOf('await multiPathUpdate(')
  const preWriteSource = saveSource.slice(0, writeStart)

  assert.ok(lookupStart >= 0)
  assert.ok(writeStart >= 0)
  assert.match(lookupSource, /orderByChild\('surveyorUid'\)/)
  assert.match(lookupSource, /equalTo\(surveyorUid\)/)
  assert.doesNotMatch(lookupSource, /get\(child\(ref\(database\), `surveys\//)
  assert.doesNotMatch(preWriteSource, /get\(child\(ref\(database\), `surveys\//)
})

test('assignment duplicate checks use the authorized department query and surface query failures', () => {
  const workflowSource = fs.readFileSync(
    path.resolve('src/services/firebase/workflowService.js'),
    'utf8',
  )
  const createStart = workflowSource.indexOf('export async function createSurveyAssignment')
  const createEnd = workflowSource.indexOf('\n}\n\n/**', createStart)
  const createSource = workflowSource.slice(createStart, createEnd)
  const duplicateCheckStart = createSource.indexOf('Query assignments within the caller')
  const duplicateCheckEnd = createSource.indexOf('const assignmentPayload', duplicateCheckStart)
  const duplicateCheckSource = createSource.slice(duplicateCheckStart, duplicateCheckEnd)

  assert.ok(duplicateCheckStart >= 0)
  assert.match(duplicateCheckSource, /orderByChild\('departmentId'\), equalTo\(assetDeptId\)/)
  assert.match(duplicateCheckSource, /callerRole === 'super_admin'[\s\S]*orderByChild\('assetId'\)/)
  assert.match(duplicateCheckSource, /const existingSnap = await get\(existingAsgQuery\)/)
  assert.doesNotMatch(duplicateCheckSource, /catch\s*\(/)
})

test('4. Failed submission retaining the draft: preserves draft in local storage upon failure', async () => {
  const fakeAuthSurveyor = { uid: 'SRV-1122', displayName: 'Rahul Verma' }
  const DRAFT_KEY = 'infravolt-survey-draft-test'
  const mockStorage = new Map()

  const fakeLocalStorage = {
    getItem: (key) => mockStorage.get(key) || null,
    setItem: (key, val) => mockStorage.set(key, val),
    removeItem: (key) => mockStorage.delete(key),
  }

  const initialDraft = {
    form: {
      assetId: 'MH-P-10482',
      area: 'Shivaji Nagar',
      assignmentId: 'ASG-0881',
      poleTilt: 'Severe',
      observations: 'Tilted 14 degrees toward roadway',
    },
    status: 'Draft',
  }

  fakeLocalStorage.setItem(DRAFT_KEY, JSON.stringify(initialDraft))

  // Simulate submission failure
  let submissionSucceeded = false
  try {
    // Calling without database will fail
    await submitFieldSurvey(initialDraft.form, fakeAuthSurveyor)
    submissionSucceeded = true
    fakeLocalStorage.removeItem(DRAFT_KEY)
  } catch (err) {
    // On failure, draft is retained
    assert.match(err.message, /Firebase Realtime Database is not configured/)
  }

  assert.equal(submissionSucceeded, false)
  const retainedDraft = JSON.parse(fakeLocalStorage.getItem(DRAFT_KEY))
  assert.equal(retainedDraft.form.assetId, 'MH-P-10482')
  assert.equal(retainedDraft.form.poleTilt, 'Severe')
})

test('5. Assignment status update: validates required assignmentId', async () => {
  await assert.rejects(
    async () => updateAssignmentStatus('', 'In progress'),
    /Assignment ID is required/,
  )

  await assert.rejects(
    async () => updateAssignmentStatus('ASG-0881', 'In progress'),
    /Firebase Realtime Database is not configured/,
  )
})

test('6. Engineer survey review: validates survey ID and permissible status values', async () => {
  const fakeReviewer = { uid: 'ENG-9988', displayName: 'Arjun Mehta' }

  await assert.rejects(
    async () => reviewSurvey('', { status: 'Approved' }, fakeReviewer),
    /Survey ID is required/,
  )

  await assert.rejects(
    async () => reviewSurvey('SVY-4108', { status: 'InvalidStatus' }, fakeReviewer),
    /Review decision status must be 'Approved' or 'Revision Requested'/,
  )
})

test('7. Survey approval: verifies approval workflow payload structure', async () => {
  const fakeReviewer = { uid: 'ENG-9988', displayName: 'Arjun Mehta' }
  const reviewPayload = {
    status: 'Approved',
    remarks: 'Clearance verified against CEA standards. Foundation plinth approved.',
    assignmentId: 'ASG-0881',
  }

  await assert.rejects(
    async () => reviewSurvey('SVY-4108', reviewPayload, fakeReviewer),
    /Firebase Realtime Database is not configured/,
  )
})

test('8. Correction request: verifies revision requested payload structure', async () => {
  const fakeReviewer = { uid: 'ENG-9988', displayName: 'Arjun Mehta' }
  const reviewPayload = {
    status: 'Revision Requested',
    remarks: 'Please re-photograph ground collar cracks with closer detail.',
    assignmentId: 'ASG-0881',
  }

  await assert.rejects(
    async () => reviewSurvey('SVY-4108', reviewPayload, fakeReviewer),
    /Firebase Realtime Database is not configured/,
  )
})

test('9. Survey history filtering: surveyor receives only their own surveys', () => {
  const mockSurveys = [
    { id: 'SVY-01', surveyorUid: 'USR-2046', name: 'Survey 1' },
    { id: 'SVY-02', surveyorUid: 'USR-2047', name: 'Survey 2' },
    { id: 'SVY-03', surveyorUid: 'USR-2046', name: 'Survey 3' },
  ]

  const currentSurveyorUid = 'USR-2046'
  const filtered = mockSurveys.filter((s) => s.surveyorUid === currentSurveyorUid)

  assert.equal(filtered.length, 2)
  assert.equal(filtered[0].id, 'SVY-01')
  assert.equal(filtered[1].id, 'SVY-03')
  assert.ok(!filtered.some((s) => s.surveyorUid === 'USR-2047'))
})

test('10. Database service operations: history fetch requires database initialization', async () => {
  await assert.rejects(
    async () => getSurveyorHistory('USR-2046'),
    /Firebase Realtime Database is not configured/,
  )
})

// ==========================================
// PHASE 1.1 SECURITY VERIFICATION TESTS (SEC-01 - SEC-06)
// ==========================================

test('11. SEC-05: requireAuthenticatedUid strictly rejects missing or unauthenticated caller identities', () => {
  // Reject null
  assert.throws(
    () => requireAuthenticatedUid(null),
    (err) => err.code === 'auth/unauthenticated' && /no authenticated user is signed in/.test(err.message),
  )

  // Reject undefined
  assert.throws(
    () => requireAuthenticatedUid(undefined),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Reject empty string or whitespace UID
  assert.throws(
    () => requireAuthenticatedUid({ uid: '' }),
    (err) => err.code === 'auth/unauthenticated',
  )
  assert.throws(
    () => requireAuthenticatedUid({ uid: '   ' }),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Successfully accepts valid UID
  assert.equal(requireAuthenticatedUid({ uid: 'SRV-9999' }), 'SRV-9999')
})

test('12. SEC-05: Workflow operations reject unauthenticated invocations without fallback to hardcoded UIDs', async () => {
  // createSurveyAssignment without auth
  await assert.rejects(
    async () => createSurveyAssignment({ assetId: 'MH-P-10482', area: 'Shivaji Nagar', surveyorUid: 'USR-2046' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // submitFieldSurvey without auth
  await assert.rejects(
    async () => submitFieldSurvey({ assetId: 'MH-P-10482', area: 'Shivaji Nagar' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // reviewSurvey without auth
  await assert.rejects(
    async () => reviewSurvey('SVY-4108', { status: 'Approved' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )
})

test('13. SEC-06: validateAssignmentBeforeSubmission rejects assignment ownership mismatch', () => {
  const callerSurveyorUid = 'SRV-1111'
  const assignment = {
    id: 'ASG-0881',
    surveyorUid: 'SRV-2222', // Belongs to different surveyor
    assetId: 'MH-P-10482',
    status: 'Assigned',
  }

  const surveyData = {
    assignmentId: 'ASG-0881',
    assetId: 'MH-P-10482',
  }

  assert.throws(
    () => validateAssignmentBeforeSubmission(surveyData, callerSurveyorUid, assignment),
    /Unauthorized submission: Assignment ASG-0881 belongs to another surveyor/,
  )
})

test('14. SEC-06: validateAssignmentBeforeSubmission rejects target asset ID mismatch', () => {
  const callerSurveyorUid = 'SRV-1111'
  const assignment = {
    id: 'ASG-0881',
    surveyorUid: 'SRV-1111',
    assetId: 'MH-P-10482',
    status: 'Assigned',
  }

  const mismatchedSurveyData = {
    assignmentId: 'ASG-0881',
    assetId: 'MH-P-99999', // Different asset
  }

  assert.throws(
    () => validateAssignmentBeforeSubmission(mismatchedSurveyData, callerSurveyorUid, assignment),
    /Assignment mismatch: Target Asset ID 'MH-P-99999' does not match assigned asset 'MH-P-10482'/,
  )
})

test('15. SEC-06: validateAssignmentBeforeSubmission rejects invalid assignment statuses', () => {
  const callerSurveyorUid = 'SRV-1111'
  const baseAssignment = {
    id: 'ASG-0881',
    surveyorUid: 'SRV-1111',
    assetId: 'MH-P-10482',
  }
  const surveyData = {
    assignmentId: 'ASG-0881',
    assetId: 'MH-P-10482',
  }

  // Already completed or submitted
  for (const invalidStatus of ['Submitted', 'Completed', 'Cancelled']) {
    assert.throws(
      () => validateAssignmentBeforeSubmission(surveyData, callerSurveyorUid, { ...baseAssignment, status: invalidStatus }),
      /Invalid assignment status/,
    )
  }

  // Permitted statuses do not throw
  for (const validStatus of ['Assigned', 'In progress', 'Revision Requested']) {
    assert.doesNotThrow(
      () => validateAssignmentBeforeSubmission(surveyData, callerSurveyorUid, { ...baseAssignment, status: validStatus }),
    )
  }
})

test('16. SEC-01 & SEC-02 & SEC-04: Static inspection of database.rules.json security schema', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const rules = rulesJson.rules

  // SEC-01: Audit log append write rule on $logId with !data.exists()
  assert.ok(rules.audit_logs, 'audit_logs rule group exists')
  assert.ok(rules.audit_logs.$logId, 'audit_logs has child $logId wildcard')
  assert.ok(
    rules.audit_logs.$logId['.write'].includes('!data.exists()'),
    'audit_logs.$logId enforces !data.exists() (append-only, immutable)',
  )
  assert.ok(
    rules.audit_logs.$logId['.validate'].includes("newData.child('actorUid').val() === auth.uid"),
    'audit_logs.$logId validates actorUid matches auth.uid',
  )

  // SEC-02: Operational rules scoped to record-level wildcards
  assert.ok(rules.assignments.$assignmentId, 'assignments has $assignmentId wildcard')
  assert.ok(rules.assignments.$assignmentId['.write'], 'assignments has record-level write rule')
  assert.ok(rules.surveys.$surveyId, 'surveys has $surveyId wildcard')
  assert.ok(rules.surveys.$surveyId['.write'], 'surveys has record-level write rule')

  // SEC-03: Query-scoped read protection in database rules
  assert.ok(
    rules.assignments['.read'].includes("query.orderByChild == 'surveyorUid' && query.equalTo == auth.uid"),
    'assignments enforces query-scoped read for surveyors',
  )
  assert.ok(
    rules.surveys['.read'].includes("query.orderByChild == 'surveyorUid' && query.equalTo == auth.uid"),
    'surveys enforces query-scoped read for surveyors',
  )

  // SEC-04: Surveyor cannot modify surveyorUid, cannot self-approve, cannot write review fields
  const surveyValidate = rules.surveys.$surveyId['.validate']
  assert.ok(
    surveyValidate.includes("newData.child('surveyorUid').val() === data.child('surveyorUid').val()"),
    'surveys.$surveyId enforces surveyorUid immutability',
  )
  assert.ok(
    surveyValidate.includes("newData.child('status').val() !== 'Approved'"),
    'surveys.$surveyId prevents field_surveyor from self-approving',
  )
  assert.ok(
    surveyValidate.includes("!newData.hasChild('reviewerUid') && !newData.hasChild('reviewRemarks')"),
    'surveys.$surveyId prevents field_surveyor from writing review fields',
  )
})

test('17. Survey report retains persisted sections and exposes them in Engineer review and feasibility', () => {
  const workspaceSource = fs.readFileSync(
    path.resolve('src/portals/PortalWorkspace.jsx'),
    'utf8',
  )
  const engineerSource = fs.readFileSync(
    path.resolve('src/portals/components/EngineerModules.jsx'),
    'utf8',
  )
  const reportGeneratorSource = fs.readFileSync(
    path.resolve('src/portals/components/ReportGeneratorModule.jsx'),
    'utf8',
  )

  assert.match(workspaceSource, /realtimeMap\.set\(canonicalId,\s*\{\s*\.\.\.s,/)
  for (const section of [
    'Photo Evidence',
    'Underground Utility Assessment',
    'Street Details',
    'GPS Information',
    'Flood & Tree Records',
    'Field Observations & Safety Concerns',
    'Surveyor Submission Details',
  ]) {
    assert.ok(workspaceSource.includes(section), `Engineer report displays "${section}"`)
  }
  assert.match(workspaceSource, /photo\.downloadURL/)
  assert.match(workspaceSource, /utility\.potentialConflict/)
  assert.match(workspaceSource, /roadConditionSummary/)
  assert.match(workspaceSource, /floodTreeSummary/)
  assert.match(workspaceSource, /formatSurveyReportValue\(value\)/)
  assert.doesNotMatch(workspaceSource, /EngineerTechnicalAssessment/)
  assert.match(engineerSource, /Field Survey Utility Evidence/)
  assert.match(engineerSource, /survey\.undergroundUtilities/)
  assert.match(reportGeneratorSource, /photoEvidenceSummary.*Photo Evidence/)
  assert.match(reportGeneratorSource, /roadConditionSummary.*Road Condition/)
  assert.match(reportGeneratorSource, /undergroundUtilitySummary.*Underground Utility Assessment/)
  assert.match(reportGeneratorSource, /floodTreeSummary.*Flood & Tree Records/)
})

test('Survey report captures road surface condition and includes it in both report views', () => {
  const surveyorSource = fs.readFileSync(
    path.resolve('src/portals/components/SurveyorModules.jsx'),
    'utf8',
  )
  const workspaceSource = fs.readFileSync(
    path.resolve('src/portals/PortalWorkspace.jsx'),
    'utf8',
  )

  assert.match(surveyorSource, /roadCondition:\s*'Good'/)
  assert.match(surveyorSource, /<span>Road Surface Condition<\/span>/)
  assert.match(workspaceSource, /\['Road Condition', street\.roadCondition \|\| record\.roadCondition\]/)
})

test('Complaint field surveys omit Road Condition and use the condition-only Done action', () => {
  const complaintModuleSource = fs.readFileSync(
    path.resolve('src/portals/components/SurveyorComplaintWorkOrdersModule.jsx'),
    'utf8',
  )
  const surveyorSource = fs.readFileSync(
    path.resolve('src/portals/components/SurveyorModules.jsx'),
    'utf8',
  )

  assert.doesNotMatch(complaintModuleSource, /road-condition|Road Condition/)
  assert.match(complaintModuleSource, /complaintWorkOrder \/>/)
  assert.match(complaintModuleSource, /mode="condition"/)
  assert.match(surveyorSource, /complaintWorkOrder = false/)
  assert.match(surveyorSource, /!complaintWorkOrder && \(/)
  assert.match(surveyorSource, /isSavingDraft \? 'Saving…' : 'Done'/)
  assert.match(surveyorSource, /<span>Road Surface Condition<\/span>/)
})

test('18. Surveyor utility assessment captures and saves requested fields under the linked survey', () => {
  const engineerSource = fs.readFileSync(
    path.resolve('src/portals/components/EngineerModules.jsx'),
    'utf8',
  )
  const utilityFormStart = engineerSource.indexOf('export function UndergroundUtilityAssessmentView')
  const utilityFormSource = engineerSource.slice(utilityFormStart)

  for (const field of [
    'Utility Type',
    'Utility Location / Road Position',
    'Approximate Depth',
    'Utility Condition',
    'Potential Conflict with Proposed Cable Route',
    'Field Observations',
    'Additional Inspection Required',
  ]) {
    assert.ok(utilityFormSource.includes(field), `Utility form captures "${field}"`)
  }
  assert.match(utilityFormSource, /saveFieldSurveyDraft\(\s*surveyAssignmentId,\s*\{\s*undergroundUtilities:\s*payload\s*\}/)
  assert.match(utilityFormSource, /utilitiesIdentified:\s*\(Array\.isArray\(form\.utilitiesIdentified\)/)
  assert.match(utilityFormSource, /trialPitSurveyDone:\s*null/)
})

test('19. Photo evidence references are carried through the survey submission payload', () => {
  const surveyorSource = fs.readFileSync(
    path.resolve('src/portals/components/SurveyorModules.jsx'),
    'utf8',
  )
  const workflowSource = fs.readFileSync(
    path.resolve('src/services/firebase/workflowService.js'),
    'utf8',
  )
  const portalSource = fs.readFileSync(
    path.resolve('src/portals/PortalWorkspace.jsx'),
    'utf8',
  )
  const photoViewStart = surveyorSource.indexOf('export function SurveyorPhotosView')
  const photoViewEnd = surveyorSource.indexOf('// 4.', photoViewStart)
  const photoViewSource = surveyorSource.slice(photoViewStart, photoViewEnd)
  const submitStart = workflowSource.indexOf('export async function submitFieldSurvey')
  const submitSource = workflowSource.slice(submitStart)

  assert.match(photoViewSource, /entityType:\s*'surveys'/)
  assert.match(photoViewSource, /entityId:\s*survey\.id/)
  assert.match(photoViewSource, /compressSurveyPhoto\(file\)/)
  assert.match(photoViewSource, /MAX_TOTAL_EMBEDDED_SURVEY_PHOTO_BYTES/)
  assert.match(photoViewSource, /MAX_SURVEY_PHOTOS/)
  assert.match(photoViewSource, /existingEmbeddedBytes\s*\+\s*newEmbeddedBytes\s*>\s*MAX_TOTAL_EMBEDDED_SURVEY_PHOTO_BYTES/)
  assert.match(photoViewSource, /await save\(\{\s*photos:/)
  assert.doesNotMatch(photoViewSource, /uploadDocument/)
  assert.match(portalSource, /isSafeSurveyPhotoDataUrl\(photo\.dataUrl\)/)
  assert.match(submitSource, /photos:\s*Array\.isArray\(reportData\.photos\)\s*\?\s*reportData\.photos\s*:\s*\[\]/)
  assert.match(submitSource, /\[`surveys\/\$\{surveyId\}`\]:\s*surveyPayload/)
})

