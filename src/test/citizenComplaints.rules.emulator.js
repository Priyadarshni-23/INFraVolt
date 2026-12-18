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
  serverTimestamp,
  set,
  update,
} from 'firebase/database'
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  approveCitizenComplaint,
  computeDedupeKey,
  computeRateLimitKey,
  computeTrackingLookupKeys,
  forwardComplaintToDepartment,
  submitCitizenComplaint,
  updateDepartmentComplaintProgress,
} from '../services/firebase/citizenComplaintService.js'

const projectId = 'demo-infravolt-citizen-complaints'
const databasePort = Number(process.env.FIREBASE_DATABASE_EMULATOR_PORT || 9000)
const databaseRulesFile = process.env.FIREBASE_DATABASE_RULES_FILE || 'database.rules.merged.json'
let testEnv

const baseData = {
  users: {
    'admin-1': {
      uid: 'admin-1',
      email: 'admin-1@example.invalid',
      role: 'super_admin',
      accountStatus: 'active',
    },
    'dept-a': {
      uid: 'dept-a',
      email: 'dept-a@example.invalid',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ED-A',
    },
    'dept-b': {
      uid: 'dept-b',
      email: 'dept-b@example.invalid',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-B',
      organizationId: 'ED-B',
    },
    'engineer-a': {
      uid: 'engineer-a',
      email: 'engineer-a@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ED-A',
    },
    'surveyor-a': {
      uid: 'surveyor-a',
      email: 'surveyor-a@example.invalid',
      role: 'field_surveyor',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ED-A',
    },
  },
  departments: {
    'ED-A': { id: 'ED-A', name: 'Pune West Electricity Dept', status: 'Active', verificationStatus: 'APPROVED' },
    'ED-B': { id: 'ED-B', name: 'Pune East Electricity Dept', status: 'Active', verificationStatus: 'APPROVED' },
    'ED-SUSPENDED': { id: 'ED-SUSPENDED', name: 'Suspended Dept', status: 'Suspended', verificationStatus: 'SUSPENDED' },
  },
}

async function buildSubmissionMultiPath({
  complaintId = 'CMP-TEST-00000001',
  referenceNumber = 'IVC-2026-8K4M2P',
  email = 'citizen@example.com',
  phone = '+91 9876543210',
  title = 'Damaged pole near bus stand',
  overrides = {},
} = {}) {
  const trackingKeys = await computeTrackingLookupKeys(referenceNumber, { phone, email })
  const rateLimitKey = await computeRateLimitKey(email, phone)
  const dedupeKey = await computeDedupeKey({
    citizenEmail: email,
    category: COMPLAINT_CATEGORIES[0],
    title,
    coordinates: { latitude: 18.5204, longitude: 73.8567 },
  })

  const complaint = {
    id: complaintId,
    referenceNumber,
    citizenName: 'Ravi Deshmukh',
    citizenPhone: phone,
    citizenEmail: email,
    title,
    category: COMPLAINT_CATEGORIES[0],
    referenceImageId: 'damaged-pole',
    description: 'Concrete electric pole cracked near the main bus stand.',
    noticedAt: '2026-12-16T08:00',
    address: {
      houseNumber: '12',
      street: 'Station Road',
      area: 'Shivajinagar',
      city: 'Pune',
      district: 'Pune',
      state: 'Maharashtra',
      postalCode: '411005',
    },
    coordinates: { latitude: 18.5204, longitude: 73.8567 },
    status: COMPLAINT_STATUSES.SUBMITTED,
    reviewStatus: 'Pending',
    isForwardedToDepartment: false,
    publicRemarks: 'Complaint received and awaiting Super Admin verification.',
    trackingKeys,
    rateLimitKey,
    dedupeKey,
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  }

  const tracking = {
    referenceNumber,
    category: COMPLAINT_CATEGORIES[0],
    status: COMPLAINT_STATUSES.SUBMITTED,
    resolutionStatus: 'Pending Verification',
    publicRemarks: 'Complaint received and awaiting Super Admin verification.',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }

  return {
    complaintId,
    referenceNumber,
    trackingKeys,
    rateLimitKey,
    dedupeKey,
    updates: {
      [`citizen_complaints/${complaintId}`]: complaint,
      [`citizen_complaint_tracking/${trackingKeys.phoneKey}`]: tracking,
      [`citizen_complaint_tracking/${trackingKeys.emailKey}`]: tracking,
      [`citizen_complaint_rate_limits/${rateLimitKey}`]: { lastSubmittedAt: serverTimestamp() },
      [`citizen_complaint_dedupe/${dedupeKey}`]: { createdAt: serverTimestamp() },
    },
  }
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
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await set(ref(ctx.database(), '/'), baseData)
  })
})

after(async () => {
  await testEnv?.cleanup()
})

test('RTDB Rules: unauthenticated citizen can submit valid complaint, cannot list complaints, and can track only via SHA-256 key', async () => {
  const publicDb = testEnv.unauthenticatedContext().database()
  const sub = await buildSubmissionMultiPath()

  await assertSucceeds(update(ref(publicDb), sub.updates))

  // Public cannot read complaint collection or individual complaint
  await assertFails(get(ref(publicDb, 'citizen_complaints')))
  await assertFails(get(ref(publicDb, `citizen_complaints/${sub.complaintId}`)))

  // Public cannot list tracking collection, rate limits, dedupe, or audit logs
  await assertFails(get(ref(publicDb, 'citizen_complaint_tracking')))
  await assertFails(get(ref(publicDb, `citizen_complaint_rate_limits/${sub.rateLimitKey}`)))
  await assertFails(get(ref(publicDb, `citizen_complaint_dedupe/${sub.dedupeKey}`)))
  await assertFails(get(ref(publicDb, `citizen_complaint_audit_logs/${sub.complaintId}`)))

  // Public cannot read complaint_photos collection or individual complaint photo slots
  await assertFails(get(ref(publicDb, 'citizen_complaint_photos')))
  await assertFails(get(ref(publicDb, `citizen_complaint_photos/${sub.complaintId}`)))
  await assertFails(get(ref(publicDb, `citizen_complaint_photos/${sub.complaintId}/photo-1`)))

  // Public CAN read exact tracking projection using matching SHA-256 key, and it never contains photos
  const tracked = await assertSucceeds(get(ref(publicDb, `citizen_complaint_tracking/${sub.trackingKeys.phoneKey}`)))
  assert.equal(tracked.val().referenceNumber, sub.referenceNumber)
  assert.equal(tracked.val().citizenName, undefined)
  assert.equal(tracked.val().photos, undefined)

  // Public CANNOT write to legacy photo path or inject photo fields (photos, photoCount, dataUrl, downloadURL, storagePath) on new complaints
  await assertFails(set(ref(publicDb, `citizen_complaint_photos/${sub.complaintId}/photo-1`), {
    photoId: 'photo-1-aabbccdd',
    dataUrl: 'data:image/jpeg;base64,AAAA',
  }))

  for (const [suffix, badField] of [
    ['PHOTONODE', { photos: { 'photo-1': { fileName: 'a.jpg' } } }],
    ['PHOTOCNT1', { photoCount: 1 }],
    ['DATAURL01', { dataUrl: 'data:image/jpeg;base64,AAAA' }],
    ['DLURL0001', { downloadURL: 'https://example.com/a.jpg' }],
    ['STRPATH01', { storagePath: 'citizen_complaints/x/y.jpg' }],
  ]) {
    const rejectedSub = await buildSubmissionMultiPath({
      complaintId: `CMP-TEST-${suffix}`,
      referenceNumber: `IVC-2026-${suffix.slice(0, 6)}`,
      email: `${suffix.toLowerCase()}@example.com`,
      phone: '+91 9822223300',
      overrides: badField,
    })
    await assertFails(update(ref(publicDb), rejectedSub.updates))
  }

  // Public CANNOT update existing tracking or complaint
  await assertFails(update(ref(publicDb, `citizen_complaint_tracking/${sub.trackingKeys.phoneKey}`), { status: 'Approved' }))
  await assertFails(update(ref(publicDb, `citizen_complaints/${sub.complaintId}`), { status: 'Approved' }))
})

test('RTDB Rules: public submission enforces rate limiting, duplicate prevention, and forbids admin fields', async () => {
  const publicDb = testEnv.unauthenticatedContext().database()

  // Cannot inject Approved status or assignedDepartmentId on creation
  const forged = await buildSubmissionMultiPath({
    complaintId: 'CMP-TEST-FORGED01',
    referenceNumber: 'IVC-2026-FORG23',
    overrides: {
      status: COMPLAINT_STATUSES.APPROVED,
      reviewStatus: 'Approved',
      assignedDepartmentId: 'ED-A',
    },
  })
  await assertFails(update(ref(publicDb), forged.updates))

  // Valid first submission succeeds
  const first = await buildSubmissionMultiPath({
    complaintId: 'CMP-TEST-RATE0001',
    referenceNumber: 'IVC-2026-RATE23',
  })
  await assertSucceeds(update(ref(publicDb), first.updates))

  // Rapid second submission within 60s for same contact fails rate limit
  const second = await buildSubmissionMultiPath({
    complaintId: 'CMP-TEST-RATE0002',
    referenceNumber: 'IVC-2026-RATE24',
    title: 'Another issue on same street',
  })
  await assertFails(update(ref(publicDb), second.updates))
})

test('RTDB Rules: Super Admin verification workflow, duplicate prevention, and Department isolation', async () => {
  const publicDb = testEnv.unauthenticatedContext().database()
  const adminDb = testEnv.authenticatedContext('admin-1', { role: 'super_admin', accountStatus: 'active' }).database()
  const deptADb = testEnv.authenticatedContext('dept-a', { role: 'department', accountStatus: 'active', departmentId: 'ED-A' }).database()
  const deptBDb = testEnv.authenticatedContext('dept-b', { role: 'department', accountStatus: 'active', departmentId: 'ED-B' }).database()
  const engineerDb = testEnv.authenticatedContext('engineer-a', { role: 'engineer', accountStatus: 'active', departmentId: 'ED-A' }).database()
  const surveyorDb = testEnv.authenticatedContext('surveyor-a', { role: 'field_surveyor', accountStatus: 'active', departmentId: 'ED-A' }).database()

  const sub = await buildSubmissionMultiPath()
  await assertSucceeds(update(ref(publicDb), sub.updates))

  // Pending complaint MUST NOT be readable by Department A, Engineer, or Surveyor; Super Admin CAN read complaint + referenceImageId
  await assertFails(get(ref(deptADb, `citizen_complaints/${sub.complaintId}`)))
  await assertFails(get(ref(engineerDb, `citizen_complaints/${sub.complaintId}`)))
  await assertFails(get(ref(surveyorDb, `citizen_complaints/${sub.complaintId}`)))
  const adminComplaint = await assertSucceeds(get(ref(adminDb, `citizen_complaints/${sub.complaintId}`)))
  assert.equal(adminComplaint.val().referenceImageId, 'damaged-pole')
  const deptAEmptyQuery = await assertSucceeds(
    get(query(ref(deptADb, 'citizen_complaints'), orderByChild('assignedDepartmentId'), equalTo('ED-A'))),
  )
  assert.equal(deptAEmptyQuery.exists(), false)

  // Super Admin approves complaint
  await assertSucceeds(update(ref(adminDb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.APPROVED,
    reviewStatus: 'Approved',
    approvedBy: 'admin-1',
    approvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  // Duplicate approval fails at rules level
  await assertFails(update(ref(adminDb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.APPROVED,
    reviewStatus: 'Approved',
    approvedBy: 'admin-1',
    approvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  // Cannot forward to suspended department
  await assertFails(update(ref(adminDb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT,
    reviewStatus: 'Approved',
    isForwardedToDepartment: true,
    assignedDepartmentId: 'ED-SUSPENDED',
    assignedOrganizationId: 'ED-SUSPENDED',
    forwardedBy: 'admin-1',
    forwardedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  // Forward to approved ED-A succeeds
  await assertSucceeds(update(ref(adminDb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT,
    reviewStatus: 'Approved',
    isForwardedToDepartment: true,
    assignedDepartmentId: 'ED-A',
    assignedOrganizationId: 'ED-A',
    assignedDepartmentName: 'Pune West Electricity Dept',
    forwardedBy: 'admin-1',
    forwardedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  // Duplicate forwarding fails
  await assertFails(update(ref(adminDb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT,
    isForwardedToDepartment: true,
    assignedDepartmentId: 'ED-B',
    forwardedBy: 'admin-1',
    forwardedAt: serverTimestamp(),
  }))

  // Department A can now read complaint and update progress; Department B / Engineer / Surveyor are denied
  const deptAComplaint = await assertSucceeds(get(ref(deptADb, `citizen_complaints/${sub.complaintId}`)))
  assert.equal(deptAComplaint.val().referenceImageId, 'damaged-pole')
  await assertFails(get(ref(deptBDb, `citizen_complaints/${sub.complaintId}`)))
  await assertFails(get(ref(engineerDb, `citizen_complaints/${sub.complaintId}`)))
  await assertFails(get(ref(surveyorDb, `citizen_complaints/${sub.complaintId}`)))
  await assertFails(update(ref(deptBDb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.IN_PROGRESS,
    departmentUpdatedBy: 'dept-b',
    departmentUpdatedAt: serverTimestamp(),
    departmentRemarks: 'Unauthorized update',
  }))

  // Department A marks In Progress and then Resolved
  await assertSucceeds(update(ref(deptADb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.IN_PROGRESS,
    departmentUpdatedBy: 'dept-a',
    departmentUpdatedAt: serverTimestamp(),
    departmentRemarks: 'Inspection crew dispatched to site.',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(update(ref(deptADb, `citizen_complaints/${sub.complaintId}`), {
    status: COMPLAINT_STATUSES.RESOLVED,
    departmentUpdatedBy: 'dept-a',
    departmentUpdatedAt: serverTimestamp(),
    resolvedBy: 'dept-a',
    resolvedAt: serverTimestamp(),
    departmentRemarks: 'Pole replaced and line secured.',
    updatedAt: serverTimestamp(),
  }))

  // Public tracking node rejects unapproved extra fields ($other: false)
  const badSub = await buildSubmissionMultiPath({
    complaintId: 'CMP-TEST-00000009',
    referenceNumber: 'IVC-2026-9P2M4K',
    email: 'other-citizen@example.com',
    phone: '+91 9811112222',
  })
  badSub.updates[`citizen_complaint_tracking/${badSub.trackingKeys.phoneKey}`].unexpectedField = 'injected'
  await assertFails(update(ref(publicDb), badSub.updates))
})

test('RTDB End-to-End: submitCitizenComplaint without photos stores referenceImageId only, Super Admin approves & forwards, Department retrieves & resolves', async () => {
  const publicDb = testEnv.unauthenticatedContext().database()
  const adminDb = testEnv.authenticatedContext('admin-1', { role: 'super_admin', accountStatus: 'active' }).database()
  const deptADb = testEnv.authenticatedContext('dept-a', { role: 'department', accountStatus: 'active', departmentId: 'ED-A' }).database()
  const deptBDb = testEnv.authenticatedContext('dept-b', { role: 'department', accountStatus: 'active', departmentId: 'ED-B' }).database()
  const engineerDb = testEnv.authenticatedContext('engineer-a', { role: 'engineer', accountStatus: 'active', departmentId: 'ED-A' }).database()

  const submitted = await submitCitizenComplaint(
    {
      citizenName: 'Suresh Patil',
      citizenPhone: '+91 9823012345',
      citizenEmail: 'suresh.patil@example.com',
      title: 'Exposed cable junction box near market',
      category: COMPLAINT_CATEGORIES[3],
      description: 'Distribution box cover is broken and live wires are exposed near pavement.',
      noticedAt: '2026-12-16T10:15',
      address: {
        houseNumber: '22',
        street: 'Karve Road',
        area: 'Kothrud',
        city: 'Pune',
        district: 'Pune',
        state: 'Maharashtra',
        postalCode: '411038',
      },
      coordinates: { latitude: 18.5074, longitude: 73.8077 },
    },
    { db: publicDb },
  )

  assert.equal(submitted.referenceImageId, 'exposed-wires')
  assert.ok(submitted.complaintId.startsWith('CMP-'))

  // Super Admin retrieves complaint & referenceImageId with zero photo URLs or Base64 data
  const adminUser = { uid: 'admin-1', role: 'super_admin', accountStatus: 'active' }
  const complaintSnap = await get(ref(adminDb, `citizen_complaints/${submitted.complaintId}`))
  const complaintRecord = complaintSnap.val()
  assert.equal(complaintRecord.referenceImageId, 'exposed-wires')
  assert.equal(complaintRecord.photos, undefined)
  assert.equal(complaintRecord.photoCount, undefined)
  assert.equal(complaintRecord.dataUrl, undefined)

  // Department & Engineer cannot read complaint before Super Admin approval & forwarding
  await assertFails(get(ref(deptADb, `citizen_complaints/${submitted.complaintId}`)))
  await assertFails(get(ref(engineerDb, `citizen_complaints/${submitted.complaintId}`)))

  await approveCitizenComplaint(complaintRecord, adminUser, { publicRemarks: 'Verified with map coordinates.' }, { db: adminDb })
  await forwardComplaintToDepartment(
    complaintRecord,
    { id: 'ED-A', organizationId: 'ED-A', name: 'Pune West Electricity Dept', status: 'Active', verificationStatus: 'APPROVED' },
    adminUser,
    { publicRemarks: 'Dispatched to Pune West.' },
    { db: adminDb },
  )

  // Assigned Department A can now retrieve complaint; unrelated Department B & Engineer remain blocked
  const forwardedSnap = await get(ref(deptADb, `citizen_complaints/${submitted.complaintId}`))
  assert.equal(forwardedSnap.val().referenceImageId, 'exposed-wires')
  await assertFails(get(ref(deptBDb, `citizen_complaints/${submitted.complaintId}`)))
  await assertFails(get(ref(engineerDb, `citizen_complaints/${submitted.complaintId}`)))

  const updateRes = await updateDepartmentComplaintProgress(
    forwardedSnap.val(),
    { uid: 'dept-a', role: 'department', accountStatus: 'active', departmentId: 'ED-A', organizationId: 'ED-A' },
    { nextStatus: COMPLAINT_STATUSES.IN_PROGRESS, departmentRemarks: 'Crew inspecting junction box.' },
    { db: deptADb },
  )
  assert.equal(updateRes.status, COMPLAINT_STATUSES.IN_PROGRESS)
})
