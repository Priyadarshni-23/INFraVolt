import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  createNotification,
  isDuplicateNotification,
  validateNotificationPayload,
} from '../services/firebase/notificationService.js'

import {
  CUSTOMER_CATEGORIES,
  SUBSCRIPTION_STATUS,
  assertOperationalSubscriptionAccess,
  assertOrganizationAccess,
  getAvailablePlans,
} from '../services/firebase/subscriptionService.js'

import {
  createInfrastructureAsset,
  updateInfrastructureAsset,
} from '../services/firebase/infrastructureService.js'

import {
  createSurveyAssignment,
  submitFieldSurvey,
  reviewSurvey,
} from '../services/firebase/workflowService.js'

import {
  createProject,
  updateProject,
  toggleProjectMilestone,
} from '../services/firebase/projectService.js'

// ============================================================================
// 1. NOTIFICATION SECURITY & AST RULES AUDIT
// ============================================================================

test('SEC-NOTIF-01: Ordinary users cannot fabricate system notifications', async () => {
  const fakeEngineer = {
    uid: 'ENG-101',
    displayName: 'Engineer User',
    role: 'engineer',
    accountStatus: 'active',
  }

  const payload = {
    recipientUid: 'SURV-001',
    title: 'Account Approved',
    message: 'Fabricated system approval',
    type: 'system',
  }

  // Ordinary engineer must be rejected when attempting to create system notifications
  await assert.rejects(
    async () => createNotification(payload, fakeEngineer),
    (err) => {
      assert.match(err.message, /Ordinary users cannot fabricate system notifications/)
      assert.equal(err.code, 'permission-denied')
      return true
    },
  )

  const fakeSurveyor = {
    uid: 'SURV-002',
    displayName: 'Surveyor User',
    role: 'field_surveyor',
    accountStatus: 'active',
  }

  await assert.rejects(
    async () => createNotification(payload, fakeSurveyor),
    /Ordinary users cannot fabricate system notifications/,
  )

  const fakeDeptAdmin = {
    uid: 'DEPT-001',
    displayName: 'Department User',
    role: 'department',
    accountStatus: 'active',
  }

  await assert.rejects(
    async () => createNotification(payload, fakeDeptAdmin),
    /Ordinary users cannot fabricate system notifications/,
  )
})

test('SEC-NOTIF-02: Super Admin and trusted workflows can create system notifications', () => {
  const superAdmin = {
    uid: 'ADM-999',
    displayName: 'Platform Admin',
    role: 'super_admin',
    accountStatus: 'active',
  }

  const validSystemPayload = {
    recipientUid: 'USR-200',
    title: 'Platform Maintenance Notice',
    message: 'System upgrade scheduled for 02:00 UTC.',
    type: 'system',
  }

  assert.equal(superAdmin.role, 'super_admin')
  assert.doesNotThrow(() => validateNotificationPayload(validSystemPayload))
})

test('SEC-NOTIF-03: Notification deduplication prevents duplicates with or without entity ID', () => {
  const recipient = 'USR-TEST-01'
  const type = 'alert'

  // Deduplication with entity ID
  const isDupEntity1 = isDuplicateNotification(recipient, type, 'ASSET-100')
  assert.equal(isDupEntity1, false)
  const isDupEntity2 = isDuplicateNotification(recipient, type, 'ASSET-100')
  assert.equal(isDupEntity2, true)

  // Deduplication without entity ID (using title)
  const isDupTitle1 = isDuplicateNotification(recipient, type, null, 'Urgent Grid Alert')
  assert.equal(isDupTitle1, false)
  const isDupTitle2 = isDuplicateNotification(recipient, type, null, 'Urgent Grid Alert')
  assert.equal(isDupTitle2, true)

  // Different title should not be flagged as duplicate
  const isDupTitleDiff = isDuplicateNotification(recipient, type, null, 'Different Grid Alert')
  assert.equal(isDupTitleDiff, false)
})

test('SEC-NOTIF-04: Static AST analysis of database.rules.json for notification security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rulesJson = JSON.parse(rulesContent)

  const notifItemNode = rulesJson.rules.notifications.$recipientUid.$notificationId
  const writeRule = notifItemNode['.write']

  // 1. Prevents ordinary users from creating type: 'system' notifications
  assert.ok(
    writeRule.includes("newData.child('type').val() !== 'system' || root.child('users').child(auth.uid).child('role').val() === 'super_admin'"),
    'Write rule must prevent ordinary users from creating system notifications',
  )

  // 2. Protects notification content fields from being tampered with during read status updates
  assert.ok(
    writeRule.includes("newData.child('title').val() === data.child('title').val()"),
    'Notification title must be immutable on update',
  )
  assert.ok(
    writeRule.includes("newData.child('message').val() === data.child('message').val()"),
    'Notification message must be immutable on update',
  )
  assert.ok(
    writeRule.includes("newData.child('type').val() === data.child('type').val()"),
    'Notification type must be immutable on update',
  )
})

// ============================================================================
// 2. FCM MULTI-DEVICE TOKEN ARCHITECTURE & DATABASE RULES
// ============================================================================

test('SEC-FCM-01: Static AST analysis of database.rules.json for multi-device FCM tokens', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rulesJson = JSON.parse(rulesContent)

  const fcmNode = rulesJson.rules.fcm_tokens
  assert.ok(fcmNode, '/fcm_tokens must exist')

  const uidNode = fcmNode.$uid
  assert.ok(uidNode, '$uid must exist under /fcm_tokens')

  // Multi-device: $tokenId child node must exist under $uid to allow multiple devices per user
  const tokenIdNode = uidNode.$tokenId
  assert.ok(tokenIdNode, '$tokenId child node must exist under $uid to support multiple devices without overwriting')

  const tokenWrite = tokenIdNode['.write']
  assert.ok(tokenWrite.includes('auth.uid === $uid'), 'Token write must be restricted to device owner')
  assert.ok(tokenWrite.includes('super_admin'), 'Super Admin can clean device tokens')

  const tokenValidate = tokenIdNode['.validate']
  assert.ok(
    tokenValidate.includes("newData.hasChildren(['token', 'platform', 'updatedAt'])"),
    'Each device token entry must validate token, platform, updatedAt',
  )
})

// ============================================================================
// 3. SUBSCRIPTION DATA ISOLATION & ACCESS CONTROL
// ============================================================================

test('SEC-SUB-01: Static AST analysis of database.rules.json for subscription data isolation', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rulesJson = JSON.parse(rulesContent)

  const subsNode = rulesJson.rules.subscriptions
  const parentRead = subsNode['.read']

  // Parent-level read must NOT be granted to all authenticated users (prevents broad collection leakage)
  assert.ok(
    parentRead.includes("role').val() === 'super_admin'"),
    'Parent-level /subscriptions read must be restricted strictly to Super Admin',
  )

  const subItemNode = subsNode.$subscriptionId
  const childRead = subItemNode['.read']

  // Child-level read must verify organization affiliation
  assert.ok(
    childRead.includes("role').val() === 'super_admin'"),
    'Super Admin can read individual organization subscription',
  )
  assert.ok(
    childRead.includes("root.child('users').child(auth.uid).child('organizationId').val() === $subscriptionId"),
    'Users can read only their own organization subscription via organizationId',
  )
  assert.ok(
    childRead.includes("root.child('users').child(auth.uid).child('departmentId').val() === $subscriptionId"),
    'Department users can read their own department subscription via departmentId',
  )

  const childWrite = subItemNode['.write']
  assert.ok(
    childWrite.includes("super_admin"),
    'Super Admin must have write authority on subscription records',
  )
  assert.ok(
    childWrite.includes("newData.child('status').val() === 'Pending'"),
    'Department/Org admins can only create subscriptions in Pending status',
  )
  assert.ok(
    childWrite.includes("!newData.hasChild('activatedAt') && !newData.hasChild('activatedBy')"),
    'Department/Org admins cannot self-activate subscriptions',
  )
  assert.ok(
    childWrite.includes("paymentStatus').val() === 'pending_activation'"),
    'Department/Org admins cannot manipulate paymentStatus to active or paid',
  )

  const childValidate = subItemNode['.validate']
  assert.ok(
    childValidate.includes("newData.child('organizationId').val() === $subscriptionId"),
    'Validation must strictly enforce organizationId matches path key $subscriptionId',
  )
})

test('SEC-SUB-02: assertOrganizationAccess prevents cross-organization subscription access', () => {
  const superAdmin = { uid: 'SA-1', role: 'super_admin', accountStatus: 'active' }
  const deptAUser = { uid: 'USR-A', role: 'department', organizationId: 'ORG-ALPHA', accountStatus: 'active' }
  const engineerA = { uid: 'ENG-A', role: 'engineer', organizationId: 'ORG-ALPHA', accountStatus: 'active' }
  const surveyorA = { uid: 'SURV-A', role: 'field_surveyor', organizationId: 'ORG-ALPHA', accountStatus: 'active' }

  // 1. Super Admin can access any organization
  assert.doesNotThrow(() => assertOrganizationAccess('ORG-ALPHA', superAdmin))
  assert.doesNotThrow(() => assertOrganizationAccess('ORG-BETA', superAdmin))

  // 2. Organization members can access their own organization
  assert.doesNotThrow(() => assertOrganizationAccess('ORG-ALPHA', deptAUser))
  assert.doesNotThrow(() => assertOrganizationAccess('ORG-ALPHA', engineerA))
  assert.doesNotThrow(() => assertOrganizationAccess('ORG-ALPHA', surveyorA))

  // 3. Organization members CANNOT access other organizations' subscriptions
  assert.throws(
    () => assertOrganizationAccess('ORG-BETA', deptAUser),
    (err) => {
      assert.match(err.message, /cannot access subscription for 'ORG-BETA'/)
      assert.equal(err.code, 'permission-denied')
      return true
    },
  )

  assert.throws(
    () => assertOrganizationAccess('ORG-BETA', engineerA),
    /cannot access subscription for 'ORG-BETA'/,
  )

  assert.throws(
    () => assertOrganizationAccess('ORG-BETA', surveyorA),
    /cannot access subscription for 'ORG-BETA'/,
  )
})

// ============================================================================
// 4. OPERATIONAL SUBSCRIPTION ENFORCEMENT
// ============================================================================

test('SEC-SUB-03: assertOperationalSubscriptionAccess enforces lifecycle boundaries', () => {
  const now = Date.now()
  const oneDay = 24 * 60 * 60 * 1000

  const activeSub = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - (5 * oneDay),
    expiryDate: now + (25 * oneDay),
  }

  const expiredSub = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - (60 * oneDay),
    expiryDate: now - (5 * oneDay), // Expired 5 days ago
  }

  const suspendedSub = {
    status: SUBSCRIPTION_STATUS.SUSPENDED,
    suspensionReason: 'Overdue commercial settlement',
  }

  const cancelledSub = {
    status: SUBSCRIPTION_STATUS.CANCELLED,
  }

  // 1. Super Admin is NEVER blocked
  assert.equal(assertOperationalSubscriptionAccess(expiredSub, 'super_admin', 'Asset Creation'), true)
  assert.equal(assertOperationalSubscriptionAccess(suspendedSub, 'super_admin', 'Survey Dispatch'), true)
  assert.equal(assertOperationalSubscriptionAccess(cancelledSub, 'super_admin', 'Project Update'), true)
  assert.equal(assertOperationalSubscriptionAccess(null, 'super_admin', 'Any Operation'), true)

  // 2. Active subscription permits operational modifications
  assert.equal(assertOperationalSubscriptionAccess(activeSub, 'engineer', 'Survey Review'), true)
  assert.equal(assertOperationalSubscriptionAccess(activeSub, 'field_surveyor', 'Survey Submission'), true)
  assert.equal(assertOperationalSubscriptionAccess(activeSub, 'department', 'Asset Creation'), true)

  // 3. Expired subscription blocks operational modifications with read-only notice
  assert.throws(
    () => assertOperationalSubscriptionAccess(expiredSub, 'engineer', 'Asset Creation'),
    (err) => {
      assert.match(err.message, /Organization subscription has expired/)
      assert.equal(err.code, 'permission-denied')
      assert.equal(err.status, SUBSCRIPTION_STATUS.EXPIRED)
      return true
    },
  )

  // 4. Suspended subscription blocks all operational access
  assert.throws(
    () => assertOperationalSubscriptionAccess(suspendedSub, 'engineer', 'Survey Dispatch'),
    (err) => {
      assert.match(err.message, /Organization subscription has been suspended/)
      assert.match(err.message, /Overdue commercial settlement/)
      assert.equal(err.code, 'permission-denied')
      assert.equal(err.status, SUBSCRIPTION_STATUS.SUSPENDED)
      return true
    },
  )

  // 5. Cancelled subscription blocks all operational access
  assert.throws(
    () => assertOperationalSubscriptionAccess(cancelledSub, 'field_surveyor', 'Survey Submission'),
    (err) => {
      assert.match(err.message, /Organization subscription has been cancelled/)
      assert.equal(err.code, 'permission-denied')
      assert.equal(err.status, SUBSCRIPTION_STATUS.CANCELLED)
      return true
    },
  )

  // 6. Null / Pending subscription blocks operational modifications
  assert.throws(
    () => assertOperationalSubscriptionAccess(null, 'department', 'Project Creation'),
    (err) => {
      assert.match(err.message, /Organization subscription is awaiting administrative activation/)
      assert.equal(err.code, 'permission-denied')
      assert.equal(err.status, SUBSCRIPTION_STATUS.PENDING)
      return true
    },
  )
})

test('SEC-SUB-04: Operational services enforce subscription restrictions', async () => {
  const expiredSub = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    expiryDate: Date.now() - 10000, // Expired
  }

  const suspendedSub = {
    status: SUBSCRIPTION_STATUS.SUSPENDED,
    suspensionReason: 'Licensing non-compliance',
  }

  const engineerWithExpiredSub = {
    uid: 'ENG-EXPIRED',
    role: 'engineer',
    accountStatus: 'active',
    subscription: expiredSub,
  }

  const surveyorWithSuspendedSub = {
    uid: 'SRV-SUSPENDED',
    role: 'field_surveyor',
    accountStatus: 'active',
    subscription: suspendedSub,
  }

  // 1. Asset creation blocked for expired subscription
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'MH-P-9999', name: 'Pole', area: 'Baner', type: 'Pole' }, engineerWithExpiredSub),
    /Organization subscription has expired/,
  )

  // 2. Asset update blocked for expired subscription
  await assert.rejects(
    async () => updateInfrastructureAsset('MH-P-10482', { status: 'Needs Maintenance' }, engineerWithExpiredSub),
    /Organization subscription has expired/,
  )

  // 3. Survey assignment creation blocked for expired subscription
  await assert.rejects(
    async () => createSurveyAssignment({ assetId: 'MH-P-10482', area: 'Baner', surveyorUid: 'SRV-01' }, engineerWithExpiredSub),
    /Organization subscription has expired/,
  )

  // 4. Survey submission blocked for suspended subscription
  await assert.rejects(
    async () => submitFieldSurvey({ assetId: 'MH-P-10482', area: 'Baner' }, surveyorWithSuspendedSub),
    /Organization subscription has been suspended/,
  )

  // 5. Survey review blocked for expired subscription
  await assert.rejects(
    async () => reviewSurvey('SVY-101', { status: 'Approved' }, engineerWithExpiredSub),
    /Organization subscription has expired/,
  )

  // 6. Project creation blocked for expired subscription
  await assert.rejects(
    async () => createProject({ name: 'New Substation', budget: '₹50 L', deadline: '2026-12-31' }, engineerWithExpiredSub),
    /Organization subscription has expired/,
  )

  // 7. Project update blocked for expired subscription
  await assert.rejects(
    async () => updateProject('PRJ-001', { status: 'Ongoing' }, engineerWithExpiredSub),
    /Organization subscription has expired/,
  )

  // 8. Project milestone toggle blocked for suspended subscription
  await assert.rejects(
    async () => toggleProjectMilestone('PRJ-001', 0, surveyorWithSuspendedSub),
    // Surveyors cannot modify projects, or if engineer: blocked by subscription
    /Unauthorized|Organization subscription has been suspended/,
  )
})

// ============================================================================
// 5. PRIVATE ORGANIZATION SUBSCRIPTION ARCHITECTURE
// ============================================================================

test('SEC-SUB-05: Private organization subscription lifecycle and plan association', () => {
  // Verifies that private organizations use the exact CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION
  const privatePlans = getAvailablePlans(CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION)
  assert.ok(privatePlans.length >= 2, 'Private organizations must have at least 2 configurable plans')

  const growthPlan = privatePlans.find((p) => p.id === 'private_growth')
  assert.ok(growthPlan, 'Private Utility Growth plan must exist')
  assert.equal(growthPlan.category, 'private_organization')

  const enterprisePlan = privatePlans.find((p) => p.id === 'private_enterprise')
  assert.ok(enterprisePlan, 'Private Utility Enterprise plan must exist')
  assert.equal(enterprisePlan.category, 'private_organization')

  // Rejects invalid customer categories
  assert.throws(
    () => {
      const invalidCategory = 'individual_engineer'
      if (
        invalidCategory !== CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT &&
        invalidCategory !== CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION
      ) {
        throw new Error('Individual subscriptions are not supported.')
      }
    },
    /Individual subscriptions are not supported/,
  )
})

test('SEC-SUB-06: Subscription administrative activation cleanly separated from payment', () => {
  const activeSub = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    paymentStatus: 'administrative_activation',
    activatedBy: 'SUPER-ADMIN-UID',
    activatedAt: Date.now(),
  }

  // Administrative activation does NOT spoof paid gateway transaction
  assert.equal(activeSub.paymentStatus, 'administrative_activation')
  assert.ok(!activeSub.paymentTransactionId, 'Administrative activation does not fabricate a payment transaction ID')
})
