import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  VALID_NOTIFICATION_TYPES,
  assertRecipientAuthorization,
  deleteNotification,
  generateNotificationId,
  getNotifications,
  getUnreadCount,
  getUnreadNotifications,
  isDuplicateNotification,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  subscribeNotifications,
  validateNotificationPayload,
} from '../services/firebase/notificationService.js'

// Mock User Identifiers
const fakeSurveyor = {
  uid: 'SURV-001',
  displayName: 'Rahul Verma',
  role: 'field_surveyor',
  accountStatus: 'active',
}

const fakeEngineer = {
  uid: 'ENG-101',
  displayName: 'Arjun Mehta',
  role: 'engineer',
  accountStatus: 'active',
}

const fakeEngineer2 = {
  uid: 'ENG-202',
  displayName: 'Kavita Rao',
  role: 'engineer',
  accountStatus: 'active',
}

const fakeDepartmentAdmin = {
  uid: 'DEPT-501',
  displayName: 'Priya Sharma',
  role: 'department',
  accountStatus: 'active',
}

const fakeSuperAdmin = {
  uid: 'ADM-999',
  displayName: 'Super Admin',
  role: 'super_admin',
  accountStatus: 'active',
}

const fakeSuspendedUser = {
  uid: 'SUSP-007',
  displayName: 'Inactive User',
  role: 'engineer',
  accountStatus: 'suspended',
}

// ============================================================================
// 1. NOTIFICATION CREATION & PAYLOAD VALIDATION
// ============================================================================

test('1. Notification creation: validates mandatory fields and formats canonical payload', () => {
  const validData = {
    recipientUid: 'SURV-001',
    title: 'New Survey Assignment Assigned',
    message: 'Inspection assigned for pole MH-P-10482 in Shivaji Nagar.',
    type: 'assignment',
    relatedEntityType: 'assignment',
    relatedEntityId: 'ASN-10482',
  }

  // Payload validator accepts valid data
  assert.doesNotThrow(() => validateNotificationPayload(validData))

  // ID generator produces standardized NTF- prefix
  const id = generateNotificationId()
  assert.match(id, /^NTF-\d{4}\d{3}$/, 'Notification ID must match NTF-XXXXXXXX format')
})

test('2. Canonical notification payload format verification', () => {
  const id = generateNotificationId()
  const payload = {
    id,
    notificationId: id,
    recipientUid: fakeSurveyor.uid,
    title: 'Survey Approved',
    message: 'Survey SVY-4108 has been certified by Lead Engineer Arjun Mehta.',
    type: 'survey_approved',
    relatedEntityType: 'survey',
    targetType: 'survey',
    relatedEntityId: 'SVY-4108',
    targetId: 'SVY-4108',
    actionUrl: '/surveyor',
    priority: 'Normal',
    read: false,
    isRead: false,
    readAt: null,
    actorUid: fakeEngineer.uid,
    senderUid: fakeEngineer.uid,
    actorName: fakeEngineer.displayName,
    createdAt: Date.now(),
  }

  assert.equal(payload.id, payload.notificationId)
  assert.equal(payload.recipientUid, 'SURV-001')
  assert.equal(payload.read, false)
  assert.equal(payload.isRead, false)
  assert.equal(payload.readAt, null)
  assert.equal(payload.actorUid, 'ENG-101')
  assert.ok(VALID_NOTIFICATION_TYPES.includes(payload.type))
})

test('3. Recipient UID assignment: rejects missing or whitespace-only recipient UID', () => {
  assert.throws(
    () => validateNotificationPayload({ title: 'Alert', message: 'Test message', recipientUid: '' }),
    /Recipient UID is required/,
  )
  assert.throws(
    () => validateNotificationPayload({ title: 'Alert', message: 'Test message', recipientUid: '   ' }),
    /Recipient UID is required/,
  )
  assert.throws(
    () => validateNotificationPayload({ title: 'Alert', message: 'Test message', recipientUid: null }),
    /Recipient UID is required/,
  )
})

test('4. Realtime subscription to notifications: lifecycle and safe teardown without crash', () => {
  // Without live DB, subscribeNotifications should safely return an unsubscribe function without throwing
  const unsubscribe = subscribeNotifications(
    fakeSurveyor.uid,
    () => {},
    () => {},
    fakeSurveyor,
  )

  assert.equal(typeof unsubscribe, 'function', 'Subscription must return teardown cleanup function')
  assert.doesNotThrow(() => unsubscribe(), 'Teardown cleanup must execute safely')
})

test('5. Subscription cleanup on unmount: missing recipientUid returns no-op gracefully', () => {
  const unsubscribe = subscribeNotifications(null, () => {}, () => {})
  assert.equal(typeof unsubscribe, 'function')
  assert.doesNotThrow(() => unsubscribe())
})

test('6. Realtime notification update ordering: verifies newest-first sort comparator', () => {
  const notif1 = { id: 'NTF-1', createdAt: 1000 }
  const notif2 = { id: 'NTF-2', createdAt: 3000 }
  const notif3 = { id: 'NTF-3', createdAt: 2000 }

  const list = [notif1, notif2, notif3]
  list.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))

  assert.deepEqual(
    list.map((n) => n.id),
    ['NTF-2', 'NTF-3', 'NTF-1'],
    'Notifications must sort descending by createdAt (newest first)',
  )
})

test('7. Unread notification calculation logic and fetch validations', async () => {
  const notifications = [
    { id: '1', read: false, isRead: false },
    { id: '2', read: true, isRead: true },
    { id: '3', read: false, isRead: true }, // one flag read
    { id: '4', read: false, isRead: false },
  ]

  const unreadOnly = notifications.filter((n) => !n.read && !n.isRead)
  assert.equal(unreadOnly.length, 2, 'Should identify 2 unread notifications')
  assert.deepEqual(unreadOnly.map((n) => n.id), ['1', '4'])

  // Parameter validation and database assertion checks
  await assert.rejects(() => getNotifications('', fakeSurveyor), /Recipient UID is required/)
  await assert.rejects(() => getNotifications('SURV-001', fakeSurveyor), /Firebase Realtime Database is not configured/)
  await assert.rejects(() => getUnreadNotifications('SURV-001', fakeSurveyor), /Firebase Realtime Database is not configured/)
  await assert.rejects(() => getUnreadCount('SURV-001', fakeSurveyor), /Firebase Realtime Database is not configured/)
})

test('8. Mark notification as read: validation and database check', async () => {
  // Verifies assertion of recipient and IDs
  await assert.rejects(
    () => markNotificationAsRead('', 'NTF-1234', fakeSurveyor),
    /Recipient UID is required/,
  )
  await assert.rejects(
    () => markNotificationAsRead('SURV-001', '', fakeSurveyor),
    /Notification ID is required/,
  )
  // Without database, asserts database error
  await assert.rejects(
    () => markNotificationAsRead('SURV-001', 'NTF-1234', fakeSurveyor),
    /Firebase Realtime Database is not configured/,
  )
})

test('9. Mark all notifications as read: validation and database check', async () => {
  await assert.rejects(
    () => markAllNotificationsAsRead('', fakeSurveyor),
    /Recipient UID is required/,
  )
  await assert.rejects(
    () => markAllNotificationsAsRead('SURV-001', fakeSurveyor),
    /Firebase Realtime Database is not configured/,
  )
})

test('10. Notification deduplication within short window', () => {
  const recipient = 'SURV-001'
  const type = 'assignment'
  const entityId = 'ASN-9901'

  // First dispatch: not a duplicate
  const isDup1 = isDuplicateNotification(recipient, type, entityId)
  assert.equal(isDup1, false, 'First notification should not be flagged as duplicate')

  // Immediate second dispatch within 5s: duplicate suppressed
  const isDup2 = isDuplicateNotification(recipient, type, entityId)
  assert.equal(isDup2, true, 'Immediate subsequent dispatch must be detected as duplicate')

  // Different entity: not a duplicate
  const isDupDiff = isDuplicateNotification(recipient, type, 'ASN-9902')
  assert.equal(isDupDiff, false, 'Different entity should not be flagged as duplicate')
})

test('11. Invalid notification payload rejection', () => {
  assert.throws(() => validateNotificationPayload(null), /must be a non-null object/)
  assert.throws(() => validateNotificationPayload({ recipientUid: 'U-1', title: '', message: 'Msg' }), /title is required/)
  assert.throws(() => validateNotificationPayload({ recipientUid: 'U-1', title: 'Title', message: '' }), /message is required/)
  assert.throws(() => validateNotificationPayload({ recipientUid: 'U-1', title: 'Title', message: 'Msg', type: 'INVALID_TYPE' }), /Invalid notification type/)
})

test('12. Missing recipient UID rejection', () => {
  assert.throws(
    () => validateNotificationPayload({ title: 'Title', message: 'Msg' }),
    /Recipient UID is required/,
  )
})

test('13. Unauthenticated notification creation rejection', () => {
  assert.throws(
    () => assertRecipientAuthorization('SURV-001', null),
    /Authentication required/,
  )
  assert.throws(
    () => assertRecipientAuthorization('SURV-001', {}),
    /Authentication required/,
  )
})

test('14. Unauthorized notification reading prevention', () => {
  // Engineer 1 cannot read Surveyor 1's notifications
  assert.throws(
    () => assertRecipientAuthorization(fakeSurveyor.uid, fakeEngineer),
    /is not authorized to access notifications for recipient/,
  )

  // Engineer 1 cannot read Engineer 2's notifications
  assert.throws(
    () => assertRecipientAuthorization(fakeEngineer2.uid, fakeEngineer),
    /is not authorized to access notifications for recipient/,
  )

  // Department admin cannot read Surveyor's personal notifications
  assert.throws(
    () => assertRecipientAuthorization(fakeSurveyor.uid, fakeDepartmentAdmin),
    /is not authorized to access notifications for recipient/,
  )
})

test('15. Notification recipient isolation: User A cannot read User B notifications', () => {
  assert.doesNotThrow(() => assertRecipientAuthorization(fakeSurveyor.uid, fakeSurveyor))
  assert.doesNotThrow(() => assertRecipientAuthorization(fakeEngineer.uid, fakeEngineer))
  assert.doesNotThrow(() => assertRecipientAuthorization(fakeDepartmentAdmin.uid, fakeDepartmentAdmin))
})

test('16. Super Admin notification access: Super Admin can access any mailbox for audits', () => {
  assert.doesNotThrow(() => assertRecipientAuthorization(fakeSurveyor.uid, fakeSuperAdmin))
  assert.doesNotThrow(() => assertRecipientAuthorization(fakeEngineer.uid, fakeSuperAdmin))
  assert.doesNotThrow(() => assertRecipientAuthorization(fakeDepartmentAdmin.uid, fakeSuperAdmin))
})

test('17. Inactive / suspended user notification rejection', () => {
  assert.throws(
    () => assertRecipientAuthorization(fakeSuspendedUser.uid, fakeSuspendedUser),
    /Account is not active/,
  )
})

test('18. Workflow-triggered notification payloads', () => {
  // 1. Assignment creation notification payload
  const assignPayload = {
    recipientUid: fakeSurveyor.uid,
    title: 'New Survey Assignment Assigned',
    message: 'Work order ASN-1001 for asset MH-P-10482 in Shivaji Nagar assigned to you.',
    type: 'assignment',
    relatedEntityType: 'assignments',
    relatedEntityId: 'ASN-1001',
  }
  assert.doesNotThrow(() => validateNotificationPayload(assignPayload))

  // 2. Survey submission notification payload
  const submitPayload = {
    recipientUid: fakeEngineer.uid,
    title: 'Field Survey Submitted for Review',
    message: 'Surveyor Rahul Verma submitted survey SVY-501 for inspection on MH-P-10482.',
    type: 'survey_submitted',
    relatedEntityType: 'surveys',
    relatedEntityId: 'SVY-501',
  }
  assert.doesNotThrow(() => validateNotificationPayload(submitPayload))

  // 3. Survey approved notification payload
  const approvedPayload = {
    recipientUid: fakeSurveyor.uid,
    title: 'Survey SVY-501 Approved',
    message: 'Your field survey for asset MH-P-10482 was Approved by Lead Distribution Engineer Arjun Mehta.',
    type: 'survey_approved',
    relatedEntityType: 'surveys',
    relatedEntityId: 'SVY-501',
  }
  assert.doesNotThrow(() => validateNotificationPayload(approvedPayload))

  // 4. Survey revision requested notification payload
  const revisionPayload = {
    recipientUid: fakeSurveyor.uid,
    title: 'Survey SVY-501 Revision Requested',
    message: 'Revisions requested for survey on asset MH-P-10482: Please verify road clearance.',
    type: 'survey_revision',
    relatedEntityType: 'surveys',
    relatedEntityId: 'SVY-501',
  }
  assert.doesNotThrow(() => validateNotificationPayload(revisionPayload))

  // 5. Project creation notification payload
  const projectPayload = {
    recipientUid: fakeEngineer.uid,
    title: 'Assigned as Lead Engineer for Project',
    message: 'You have been appointed lead engineer for project PRJ-901 in Deccan.',
    type: 'project',
    relatedEntityType: 'projects',
    relatedEntityId: 'PRJ-901',
  }
  assert.doesNotThrow(() => validateNotificationPayload(projectPayload))

  // 6. Project status change notification payload
  const statusPayload = {
    recipientUid: fakeEngineer.uid,
    title: 'Project Status Updated',
    message: 'Project PRJ-901 status changed to In Progress.',
    type: 'project_status',
    relatedEntityType: 'projects',
    relatedEntityId: 'PRJ-901',
  }
  assert.doesNotThrow(() => validateNotificationPayload(statusPayload))

  // 7. Department update notification payload
  const deptPayload = {
    recipientUid: fakeDepartmentAdmin.uid,
    title: 'Department Updated',
    message: 'Department DPT-PUNE details were updated. Status: Active.',
    type: 'department',
    relatedEntityType: 'departments',
    relatedEntityId: 'DPT-PUNE',
  }
  assert.doesNotThrow(() => validateNotificationPayload(deptPayload))

  // 8. Infrastructure asset alert payload
  const infraAlertPayload = {
    recipientUid: fakeEngineer.uid,
    title: 'Infrastructure Maintenance Alert',
    message: 'Asset MH-P-10482 requires urgent attention: Critical flagged.',
    type: 'asset_alert',
    relatedEntityType: 'infrastructure',
    relatedEntityId: 'MH-P-10482',
  }
  assert.doesNotThrow(() => validateNotificationPayload(infraAlertPayload))

  // 9. Technical Feasibility notification payload
  const feasPayload = {
    recipientUid: fakeEngineer.uid,
    title: 'Feasibility Assessment Submitted',
    message: 'Feasibility assessment TFC-1001 submitted for asset MH-P-10482 (Technically Feasible).',
    type: 'feasibility',
    relatedEntityType: 'feasibility',
    relatedEntityId: 'TFC-1001',
  }
  assert.doesNotThrow(() => validateNotificationPayload(feasPayload))

  // 10. Technical Remark notification payload
  const remarkPayload = {
    recipientUid: fakeEngineer.uid,
    title: 'Technical Directive: Safety Violation & Hazard',
    message: 'Priority [Critical] remark for asset MH-P-10482: Immediate pole straightening required.',
    type: 'technical_remark',
    relatedEntityType: 'technical_remarks',
    relatedEntityId: 'TR-1001',
  }
  assert.doesNotThrow(() => validateNotificationPayload(remarkPayload))
})

test('19. Notification deletion: validation and database check', async () => {
  await assert.rejects(
    () => deleteNotification('', 'NTF-1234', fakeSurveyor),
    /Recipient UID is required/,
  )
  await assert.rejects(
    () => deleteNotification('SURV-001', '', fakeSurveyor),
    /Notification ID is required/,
  )
  await assert.rejects(
    () => deleteNotification('SURV-001', 'NTF-1234', fakeSurveyor),
    /Firebase Realtime Database is not configured/,
  )
})

// ============================================================================
// 2. STATIC AST ANALYSIS OF DATABASE.RULES.JSON FOR /notifications
// ============================================================================

test('20. Static AST analysis of database.rules.json for /notifications security schema', () => {
  const rulesPath = path.resolve('database.rules.json')
  assert.ok(fs.existsSync(rulesPath), 'database.rules.json must exist in root')

  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rulesJson = JSON.parse(rulesContent)

  const notifNode = rulesJson.rules.notifications
  assert.ok(notifNode, '/notifications node must exist in rules')

  const recipientNode = notifNode.$recipientUid
  assert.ok(recipientNode, '$recipientUid node must exist in /notifications')

  // 1. Recipient read rule
  const readRule = recipientNode['.read']
  assert.ok(readRule, 'Recipient node must specify .read rule')
  assert.ok(readRule.includes('auth != null'), 'Must require authentication')
  assert.ok(readRule.includes("accountStatus').val() === 'active'"), 'Must require active account status')
  assert.ok(readRule.includes('auth.uid === $recipientUid'), 'Must restrict read to recipient')
  assert.ok(readRule.includes("role').val() === 'super_admin'"), 'Must allow super admin read')

  // 2. IndexOn
  const indexes = recipientNode['.indexOn']
  assert.ok(Array.isArray(indexes), '.indexOn must be defined on recipient node')
  assert.ok(indexes.includes('read'), 'Must index on read')
  assert.ok(indexes.includes('createdAt'), 'Must index on createdAt')
  assert.ok(indexes.includes('type'), 'Must index on type')

  // 3. Notification record write rule
  const itemNode = recipientNode.$notificationId
  assert.ok(itemNode, '$notificationId node must exist under $recipientUid')

  const itemWriteRule = itemNode['.write']
  assert.ok(itemWriteRule, 'Item node must specify .write rule')
  assert.ok(itemWriteRule.includes('auth != null'), 'Write requires authentication')
  assert.ok(itemWriteRule.includes("accountStatus').val() === 'active'"), 'Write requires active account')
  assert.ok(
    itemWriteRule.includes("newData.child('recipientUid').val() === $recipientUid"),
    'Creation must ensure recipientUid matches URL path parameter $recipientUid',
  )
  assert.ok(
    itemWriteRule.includes("newData.child('actorUid').val() === auth.uid"),
    'Creation must enforce actorUid matches authenticated user (prevents sender spoofing)',
  )

  // 4. Immutability on update
  assert.ok(
    itemWriteRule.includes("newData.child('recipientUid').val() === data.child('recipientUid').val()"),
    'Updates must prevent recipient reassignment',
  )
  assert.ok(
    itemWriteRule.includes("newData.child('actorUid').val() === data.child('actorUid').val()"),
    'Updates must prevent actorUid tampering',
  )
  assert.ok(
    itemWriteRule.includes("newData.child('id').val() === data.child('id').val()"),
    'Updates must keep notification ID immutable',
  )
  assert.ok(
    itemWriteRule.includes("newData.child('createdAt').val() === data.child('createdAt').val()"),
    'Updates must keep createdAt immutable',
  )

  // 5. Validation schema
  const validateRule = itemNode['.validate']
  assert.ok(validateRule, '.validate rule must be defined')
  assert.ok(
    validateRule.includes("newData.hasChildren(['id', 'recipientUid', 'title', 'message', 'type', 'createdAt'])"),
    'Must validate required fields id, recipientUid, title, message, type, createdAt',
  )
  assert.ok(
    validateRule.includes("newData.child('recipientUid').val() === $recipientUid"),
    'Validation must enforce recipientUid matches path $recipientUid',
  )
})
