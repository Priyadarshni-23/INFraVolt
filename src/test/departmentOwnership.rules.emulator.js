import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import process from 'node:process'
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing'
import {
  equalTo,
  get,
  orderByChild,
  query,
  ref,
  set,
  update,
} from 'firebase/database'
import {
  generateCsvContent,
  generatePrintableReportHtml,
} from '../utils/exportUtils.js'

const projectId = 'demo-infravolt-local'
const databasePort = Number(process.env.FIREBASE_DATABASE_EMULATOR_PORT || 9000)
const databaseRulesFile = process.env.FIREBASE_DATABASE_RULES_FILE || 'database.rules.merged.json'
let testEnv

const baseData = {
  users: {
    'dept-a': {
      uid: 'dept-a',
      email: 'dept-a@example.invalid',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
    },
    'dept-b': {
      uid: 'dept-b',
      email: 'dept-b@example.invalid',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-B',
      organizationId: 'ORG-B',
    },
    'engineer-a': {
      uid: 'engineer-a',
      email: 'engineer-a@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
    },
    'engineer-b': {
      uid: 'engineer-b',
      email: 'engineer-b@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
      departmentId: 'ED-B',
      organizationId: 'ORG-B',
    },
    'unassigned-engineer': {
      uid: 'unassigned-engineer',
      email: 'unassigned-engineer@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
    },
    'surveyor-a': {
      uid: 'surveyor-a',
      email: 'surveyor-a@example.invalid',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      identityVerified: true,
      employmentVerified: true,
    },
    'surveyor-b': {
      uid: 'surveyor-b',
      email: 'surveyor-b@example.invalid',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-B',
      organizationId: 'ORG-B',
      identityVerified: true,
      employmentVerified: true,
    },
    'surveyor-unverified': {
      uid: 'surveyor-unverified',
      email: 'surveyor-unverified@example.invalid',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
    },
    'admin-1': {
      uid: 'admin-1',
      email: 'admin-1@example.invalid',
      role: 'super_admin',
      accountStatus: 'active',
    },
  },
  departments: {
    'ED-A': { id: 'ED-A', organizationId: 'ORG-A', status: 'Active', verificationStatus: 'APPROVED' },
    'ED-B': { id: 'ED-B', organizationId: 'ORG-B', status: 'Active', verificationStatus: 'APPROVED' },
  },
  system: {
    initialSuperAdmin: { uid: 'admin-1' },
  },
  infrastructure: {
    'AST-A': { id: 'AST-A', assetId: 'AST-A', name: 'Asset A', type: 'Pole', status: 'Active', departmentId: 'ED-A' },
    'AST-B': { id: 'AST-B', assetId: 'AST-B', name: 'Asset B', type: 'Pole', status: 'Active', departmentId: 'ED-B' },
    'AST-LEGACY': { id: 'AST-LEGACY', assetId: 'AST-LEGACY', name: 'Legacy asset', type: 'Pole', status: 'Active' },
  },
  assignments: {
    'ASG-SURVEYOR-A': {
    id: 'ASG-SURVEYOR-A',
    assetId: 'AST-A',
    area: 'Ward A',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    surveyorUid: 'surveyor-a',
    assignedByUid: 'engineer-a',
    status: 'In progress',
    },
  },
  projects: {
    'PRJ-A': { id: 'PRJ-A', name: 'Project A', status: 'Planned', departmentId: 'ED-A', assetId: 'AST-A', budget: '1', deadline: '2030-01-01' },
    'PRJ-B': { id: 'PRJ-B', name: 'Project B', status: 'Planned', departmentId: 'ED-B', assetId: 'AST-B', budget: '1', deadline: '2030-01-01' },
  },
  feasibility: {
    'TFC-A': {
      id: 'TFC-A',
      assetId: 'AST-A',
      departmentId: 'ED-A',
      engineerUid: 'engineer-a',
      createdByUid: 'engineer-a',
      proposedSolution: 'Solution A',
      verdict: 'Technically Feasible',
      status: 'Approved',
    },
    'TFC-B': {
      id: 'TFC-B',
      assetId: 'AST-B',
      departmentId: 'ED-B',
      engineerUid: 'engineer-b',
      createdByUid: 'engineer-b',
      proposedSolution: 'Solution B',
      verdict: 'Technically Feasible',
      status: 'Approved',
    },
    'TFC-LEGACY': {
      id: 'TFC-LEGACY',
      assetId: 'AST-LEGACY',
      engineerUid: 'engineer-a',
      createdByUid: 'engineer-a',
      proposedSolution: 'Unresolved legacy solution',
      verdict: 'Technically Feasible',
      status: 'Approved',
    },
  },
  documents: {
    'DOC-ED-A': {
      documentId: 'DOC-ED-A',
      filename: 'asset-a.pdf',
      storagePath: 'documents/infrastructure/AST-A/DOC-ED-A/asset-a.pdf',
      mimeType: 'application/pdf',
      fileSize: 1024,
      category: 'Infrastructure Documents',
      relatedEntityType: 'infrastructure',
      relatedEntityId: 'AST-A',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      uploadedBy: 'engineer-a',
      uploadedAt: 1,
    },
    'DOC-ED-B': {
      documentId: 'DOC-ED-B',
      filename: 'asset-b.pdf',
      storagePath: 'documents/infrastructure/AST-B/DOC-ED-B/asset-b.pdf',
      mimeType: 'application/pdf',
      fileSize: 1024,
      category: 'Infrastructure Documents',
      relatedEntityType: 'infrastructure',
      relatedEntityId: 'AST-B',
      departmentId: 'ED-B',
      organizationId: 'ORG-B',
      uploadedBy: 'engineer-b',
      uploadedAt: 2,
    },
  },
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    database: {
      host: '127.0.0.1',
      port: databasePort,
      rules: fs.readFileSync(databaseRulesFile, 'utf8'),
    },
  })
})

beforeEach(async () => {
  await testEnv.clearDatabase()
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await set(ref(context.database()), baseData)
  })
})

after(async () => {
  await testEnv?.cleanup()
})

test('departments read their own assets and feasibility records with department-constrained queries', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const departmentB = testEnv.authenticatedContext('dept-b').database()

  const assetsA = await assertSucceeds(get(query(ref(departmentA, 'infrastructure'), orderByChild('departmentId'), equalTo('ED-A'))))
  const feasibilityA = await assertSucceeds(get(query(ref(departmentA, 'feasibility'), orderByChild('departmentId'), equalTo('ED-A'))))
  const assetsB = await assertSucceeds(get(query(ref(departmentB, 'infrastructure'), orderByChild('departmentId'), equalTo('ED-B'))))
  const feasibilityB = await assertSucceeds(get(query(ref(departmentB, 'feasibility'), orderByChild('departmentId'), equalTo('ED-B'))))

  assert.deepEqual(Object.keys(assetsA.val()), ['AST-A'])
  assert.deepEqual(Object.keys(feasibilityA.val()), ['TFC-A'])
  assert.deepEqual(Object.keys(assetsB.val()), ['AST-B'])
  assert.deepEqual(Object.keys(feasibilityB.val()), ['TFC-B'])
  await assertFails(get(query(ref(departmentA, 'infrastructure'), orderByChild('departmentId'), equalTo('ORG-A'))))
  await assertFails(get(query(ref(departmentA, 'feasibility'), orderByChild('departmentId'), equalTo('ORG-A'))))
})

test('department collection reads without the ownership query are denied', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(get(ref(departmentA, 'feasibility')))
})

test('department assessment subscriptions must query and stay within the owning department', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.database()
    await set(ref(db, 'soil_flood_assessments/SF-A'), {
      id: 'SF-A',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      assessedByUid: 'engineer-a',
    })
    await set(ref(db, 'soil_flood_assessments/SF-B'), {
      id: 'SF-B',
      departmentId: 'ED-B',
      organizationId: 'ORG-B',
      assessedByUid: 'engineer-b',
    })
    await set(ref(db, 'underground_utilities/UU-A'), {
      id: 'UU-A',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      assessedByUid: 'engineer-a',
    })
    await set(ref(db, 'underground_utilities/UU-B'), {
      id: 'UU-B',
      departmentId: 'ED-B',
      organizationId: 'ORG-B',
      assessedByUid: 'engineer-b',
    })
  })

  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const soilA = await assertSucceeds(get(query(
    ref(departmentA, 'soil_flood_assessments'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  const utilitiesA = await assertSucceeds(get(query(
    ref(departmentA, 'underground_utilities'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))

  assert.deepEqual(Object.keys(soilA.val()), ['SF-A'])
  assert.deepEqual(Object.keys(utilitiesA.val()), ['UU-A'])
  await assertFails(get(ref(departmentA, 'soil_flood_assessments')))
  await assertFails(get(ref(departmentA, 'underground_utilities')))
  await assertFails(get(query(
    ref(departmentA, 'soil_flood_assessments'),
    orderByChild('departmentId'),
    equalTo('ED-B'),
  )))
  await assertFails(get(query(
    ref(departmentA, 'underground_utilities'),
    orderByChild('departmentId'),
    equalTo('ED-B'),
  )))
})

test('rate catalogue and project estimates are scoped to the owning department', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const departmentB = testEnv.authenticatedContext('dept-b').database()
  const rate = {
    id: 'RATE-1',
    versionId: 'RATE-1',
    versionNumber: 1,
    itemCode: 'CABLE-1',
    itemName: 'Cable',
    category: 'Cable',
    rateType: 'Material',
    unit: 'm',
    unitRate: 2.5,
    currency: 'USD',
    effectiveFrom: '2025-01-01',
    status: 'Draft',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    createdByUid: 'dept-a',
    createdAt: 1,
    updatedByUid: 'dept-a',
    updatedAt: 1,
  }
  await assertSucceeds(set(ref(departmentA, 'rate_catalogue/ED-A/CABLE-1/RATE-1'), rate))
  await assertSucceeds(get(ref(departmentA, 'rate_catalogue/ED-A')))
  await assertFails(get(ref(departmentA, 'rate_catalogue/ED-B')))
  await assertFails(set(ref(departmentB, 'rate_catalogue/ED-A/CABLE-1/RATE-2'), {
    ...rate,
    id: 'RATE-2',
    versionId: 'RATE-2',
    createdByUid: 'dept-b',
    updatedByUid: 'dept-b',
  }))

  const estimate = {
    id: 'EST-1',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    status: 'Draft',
    generatedByUid: 'dept-a',
    generatedAt: 1,
    lines: { '0': { itemCode: 'CABLE-1', quantity: 10, unitRate: 2.5, amount: 25 } },
    totals: { preTaxSubtotal: 25 },
  }
  await assertSucceeds(set(ref(departmentA, 'cost_estimates/ED-A/EST-1'), estimate))
  await assertSucceeds(get(ref(departmentA, 'cost_estimates/ED-A')))
  await assertFails(get(ref(departmentA, 'cost_estimates/ED-B')))
  await assertFails(set(ref(departmentB, 'cost_estimates/ED-A/EST-2'), {
    ...estimate,
    id: 'EST-2',
    generatedByUid: 'dept-b',
  }))
})

test('document reads are restricted to the authenticated department and uploader', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const admin = testEnv.authenticatedContext('admin-1').database()

  const ownDepartmentDocs = await assertSucceeds(get(query(
    ref(departmentA, 'documents'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  assert.deepEqual(Object.keys(ownDepartmentDocs.val()), ['DOC-ED-A'])
  await assertFails(get(ref(departmentA, 'documents')))
  await assertFails(get(query(
    ref(departmentA, 'documents'),
    orderByChild('departmentId'),
    equalTo('ED-B'),
  )))
  await assertSucceeds(get(ref(departmentA, 'documents/DOC-ED-A')))
  await assertFails(get(ref(departmentA, 'documents/DOC-ED-B')))

  const ownUploads = await assertSucceeds(get(query(
    ref(engineerA, 'documents'),
    orderByChild('uploadedBy'),
    equalTo('engineer-a'),
  )))
  assert.deepEqual(Object.keys(ownUploads.val()), ['DOC-ED-A'])
  await assertSucceeds(get(ref(admin, 'documents')))
})

test('document writes preserve tenant scope and reject cross-department creation', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const record = (documentId, departmentId, organizationId) => ({
    documentId,
    filename: 'scope-test.pdf',
    storagePath: `documents/infrastructure/AST-A/${documentId}/scope-test.pdf`,
    mimeType: 'application/pdf',
    fileSize: 1024,
    category: 'Infrastructure Documents',
    relatedEntityType: 'infrastructure',
    relatedEntityId: 'AST-A',
    departmentId,
    organizationId,
    uploadedBy: 'engineer-a',
    uploadedAt: 3,
  })

  await assertSucceeds(set(ref(engineerA, 'documents/DOC-NEW-OWN'), record('DOC-NEW-OWN', 'ED-A', 'ORG-A')))
  await assertFails(set(ref(engineerA, 'documents/DOC-NEW-OTHER'), record('DOC-NEW-OTHER', 'ED-B', 'ORG-B')))
})

test('surveyor creates street-detail draft through owner-scoped survey queries without reading a missing child', async () => {
  const surveyor = testEnv.authenticatedContext('surveyor-a').database()

  await assertFails(get(ref(surveyor, 'surveys/SVY-ASG-SURVEYOR-A')))
  const ownSurveys = await assertSucceeds(get(query(
    ref(surveyor, 'surveys'),
    orderByChild('surveyorUid'),
    equalTo('surveyor-a'),
  )))
  assert.equal(ownSurveys.exists(), false)

  await assertSucceeds(update(ref(surveyor), {
    'surveys/SVY-ASG-SURVEYOR-A': {
      id: 'SVY-ASG-SURVEYOR-A',
      assignmentId: 'ASG-SURVEYOR-A',
      assetId: 'AST-A',
      area: 'Ward A',
      surveyorUid: 'surveyor-a',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      status: 'Draft',
      streetDetails: { name: 'Main Road', ward: 'Ward A' },
    },
    'assignments/ASG-SURVEYOR-A/surveyId': 'SVY-ASG-SURVEYOR-A',
    'assignments/ASG-SURVEYOR-A/status': 'In progress',
    'assignments/ASG-SURVEYOR-A/updatedAt': 123,
  }))

  const savedSurvey = await assertSucceeds(get(ref(surveyor, 'surveys/SVY-ASG-SURVEYOR-A')))
  assert.equal(savedSurvey.child('streetDetails/name').val(), 'Main Road')
  await assertFails(update(ref(surveyor, 'assignments/ASG-SURVEYOR-A'), {
    assignedByUid: 'surveyor-a',
  }))
})

test('surveyor can submit a complete legacy survey and the assigned department engineer can review it', async () => {
  const surveyor = testEnv.authenticatedContext('surveyor-a').database()
  const engineer = testEnv.authenticatedContext('engineer-a').database()
  const surveyId = 'SVY-ASG-SURVEYOR-A'

  await assertSucceeds(update(ref(surveyor), {
    [`surveys/${surveyId}`]: {
      id: surveyId,
      assignmentId: 'ASG-SURVEYOR-A',
      assetId: 'AST-A',
      area: 'Ward A',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      surveyorUid: 'surveyor-a',
      status: 'Submitted',
      coordinates: '12.3,45.6',
      streetDetails: { name: 'Main Road', ward: 'Ward A' },
      photos: [{ url: 'https://example.invalid/photo.jpg' }],
      submittedAt: 123,
      updatedAt: 123,
    },
    'assignments/ASG-SURVEYOR-A/status': 'Submitted',
    'assignments/ASG-SURVEYOR-A/surveyId': surveyId,
    'assignments/ASG-SURVEYOR-A/updatedAt': 123,
    'audit_logs/LOG-SURVEY-SUBMITTED': {
      id: 'LOG-SURVEY-SUBMITTED',
      action: 'SURVEY_SUBMITTED',
      actorUid: 'surveyor-a',
      timestamp: 123,
    },
  }))

  await assertSucceeds(update(ref(engineer), {
    [`surveys/${surveyId}/status`]: 'Approved',
    [`surveys/${surveyId}/reviewStatus`]: 'Approved',
    [`surveys/${surveyId}/reviewerUid`]: 'engineer-a',
    [`surveys/${surveyId}/reviewRemarks`]: '',
    [`surveys/${surveyId}/updatedAt`]: 456,
    'assignments/ASG-SURVEYOR-A/status': 'Completed',
    'assignments/ASG-SURVEYOR-A/updatedAt': 456,
    'approval_history/APH-SURVEY-APPROVED': {
      id: 'APH-SURVEY-APPROVED',
      reviewerUid: 'engineer-a',
      departmentId: 'ED-A',
      organizationId: 'ORG-A',
      outcome: 'Approved',
      createdAt: 456,
    },
    'audit_logs/LOG-SURVEY-APPROVED': {
      id: 'LOG-SURVEY-APPROVED',
      action: 'SURVEY_APPROVED',
      actorUid: 'engineer-a',
      timestamp: 456,
    },
  }))
})

test('engineer and department assignment reads require the caller department query', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const engineerA = testEnv.authenticatedContext('engineer-a').database()

  const departmentAssignments = await assertSucceeds(get(query(
    ref(departmentA, 'assignments'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  const engineerAssignments = await assertSucceeds(get(query(
    ref(engineerA, 'assignments'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))

  assert.equal(departmentAssignments.child('ASG-SURVEYOR-A').exists(), true)
  assert.equal(engineerAssignments.child('ASG-SURVEYOR-A').exists(), true)
  await assertFails(get(ref(departmentA, 'assignments')))
  await assertFails(get(ref(engineerA, 'assignments')))
  await assertFails(get(query(ref(departmentA, 'assignments'), orderByChild('departmentId'), equalTo('ORG-A'))))
  await assertFails(get(query(ref(engineerA, 'assignments'), orderByChild('assetId'), equalTo('AST-A'))))
})

test('a surveyor cannot read another surveyor assignment', async () => {
  const otherSurveyor = testEnv.authenticatedContext('surveyor-b').database()
  await assertFails(get(ref(otherSurveyor, 'assignments/ASG-SURVEYOR-A')))
})

test('survey reads and engineer reviews are scoped to the caller department', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await update(ref(context.database(), 'assignments/ASG-SURVEYOR-A'), {
      status: 'Submitted',
    })
    await set(ref(context.database(), 'surveys'), {
      'SVY-A': {
        id: 'SVY-A',
        assignmentId: 'ASG-SURVEYOR-A',
        assetId: 'AST-A',
        surveyorUid: 'surveyor-a',
        departmentId: 'ED-A',
        organizationId: 'ORG-A',
        status: 'Submitted',
      },
      'SVY-B': {
        id: 'SVY-B',
        assignmentId: 'ASG-B',
        assetId: 'AST-B',
        surveyorUid: 'surveyor-b',
        departmentId: 'ED-B',
        organizationId: 'ORG-B',
        status: 'Submitted',
      },
    })
  })

  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const engineerB = testEnv.authenticatedContext('engineer-b').database()
  const surveyorA = testEnv.authenticatedContext('surveyor-a').database()

  const departmentSurveys = await assertSucceeds(get(query(
    ref(departmentA, 'surveys'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  const surveyorSurveys = await assertSucceeds(get(query(
    ref(surveyorA, 'surveys'),
    orderByChild('surveyorUid'),
    equalTo('surveyor-a'),
  )))
  assert.deepEqual(Object.keys(departmentSurveys.val()), ['SVY-A'])
  assert.deepEqual(Object.keys(surveyorSurveys.val()), ['SVY-A'])
  await assertFails(get(ref(departmentA, 'surveys')))
  await assertFails(get(ref(engineerB, 'surveys/SVY-A')))
  await assertSucceeds(get(ref(engineerA, 'surveys/SVY-A')))
  await assertSucceeds(update(ref(engineerA, 'surveys/SVY-A'), {
    status: 'Approved',
    reviewStatus: 'Approved',
    reviewerUid: 'engineer-a',
  }))
  await assertFails(update(ref(engineerB, 'surveys/SVY-A'), {
    status: 'Approved',
    reviewerUid: 'engineer-b',
  }))
})

test('departments cannot query or directly read another department assessment', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(get(query(ref(departmentA, 'feasibility'), orderByChild('departmentId'), equalTo('ED-B'))))
  await assertFails(get(ref(departmentA, 'feasibility/TFC-B')))
})

test('departments cannot read another department project', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertSucceeds(get(ref(departmentA, 'projects/PRJ-A')))
  await assertFails(get(ref(departmentA, 'projects/PRJ-B')))
})

test('unresolved legacy assessments remain available to Super Admin but not departments', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const admin = testEnv.authenticatedContext('admin-1').database()

  await assertFails(get(ref(departmentA, 'feasibility/TFC-LEGACY')))
  await assertFails(get(ref(departmentA, 'infrastructure/AST-LEGACY')))
  await assertSucceeds(get(ref(engineerA, 'feasibility/TFC-LEGACY')))
  const allRecords = await assertSucceeds(get(ref(admin, 'feasibility')))
  assert.equal(allRecords.child('TFC-LEGACY').exists(), true)
  const allAssets = await assertSucceeds(get(ref(admin, 'infrastructure')))
  assert.equal(allAssets.child('AST-LEGACY').exists(), true)
})

test('engineers cannot create an assessment for another department asset', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  await assertFails(set(ref(engineerA, 'feasibility/TFC-CROSS'), {
    id: 'TFC-CROSS',
    assetId: 'AST-B',
    departmentId: 'ED-B',
    engineerUid: 'engineer-a',
    createdByUid: 'engineer-a',
    proposedSolution: 'Must be rejected',
    verdict: 'Technically Feasible',
    status: 'Approved',
  }))
})

test('an assessment project must reference the same asset and department', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  await assertFails(set(ref(engineerA, 'feasibility/TFC-MISMATCH'), {
    id: 'TFC-MISMATCH',
    assetId: 'AST-A',
    departmentId: 'ED-A',
    projectId: 'PRJ-B',
    engineerUid: 'engineer-a',
    createdByUid: 'engineer-a',
    proposedSolution: 'Must be rejected',
    verdict: 'Technically Feasible',
    status: 'Approved',
  }))
})

test('approved engineers can create and read a department-owned assessment', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const record = {
    id: 'TFC-NEW',
    assetId: 'AST-A',
    departmentId: 'ED-A',
    projectId: 'PRJ-A',
    engineerUid: 'engineer-a',
    createdByUid: 'engineer-a',
    proposedSolution: 'Verified solution',
    verdict: 'Technically Feasible',
    status: 'Approved',
  }

  await assertSucceeds(set(ref(engineerA, 'feasibility/TFC-NEW'), record))
  const ownRecords = await assertSucceeds(get(query(ref(engineerA, 'feasibility'), orderByChild('engineerUid'), equalTo('engineer-a'))))
  assert.equal(ownRecords.child('TFC-NEW').child('id').val(), 'TFC-NEW')
  assert.equal(ownRecords.child('TFC-NEW').child('assetId').val(), 'AST-A')
  assert.equal(ownRecords.child('TFC-NEW').child('proposedSolution').val(), 'Verified solution')
  assert.equal(Object.keys(ownRecords.val()).length, 3)

  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const departmentRecords = await assertSucceeds(get(query(
    ref(departmentA, 'feasibility'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  assert.equal(Object.keys(departmentRecords.val()).length, 2)
  assert.equal(departmentRecords.child('TFC-NEW').child('id').val(), 'TFC-NEW')
})

test('engineers can dispatch assignments only within their department ID', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const assignment = {
    id: 'ASG-NEW',
    assetId: 'AST-A',
    name: 'New inspection',
    area: 'Ward A',
    type: 'Risk assessment',
    priority: 'High',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    surveyorUid: 'surveyor-a',
    assignedByUid: 'engineer-a',
    status: 'Assigned',
  }

  await assertSucceeds(set(ref(engineerA, 'assignments/ASG-NEW'), assignment))
  await assertFails(set(ref(engineerA, 'assignments/ASG-CROSS'), {
    ...assignment,
    id: 'ASG-CROSS',
    departmentId: 'ED-B',
    assetId: 'AST-B',
  }))
  await assertFails(set(ref(engineerA, 'assignments/ASG-UNVERIFIED'), {
    ...assignment,
    id: 'ASG-UNVERIFIED',
    surveyorUid: 'surveyor-unverified',
  }))
})

test('departments can create projects in their department but not their organization alias', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertSucceeds(set(ref(departmentA, 'projects/PRJ-NEW'), {
    id: 'PRJ-NEW',
    name: 'Project New',
    status: 'Planned',
    departmentId: 'ED-A',
    assetId: 'AST-A',
    budget: '1',
    deadline: '2030-01-01',
  }))
  await assertFails(set(ref(departmentA, 'projects/PRJ-WRONG'), {
    id: 'PRJ-WRONG',
    name: 'Wrong-owner project',
    status: 'Planned',
    departmentId: 'ORG-A',
    assetId: 'AST-A',
    budget: '1',
    deadline: '2030-01-01',
  }))
})

test('CSV and printable report exports use the same authorized assessment dataset', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const snapshot = await assertSucceeds(get(query(
    ref(departmentA, 'feasibility'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  const records = Object.entries(snapshot.val()).map(([id, record]) => ({ id, ...record }))
  const columns = [
    { key: 'id', label: 'TFC ID' },
    { key: 'assetId', label: 'Asset ID' },
    { key: 'proposedSolution', label: 'Proposed Solution' },
  ]

  const csv = generateCsvContent(records, columns, {
    title: 'Technical Feasibility Report',
    organization: 'Department A',
    organizationId: 'ED-A',
  })
  const printable = generatePrintableReportHtml({
    title: 'Technical Feasibility Report',
    organization: 'Department A',
    organizationId: 'ED-A',
    jurisdiction: 'Department A',
    summary: 'Authorized assessments',
  }, columns, records)

  assert.match(csv, /TFC-A/)
  assert.match(csv, /AST-A/)
  assert.match(csv, /Solution A/)
  assert.match(printable, /TFC-A/)
  assert.match(printable, /AST-A/)
  assert.match(printable, /Solution A/)
  assert.doesNotMatch(csv, /TFC-B/)
  assert.doesNotMatch(printable, /TFC-B/)
})

test('users cannot modify their own trusted organization or department membership', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const unassignedEngineer = testEnv.authenticatedContext('unassigned-engineer').database()
  await assertFails(update(ref(departmentA, 'users/dept-a'), {
    departmentId: 'ED-B',
    organizationId: 'ED-B',
  }))
  await assertFails(update(ref(unassignedEngineer, 'users/unassigned-engineer'), {
    departmentId: 'ED-A',
    organizationId: 'ED-A',
  }))
})

test('Super Admin can assign trusted membership after verification', async () => {
  const admin = testEnv.authenticatedContext('admin-1').database()
  await assertSucceeds(update(ref(admin, 'users/engineer-a'), {
    departmentId: 'ED-B',
    organizationId: 'ED-B',
  }))
})

test('department users cannot change asset ownership', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(update(ref(departmentA, 'infrastructure/AST-A'), { departmentId: 'ED-B' }))
})

test('department asset duplicate checks use the authorized department query, not a direct missing-key read', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(get(ref(departmentA, 'infrastructure/AST-NOT-REGISTERED')))

  const scopedAssets = await assertSucceeds(get(query(
    ref(departmentA, 'infrastructure'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  assert.equal(scopedAssets.child('AST-NOT-REGISTERED').exists(), false)
})

test('new assets require the authenticated member department', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  await assertSucceeds(set(ref(engineerA, 'infrastructure/AST-NEW'), {
    id: 'AST-NEW',
    assetId: 'AST-NEW',
    name: 'New asset',
    type: 'Pole',
    status: 'Active',
    departmentId: 'ED-A',
    departmentOwnershipVerifiedBy: 'engineer-a',
    departmentOwnershipVerifiedAt: 1,
  }))
  await assertFails(set(ref(engineerA, 'infrastructure/AST-WRONG'), {
    id: 'AST-WRONG',
    assetId: 'AST-WRONG',
    name: 'Wrong-owner asset',
    type: 'Pole',
    status: 'Active',
    departmentId: 'ED-B',
    departmentOwnershipVerifiedBy: 'engineer-a',
    departmentOwnershipVerifiedAt: 1,
  }))
})

test('Super Admin ownership correction records verifier and timestamp', async () => {
  const admin = testEnv.authenticatedContext('admin-1').database()
  await assertSucceeds(update(ref(admin, 'infrastructure/AST-A'), {
    departmentId: 'ED-B',
    departmentOwnershipVerifiedBy: 'admin-1',
    departmentOwnershipVerifiedAt: 2,
  }))
})

test('Super Admin can read all assessments and unresolved legacy data', async () => {
  const admin = testEnv.authenticatedContext('admin-1').database()
  const allRecords = await assertSucceeds(get(ref(admin, 'feasibility')))
  assert.deepEqual(Object.keys(allRecords.val()).sort(), ['TFC-A', 'TFC-B', 'TFC-LEGACY'])
})
