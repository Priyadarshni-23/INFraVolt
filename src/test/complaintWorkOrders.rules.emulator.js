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

const projectId = 'demo-infravolt-complaint-work-orders'
const databasePort = Number(process.env.FIREBASE_DATABASE_EMULATOR_PORT || 9000)
const databaseRulesFile = process.env.FIREBASE_DATABASE_RULES_FILE || 'database.rules.merged.json'
let testEnv

const departmentProfile = (uid, departmentId, organizationId) => ({
  uid,
  role: 'department',
  accountStatus: 'active',
  departmentId,
  organizationId,
})

const engineerProfile = (uid, departmentId, organizationId) => ({
  uid,
  role: 'engineer',
  accountStatus: 'active',
  departmentId,
  organizationId,
})

const surveyorProfile = (uid, departmentId, organizationId, verified = true) => ({
  uid,
  role: 'field_surveyor',
  accountStatus: 'active',
  departmentId,
  organizationId,
  identityVerified: verified,
  employmentVerified: verified,
})

const complaintWorkOrder = {
  id: 'CWO-TEST-1',
  complaintId: 'CMP-TEST-1',
  referenceNumber: 'IVC-2026-8K4M2P',
  title: 'Damaged pole near bus stand',
  category: 'Damaged electric pole',
  description: 'The pole is leaning toward the road.',
  address: {
    street: 'Station Road',
    area: 'Shivaji Nagar',
    city: 'Pune',
    district: 'Pune',
    state: 'Maharashtra',
    postalCode: '411005',
  },
  coordinates: { latitude: 18.5204, longitude: 73.8567 },
  departmentId: 'ED-A',
  organizationId: 'ORG-A',
  status: 'PENDING_ENGINEER_ASSIGNMENT',
  instructions: 'Inspect the base and make the area safe.',
  priority: 'High',
  createdByUid: 'dept-a',
  createdAt: 100,
  updatedAt: 100,
}
const phoneTrackingKey = 'a'.repeat(64)
const emailTrackingKey = 'b'.repeat(64)
const approvedComplaint = {
  id: 'CMP-TEST-1',
  referenceNumber: 'IVC-2026-8K4M2P',
  citizenName: 'Test Citizen',
  citizenPhone: '9876543210',
  citizenEmail: 'citizen@example.test',
  title: 'Damaged pole near bus stand',
  category: 'Damaged electric pole',
  description: 'The pole is leaning toward the road.',
  noticedAt: '2026-12-17T09:00',
  address: {
    street: 'Station Road',
    area: 'Shivaji Nagar',
    city: 'Pune',
    district: 'Pune',
    state: 'Maharashtra',
    postalCode: '411005',
  },
  coordinates: { latitude: 18.5204, longitude: 73.8567 },
  status: 'Forwarded to Department',
  reviewStatus: 'Approved',
  isForwardedToDepartment: true,
  assignedDepartmentId: 'ED-A',
  assignedOrganizationId: 'ORG-A',
  assignedDepartmentName: 'ED-A',
  forwardedBy: 'admin-1',
  forwardedAt: 200,
  approvedBy: 'admin-1',
  approvedAt: 150,
  publicRemarks: 'Forwarded to the Department.',
  trackingKeys: { phoneKey: phoneTrackingKey, emailKey: emailTrackingKey },
  rateLimitKey: 'c'.repeat(64),
  dedupeKey: 'd'.repeat(64),
  submittedAt: 100,
  createdAt: 100,
  updatedAt: 200,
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
    await set(ref(context.database(), '/'), {
      users: {
        'dept-a': departmentProfile('dept-a', 'ED-A', 'ORG-A'),
        'engineer-a': engineerProfile('engineer-a', 'ED-A', 'ORG-A'),
        'engineer-b': engineerProfile('engineer-b', 'ED-B', 'ORG-B'),
        'surveyor-a': surveyorProfile('surveyor-a', 'ED-A', 'ORG-A'),
        'surveyor-b': surveyorProfile('surveyor-b', 'ED-B', 'ORG-B'),
        'unverified-surveyor': surveyorProfile('unverified-surveyor', 'ED-A', 'ORG-A', false),
        'admin-1': { uid: 'admin-1', role: 'super_admin', accountStatus: 'active' },
      },
      departments: {
        'ED-A': { id: 'ED-A', organizationId: 'ORG-A', status: 'Active', verificationStatus: 'APPROVED' },
        'ED-B': { id: 'ED-B', organizationId: 'ORG-B', status: 'Active', verificationStatus: 'APPROVED' },
      },
      citizen_complaints: {
        'CMP-TEST-1': approvedComplaint,
      },
      citizen_complaint_tracking: {
        [phoneTrackingKey]: {
          referenceNumber: approvedComplaint.referenceNumber,
          category: approvedComplaint.category,
          status: approvedComplaint.status,
          resolutionStatus: 'Forwarded to Department',
          publicRemarks: approvedComplaint.publicRemarks,
          submittedAt: approvedComplaint.submittedAt,
          updatedAt: approvedComplaint.updatedAt,
        },
        [emailTrackingKey]: {
          referenceNumber: approvedComplaint.referenceNumber,
          category: approvedComplaint.category,
          status: approvedComplaint.status,
          resolutionStatus: 'Forwarded to Department',
          publicRemarks: approvedComplaint.publicRemarks,
          submittedAt: approvedComplaint.submittedAt,
          updatedAt: approvedComplaint.updatedAt,
        },
      },
    })
  })
})

after(async () => {
  await testEnv?.cleanup()
})

async function seedWorkOrder(path, workOrder) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await set(ref(context.database(), path), workOrder)
  })
}

test('Department can dispatch approved complaint work only into its own organization scope', async () => {
  const departmentDb = testEnv.authenticatedContext('dept-a').database()
  await assertSucceeds(set(ref(departmentDb, 'complaint_work_orders/CWO-TEST-1'), complaintWorkOrder))

  const workOrderId = 'CWO-CMP-TEST-1'
  const dispatchRemark = 'Dispatched to the organization engineering team for field work.'
  const history = {
    id: 'evt-dispatch',
    status: 'In Progress',
    timestamp: 250,
    publicRemark: dispatchRemark,
    actorRoleLabel: 'ED-A',
  }
  const audit = {
    id: 'aud-dispatch',
    complaintId: 'CMP-TEST-1',
    referenceNumber: approvedComplaint.referenceNumber,
    adminUid: 'dept-a',
    actorUid: 'dept-a',
    actorRole: 'department',
    action: 'DEPARTMENT_DISPATCHED_TO_ENGINEERING',
    previousStatus: 'Forwarded to Department',
    newStatus: 'In Progress',
    remarks: dispatchRemark,
    publicRemarks: dispatchRemark,
    timestamp: 250,
    recordedAtMs: 250,
  }
  const dispatchUpdates = {
    [`complaint_work_orders/${workOrderId}`]: {
      ...complaintWorkOrder,
      id: workOrderId,
      createdAt: 250,
      updatedAt: 250,
    },
    'citizen_complaints/CMP-TEST-1/fieldWorkOrderId': workOrderId,
    'citizen_complaints/CMP-TEST-1/status': 'In Progress',
    'citizen_complaints/CMP-TEST-1/resolutionStatus': 'In Progress',
    'citizen_complaints/CMP-TEST-1/publicRemarks': dispatchRemark,
    'citizen_complaints/CMP-TEST-1/departmentProgress': 'Dispatched to engineering team',
    'citizen_complaints/CMP-TEST-1/departmentRemarks': dispatchRemark,
    'citizen_complaints/CMP-TEST-1/departmentUpdatedBy': 'dept-a',
    'citizen_complaints/CMP-TEST-1/departmentUpdatedAt': 250,
    'citizen_complaints/CMP-TEST-1/updatedAt': 250,
    'citizen_complaints/CMP-TEST-1/statusHistory/evt-dispatch': history,
    'citizen_complaint_audit_logs/CMP-TEST-1/aud-dispatch': audit,
  }
  for (const trackingKey of [phoneTrackingKey, emailTrackingKey]) {
    dispatchUpdates[`citizen_complaint_tracking/${trackingKey}/status`] = 'In Progress'
    dispatchUpdates[`citizen_complaint_tracking/${trackingKey}/resolutionStatus`] = 'In Progress'
    dispatchUpdates[`citizen_complaint_tracking/${trackingKey}/publicRemarks`] = dispatchRemark
    dispatchUpdates[`citizen_complaint_tracking/${trackingKey}/departmentProgress`] = 'Dispatched to engineering team'
    dispatchUpdates[`citizen_complaint_tracking/${trackingKey}/updatedAt`] = 250
    dispatchUpdates[`citizen_complaint_tracking/${trackingKey}/statusHistory/evt-dispatch`] = history
  }
  await assertSucceeds(update(ref(departmentDb), dispatchUpdates))

  const crossOrganization = {
    ...complaintWorkOrder,
    id: 'CWO-CROSS-ORG',
    organizationId: 'ORG-B',
  }
  await assertFails(set(ref(departmentDb, 'complaint_work_orders/CWO-CROSS-ORG'), crossOrganization))
})

test('Engineers read their organization queue and cannot read another organization queue', async () => {
  await seedWorkOrder('complaint_work_orders/CWO-TEST-1', complaintWorkOrder)

  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const engineerB = testEnv.authenticatedContext('engineer-b').database()
  const ownQueue = query(ref(engineerA, 'complaint_work_orders'), orderByChild('organizationId'), equalTo('ORG-A'))
  const crossQueue = query(ref(engineerB, 'complaint_work_orders'), orderByChild('organizationId'), equalTo('ORG-A'))

  const result = await assertSucceeds(get(ownQueue))
  assert.equal(result.size, 1)
  await assertFails(get(crossQueue))
})

test('Engineer can assign only an active verified Surveyor in the same organization', async () => {
  await seedWorkOrder('complaint_work_orders/CWO-TEST-1', complaintWorkOrder)
  const engineerDb = testEnv.authenticatedContext('engineer-a').database()

  await assertSucceeds(update(ref(engineerDb, 'complaint_work_orders/CWO-TEST-1'), {
    status: 'ASSIGNED_TO_SURVEYOR',
    assignedEngineerUid: 'engineer-a',
    assignedEngineerName: 'Engineer A',
    assignedSurveyorUid: 'surveyor-a',
    assignedSurveyorName: 'Surveyor A',
    assignedAt: 200,
    updatedAt: 200,
  }))

  await seedWorkOrder('complaint_work_orders/CWO-CROSS-ORG', {
    ...complaintWorkOrder,
    id: 'CWO-CROSS-ORG',
  })
  await assertFails(update(ref(engineerDb, 'complaint_work_orders/CWO-CROSS-ORG'), {
    status: 'ASSIGNED_TO_SURVEYOR',
    assignedEngineerUid: 'engineer-a',
    assignedEngineerName: 'Engineer A',
    assignedSurveyorUid: 'surveyor-b',
    assignedSurveyorName: 'Surveyor B',
    assignedAt: 201,
    updatedAt: 201,
  }))
})

test('Only the assigned verified Surveyor can save the complaint survey and complete it with findings', async () => {
  await seedWorkOrder('complaint_work_orders/CWO-TEST-1', {
    ...complaintWorkOrder,
    status: 'ASSIGNED_TO_SURVEYOR',
    assignedEngineerUid: 'engineer-a',
    assignedEngineerName: 'Engineer A',
    assignedSurveyorUid: 'surveyor-a',
    assignedSurveyorName: 'Surveyor A',
    assignedAt: 200,
  })
  const surveyorA = testEnv.authenticatedContext('surveyor-a').database()
  const surveyorB = testEnv.authenticatedContext('surveyor-b').database()
  const ownTasks = query(ref(surveyorA, 'complaint_work_orders'), orderByChild('assignedSurveyorUid'), equalTo('surveyor-a'))
  assert.equal((await assertSucceeds(get(ownTasks))).size, 1)

  await assertFails(update(ref(surveyorB, 'complaint_work_orders/CWO-TEST-1'), {
    status: 'IN_PROGRESS',
    updatedAt: 300,
  }))
  await assertSucceeds(update(ref(surveyorA, 'complaint_work_orders/CWO-TEST-1'), {
    status: 'IN_PROGRESS',
    workStartedAt: 300,
    updatedAt: 300,
  }))

  const surveyDraft = {
    id: 'SVY-CWO-TEST-1',
    workOrderId: 'CWO-TEST-1',
    assignmentId: 'CWO-TEST-1',
    assetId: '',
    area: 'Shivaji Nagar',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    surveyorUid: 'surveyor-a',
    status: 'Draft',
    coordinates: '18.5204, 73.8567',
    observations: 'Pole base inspected.',
    streetDetails: { name: 'Station Road', ward: 'Shivaji Nagar' },
    photos: [],
  }
  await assertSucceeds(update(ref(surveyorA), {
    'complaint_work_orders/CWO-TEST-1/survey': surveyDraft,
    'complaint_work_orders/CWO-TEST-1/updatedAt': 350,
  }))
  await assertFails(update(ref(surveyorB, 'complaint_work_orders/CWO-TEST-1'), {
    'survey/observations': 'Changed by another Surveyor.',
  }))
  await assertFails(update(ref(surveyorA, 'complaint_work_orders/CWO-TEST-1'), {
    'survey/citizenPhone': '9876543210',
  }))
  await assertFails(update(ref(surveyorA, 'complaint_work_orders/CWO-TEST-1'), {
    status: 'COMPLETED',
    completionRemarks: 'Field survey submitted.',
    completedAt: 400,
    updatedAt: 400,
  }))
  await assertSucceeds(update(ref(surveyorA), {
    'complaint_work_orders/CWO-TEST-1/survey': { ...surveyDraft, status: 'Submitted' },
    'complaint_work_orders/CWO-TEST-1/status': 'COMPLETED',
    'complaint_work_orders/CWO-TEST-1/completionRemarks': 'Pole base inspected and secured.',
    'complaint_work_orders/CWO-TEST-1/completedAt': 401,
    'complaint_work_orders/CWO-TEST-1/updatedAt': 401,
  }))
})

test('Work orders cannot expose citizen contact fields or be assigned to an unverified Surveyor', async () => {
  const departmentDb = testEnv.authenticatedContext('dept-a').database()
  await assertFails(set(ref(departmentDb, 'complaint_work_orders/CWO-PII'), {
    ...complaintWorkOrder,
    id: 'CWO-PII',
    citizenPhone: '9876543210',
  }))

  await seedWorkOrder('complaint_work_orders/CWO-UNVERIFIED', {
    ...complaintWorkOrder,
    id: 'CWO-UNVERIFIED',
  })
  const engineerDb = testEnv.authenticatedContext('engineer-a').database()
  await assertFails(update(ref(engineerDb, 'complaint_work_orders/CWO-UNVERIFIED'), {
    status: 'ASSIGNED_TO_SURVEYOR',
    assignedEngineerUid: 'engineer-a',
    assignedEngineerName: 'Engineer A',
    assignedSurveyorUid: 'unverified-surveyor',
    assignedSurveyorName: 'Unverified Surveyor',
    assignedAt: 500,
    updatedAt: 500,
  }))
})
