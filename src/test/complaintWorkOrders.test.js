import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildComplaintWorkOrderRecord,
  COMPLAINT_WORK_ORDER_STATUSES,
} from '../services/firebase/complaintWorkOrderService.js'
import { toComplaintSurveyAssignment } from '../services/firebase/workflowService.js'

test('complaint work-order projection carries field details but excludes citizen contact data', () => {
  const record = buildComplaintWorkOrderRecord({
    complaint: {
      id: 'CMP-100',
      referenceNumber: 'IVC-2026-AB12CD',
      title: 'Damaged pole near market',
      category: 'Damaged electric pole',
      description: 'Pole is leaning toward the road.',
      address: { street: 'Main Road', area: 'Shivaji Nagar', city: 'Pune' },
      coordinates: { latitude: 18.5, longitude: 73.8 },
      citizenName: 'Private Citizen',
      citizenPhone: '9876543210',
      citizenEmail: 'citizen@example.test',
    },
    id: 'CWO-100',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    createdByUid: 'dept-uid',
    instructions: 'Use the north-side access gate.',
    priority: 'Critical',
    now: 100,
  })

  assert.deepEqual(record, {
    id: 'CWO-100',
    complaintId: 'CMP-100',
    referenceNumber: 'IVC-2026-AB12CD',
    title: 'Damaged pole near market',
    category: 'Damaged electric pole',
    description: 'Pole is leaning toward the road.',
    address: { street: 'Main Road', area: 'Shivaji Nagar', city: 'Pune' },
    coordinates: { latitude: 18.5, longitude: 73.8 },
    noticedAt: '',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    status: COMPLAINT_WORK_ORDER_STATUSES.PENDING_ENGINEER_ASSIGNMENT,
    instructions: 'Use the north-side access gate.',
    priority: 'Critical',
    createdByUid: 'dept-uid',
    createdAt: 100,
    updatedAt: 100,
  })
  assert.equal('citizenName' in record, false)
  assert.equal('citizenPhone' in record, false)
  assert.equal('citizenEmail' in record, false)
})

test('work-order projection defaults to High priority when no priority is provided', () => {
  const record = buildComplaintWorkOrderRecord({
    complaint: { id: 'CMP-101' },
    id: 'CWO-101',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    createdByUid: 'dept-uid',
    now: 101,
  })

  assert.equal(record.priority, 'High')
})

test('work-order projection preserves a registered asset link when one is available', () => {
  const record = buildComplaintWorkOrderRecord({
    complaint: { id: 'CMP-102', assetId: 'AST-102' },
    id: 'CWO-102',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    createdByUid: 'dept-uid',
    now: 102,
  })

  assert.equal(record.assetId, 'AST-102')
})

test('complaint work orders normalize to asset-optional survey assignments', () => {
  const assignment = toComplaintSurveyAssignment({
    id: 'CWO-CMP-100',
    complaintId: 'CMP-100',
    referenceNumber: 'IVC-2026-AB12CD',
    address: { street: 'Main Road', area: 'Shivaji Nagar' },
    coordinates: { latitude: 18.5, longitude: 73.8 },
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
    status: 'IN_PROGRESS',
    assignedSurveyorUid: 'surveyor-a',
    assignedEngineerUid: 'engineer-a',
  })

  assert.equal(assignment.complaintWorkOrder, true)
  assert.equal(assignment.assetId, '')
  assert.equal(assignment.area, 'Shivaji Nagar')
  assert.equal(assignment.coordinates, '18.5, 73.8')
  assert.equal(assignment.status, 'In progress')
  assert.equal(assignment.surveyorUid, 'surveyor-a')
})
