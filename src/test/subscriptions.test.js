import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  CUSTOMER_CATEGORIES,
  SUBSCRIPTION_STATUS,
  BILLING_CYCLES,
  DEFAULT_PLANS,
  getAvailablePlans,
  computeEffectiveStatus,
  validateSubscriptionAccess,
  assertSuperAdmin,
  assertOperationalSubscriptionAccess,
} from '../services/firebase/subscriptionService.js'

test('Subscription Customer Categories: Strictly organization-level only', () => {
  // Requirement: There will be only two subscription customer categories:
  // 1. Electricity Departments. 2. Private Electricity Companies / Organizations.
  // Individual Engineers and Field Surveyors must NOT purchase subscriptions.
  assert.equal(CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT, 'electricity_department')
  assert.equal(CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION, 'private_organization')

  const categoryKeys = Object.keys(CUSTOMER_CATEGORIES)
  assert.equal(categoryKeys.length, 2, 'Only two customer categories must exist')

  assert.ok(!CUSTOMER_CATEGORIES.ENGINEER, 'Engineers must not have an individual subscription category')
  assert.ok(!CUSTOMER_CATEGORIES.FIELD_SURVEYOR, 'Field Surveyors must not have an individual subscription category')
  assert.ok(!CUSTOMER_CATEGORIES.INDIVIDUAL, 'Individual subscription category must not exist')
})

test('Subscription Statuses: Complete lifecycle coverage', () => {
  // Required statuses: Pending, Active, Expired, Suspended, Cancelled
  assert.equal(SUBSCRIPTION_STATUS.PENDING, 'Pending')
  assert.equal(SUBSCRIPTION_STATUS.ACTIVE, 'Active')
  assert.equal(SUBSCRIPTION_STATUS.EXPIRED, 'Expired')
  assert.equal(SUBSCRIPTION_STATUS.SUSPENDED, 'Suspended')
  assert.equal(SUBSCRIPTION_STATUS.CANCELLED, 'Cancelled')
})

test('Subscription Plans & Billing Cycles: Configurable monthly & yearly plans', () => {
  assert.equal(BILLING_CYCLES.MONTHLY, 'monthly')
  assert.equal(BILLING_CYCLES.YEARLY, 'yearly')

  assert.ok(Array.isArray(DEFAULT_PLANS), 'Default plans must be an array')
  assert.ok(DEFAULT_PLANS.length >= 4, 'Must have at least 4 default configurable plans')

  for (const plan of DEFAULT_PLANS) {
    assert.ok(plan.id, 'Plan must have an id')
    assert.ok(plan.name, 'Plan must have a display name')
    assert.ok(
      plan.category === CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT ||
      plan.category === CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION,
      `Plan category ${plan.category} must be an authorized customer category`
    )
    assert.ok(
      plan.billingCycle === BILLING_CYCLES.MONTHLY || plan.billingCycle === BILLING_CYCLES.YEARLY,
      'Billing cycle must be monthly or yearly'
    )
    assert.ok(plan.durationDays > 0, 'Plan must specify valid duration in days')
    assert.ok(Array.isArray(plan.features) && plan.features.length > 0, 'Plan must describe included features')
    assert.ok(typeof plan.limits === 'object', 'Plan must specify configurable limits')
  }

  // Filter plans by category
  const deptPlans = getAvailablePlans(CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT)
  assert.ok(deptPlans.every((p) => p.category === CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT))
  assert.ok(deptPlans.length >= 2, 'Department category must include monthly and yearly plan options')

  const privatePlans = getAvailablePlans(CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION)
  assert.ok(privatePlans.every((p) => p.category === CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION))
  assert.ok(privatePlans.length >= 2, 'Private category must include monthly and yearly plan options')
})

test('computeEffectiveStatus: Auto-evaluates expiration when expiryDate has passed', () => {
  const now = Date.now()
  const oneDay = 24 * 60 * 60 * 1000

  // 1. Invalid or null subscription
  assert.equal(computeEffectiveStatus(null), SUBSCRIPTION_STATUS.PENDING)
  assert.equal(computeEffectiveStatus(undefined), SUBSCRIPTION_STATUS.PENDING)

  // 2. Active subscription in validity window
  const activeSub = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - oneDay,
    expiryDate: now + (30 * oneDay),
  }
  assert.equal(computeEffectiveStatus(activeSub), SUBSCRIPTION_STATUS.ACTIVE)

  // 3. Active subscription whose expiry date has passed
  const expiredSub = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - (40 * oneDay),
    expiryDate: now - (10 * oneDay),
  }
  assert.equal(computeEffectiveStatus(expiredSub), SUBSCRIPTION_STATUS.EXPIRED)

  // 4. Other states remain explicit
  assert.equal(computeEffectiveStatus({ status: SUBSCRIPTION_STATUS.PENDING }), SUBSCRIPTION_STATUS.PENDING)
  assert.equal(computeEffectiveStatus({ status: SUBSCRIPTION_STATUS.SUSPENDED, expiryDate: now + (10 * oneDay) }), SUBSCRIPTION_STATUS.SUSPENDED)
  assert.equal(computeEffectiveStatus({ status: SUBSCRIPTION_STATUS.CANCELLED }), SUBSCRIPTION_STATUS.CANCELLED)
})

test('validateSubscriptionAccess: Super Admin is never blocked', () => {
  // Super Admin must always retain unrestricted access even if subscription is expired or missing
  const superAdminAccessWithNull = validateSubscriptionAccess(null, 'super_admin')
  assert.equal(superAdminAccessWithNull.isAllowed, true)
  assert.equal(superAdminAccessWithNull.isReadOnly, false)

  const superAdminAccessWithExpired = validateSubscriptionAccess(
    { status: SUBSCRIPTION_STATUS.EXPIRED, expiryDate: Date.now() - 1000 },
    'super-admin'
  )
  assert.equal(superAdminAccessWithExpired.isAllowed, true)
  assert.equal(superAdminAccessWithExpired.isReadOnly, false)
})

test('validateSubscriptionAccess: Active subscription grants full operational access', () => {
  const now = Date.now()
  const sub = {
    organizationId: 'DEPT-PUNE-01',
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - (5 * 24 * 60 * 60 * 1000),
    expiryDate: now + (25 * 24 * 60 * 60 * 1000),
  }

  const deptAccess = validateSubscriptionAccess(sub, 'department')
  assert.equal(deptAccess.isAllowed, true)
  assert.equal(deptAccess.isReadOnly, false)
  assert.equal(deptAccess.status, SUBSCRIPTION_STATUS.ACTIVE)
  assert.ok(deptAccess.daysRemaining >= 24)

  // Engineers and Field Surveyors inherit their organization's access
  const engAccess = validateSubscriptionAccess(sub, 'engineer')
  assert.equal(engAccess.isAllowed, true)
  assert.equal(engAccess.isReadOnly, false)

  const survAccess = validateSubscriptionAccess(sub, 'field_surveyor')
  assert.equal(survAccess.isAllowed, true)
  assert.equal(survAccess.isReadOnly, false)
})

test('validateSubscriptionAccess: Expired subscription enforces read-only mode and preserves data', () => {
  const now = Date.now()
  const sub = {
    organizationId: 'DEPT-MUMBAI-02',
    status: SUBSCRIPTION_STATUS.ACTIVE,
    startDate: now - (60 * 24 * 60 * 60 * 1000),
    expiryDate: now - (1000), // Expired 1 second ago
  }

  const deptAccess = validateSubscriptionAccess(sub, 'department')
  assert.equal(deptAccess.isAllowed, true, 'User is not locked out of the app completely')
  assert.equal(deptAccess.isReadOnly, true, 'Operational features must be restricted to read-only mode')
  assert.equal(deptAccess.status, SUBSCRIPTION_STATUS.EXPIRED)
  assert.equal(deptAccess.daysRemaining, 0)
  assert.ok(deptAccess.bannerMessage.includes('expired'), 'Must provide an informative banner message')
})

test('validateSubscriptionAccess: Suspended subscription blocks operations while maintaining billing contact', () => {
  const sub = {
    organizationId: 'CORP-SOLAR-09',
    status: SUBSCRIPTION_STATUS.SUSPENDED,
    suspensionReason: 'Audit compliance violation',
  }

  const access = validateSubscriptionAccess(sub, 'department')
  assert.equal(access.isAllowed, false)
  assert.equal(access.isReadOnly, true)
  assert.equal(access.status, SUBSCRIPTION_STATUS.SUSPENDED)
  assert.ok(access.bannerMessage.includes('Audit compliance violation'))
})

test('assertSuperAdmin: Validates caller authority', () => {
  assert.throws(
    () => assertSuperAdmin(null),
    /Access denied/
  )
  assert.throws(
    () => assertSuperAdmin({ role: 'department', accountStatus: 'active' }),
    /Access denied/
  )
  assert.throws(
    () => assertSuperAdmin({ role: 'super_admin', accountStatus: 'suspended' }),
    /Access denied/
  )

  // Should succeed for active super admin
  assert.doesNotThrow(() => {
    assertSuperAdmin({ role: 'super_admin', accountStatus: 'active' })
  })
  assert.doesNotThrow(() => {
    assertSuperAdmin({ role: 'super-admin', status: 'Active' })
  })
})

test('Database Security Rules AST: /subscriptions security & schema validation', () => {
  const rulesPath = path.resolve('database.rules.json')
  assert.ok(fs.existsSync(rulesPath), 'database.rules.json must exist')

  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rules = JSON.parse(rulesContent)

  const subsNode = rules.rules.subscriptions
  assert.ok(subsNode, '/subscriptions node must exist in database.rules.json')

  // Read permission requires authenticated active user
  const readRule = subsNode['.read']
  assert.ok(readRule, 'Subscriptions node must specify a .read rule')
  assert.ok(readRule.includes('auth != null'), 'Read requires authentication')
  assert.ok(readRule.includes("accountStatus').val() === 'active'"), 'Read requires active account status')

  // Indexing
  assert.ok(Array.isArray(subsNode['.indexOn']), '.indexOn must be defined on subscriptions')
  assert.ok(subsNode['.indexOn'].includes('status'), 'Must index on status')
  assert.ok(subsNode['.indexOn'].includes('category'), 'Must index on category')
  assert.ok(subsNode['.indexOn'].includes('expiryDate'), 'Must index on expiryDate')

  // Organization-level record write & validation
  const orgSubNode = subsNode.$subscriptionId || subsNode.$orgId
  assert.ok(orgSubNode, '$subscriptionId node must exist under subscriptions')

  const writeRule = orgSubNode['.write']
  assert.ok(writeRule, 'Subscription record must specify .write rule')
  assert.ok(writeRule.includes('super_admin'), 'Super Admin must have write access for plan activation/management')

  const validateRule = orgSubNode['.validate']
  assert.ok(validateRule, 'Subscription record must specify .validate rule')
  assert.ok(
    validateRule.includes("newData.hasChildren(['organizationId', 'category', 'planId', 'status'])"),
    'Must validate required subscription fields'
  )
  assert.ok(
    validateRule.includes("electricity_department") && validateRule.includes("private_organization"),
    'Validation must enforce customer categories'
  )
  assert.ok(
    validateRule.includes("Active") && validateRule.includes("Expired") && validateRule.includes("Pending"),
    'Validation must enforce subscription status values'
  )
})

test('Subscription Activation & Department Security Rules', async (t) => {
  const { activateSubscription } = await import('../services/firebase/subscriptionService.js')

  await t.test('activateSubscription strictly requires Super Admin authority', async () => {
    const regularUser = { uid: 'dept-user', role: 'department' }
    await assert.rejects(
      async () => {
        await activateSubscription('dept-001', {}, regularUser)
      },
      /Super Admin/i,
    )
  })

  await t.test('activateSubscription rejects missing organization ID', async () => {
    const adminUser = { uid: 'admin-1', role: 'super_admin' }
    await assert.rejects(
      async () => {
        await activateSubscription('', {}, adminUser)
      },
      /Organization ID is required/i,
    )
  })

  await t.test('database.rules.json allows pending applicants to submit department dossiers', () => {
    const rulesPath = path.resolve('database.rules.json')
    const rulesContent = fs.readFileSync(rulesPath, 'utf8')
    const rules = JSON.parse(rulesContent)

    const deptWriteRule = rules.rules.departments.$departmentId['.write']
    assert.ok(
      deptWriteRule.includes("newData.child('adminUid').val() === auth.uid"),
      'Applicants must be allowed to write their own pending department dossier',
    )
    assert.ok(
      deptWriteRule.includes("newData.child('status').val() === 'Pending'"),
      'Applicant self-submission must enforce Pending status',
    )

    const deptValidateRule = rules.rules.departments.$departmentId['.validate']
    assert.ok(
      deptValidateRule.includes('Suspended') && deptValidateRule.includes('Rejected'),
      'Department validation must permit Suspended and Rejected statuses',
    )
  })

  await t.test('PortalWorkspace canonicalDepartments preserves full verification metadata', () => {
    const workspacePath = path.resolve('src/portals/PortalWorkspace.jsx')
    const workspaceContent = fs.readFileSync(workspacePath, 'utf8')

    assert.ok(
      workspaceContent.includes('...dept'),
      'canonicalDepartments must spread ...dept to preserve verification documents, category, and metadata',
    )
    assert.ok(
      workspaceContent.includes('verificationStatus'),
      'canonicalDepartments must retain verificationStatus',
    )
  })

  await t.test('Subscription Lifecycle Separation & Operational Boundaries', () => {
    // 1. Pending subscription blocks infrastructure asset operations
    const pendingSub = {
      id: 'SUB-DEPT-001',
      organizationId: 'DEPT-001',
      status: SUBSCRIPTION_STATUS.PENDING,
      paymentStatus: 'pending_activation',
    }
    assert.throws(
      () => assertOperationalSubscriptionAccess(pendingSub, 'department', 'Infrastructure asset creation'),
      (err) => err.code === 'permission-denied' && err.status === SUBSCRIPTION_STATUS.PENDING && /pending administrative activation/i.test(err.message),
    )

    // 2. Missing subscription blocks infrastructure asset operations
    assert.throws(
      () => assertOperationalSubscriptionAccess(null, 'department', 'Infrastructure asset creation'),
      (err) => err.code === 'permission-denied' && err.status === SUBSCRIPTION_STATUS.PENDING && /awaiting administrative activation/i.test(err.message),
    )

    // 3. Active subscription permits infrastructure asset operations
    const activeSub = {
      id: 'SUB-DEPT-001',
      organizationId: 'DEPT-001',
      status: SUBSCRIPTION_STATUS.ACTIVE,
      startDate: Date.now() - 1000,
      expiryDate: Date.now() + 30 * 24 * 60 * 60 * 1000,
    }
    assert.equal(assertOperationalSubscriptionAccess(activeSub, 'department', 'Infrastructure asset creation'), true)
    assert.equal(assertOperationalSubscriptionAccess(activeSub, 'engineer', 'Infrastructure asset creation'), true)

    // 4. Super Admin is never blocked by pending, expired, or missing subscription
    assert.equal(assertOperationalSubscriptionAccess(pendingSub, 'super_admin', 'Infrastructure asset creation'), true)
    assert.equal(assertOperationalSubscriptionAccess(null, 'super_admin', 'Infrastructure asset creation'), true)
  })

  await t.test('Security Rules: Applicant department security constraints (All 7 vectors)', () => {
    const rulesPath = path.resolve('database.rules.json')
    const rulesContent = fs.readFileSync(rulesPath, 'utf8')
    const rules = JSON.parse(rulesContent)
    const deptItem = rules.rules.departments.$departmentId
    const writeRule = deptItem['.write']
    const validateRule = deptItem['.validate']

    // Vector 1: Applicant can create their own pending organization record
    assert.ok(
      writeRule.includes("!data.exists() && newData.child('adminUid').val() === auth.uid && newData.child('status').val() === 'Pending'"),
      'Vector 1: Applicant can create their own pending organization',
    )

    // Vector 2: Applicant cannot create another user organization record
    assert.ok(
      writeRule.includes("newData.child('adminUid').val() === auth.uid"),
      'Vector 2: Applicant cannot set adminUid to another user',
    )

    // Vector 3: Applicant cannot overwrite an existing organization belonging to another user
    assert.ok(
      writeRule.includes("data.child('adminUid').val() === auth.uid"),
      'Vector 3: Existing organization updates require matching adminUid',
    )

    // Vector 4: Applicant cannot change status from Pending to Active
    assert.ok(
      writeRule.includes("newData.child('status').val() === 'Pending'"),
      'Vector 4: Applicant writes are strictly pinned to status Pending',
    )

    // Vector 5: Applicant cannot change verificationStatus to APPROVED
    assert.ok(
      writeRule.includes("newData.child('verificationStatus').val() === 'PENDING_VERIFICATION' || newData.child('verificationStatus').val() === 'UNDER_REVIEW'") ||
      writeRule.includes("newData.child('verificationStatus').val() === 'PENDING'"),
      'Vector 5: Applicant updates cannot escalate verificationStatus to APPROVED',
    )

    // Vector 6: Applicant cannot create or activate a subscription
    const subWriteRule = rules.rules.subscriptions.$subscriptionId['.write']
    assert.ok(
      subWriteRule.includes("root.child('users').child(auth.uid).child('accountStatus').val() === 'active'"),
      'Vector 6: Pending applicants cannot write to subscriptions',
    )
    assert.ok(
      subWriteRule.includes("root.child('users').child(auth.uid).child('role').val() === 'super_admin'"),
      'Vector 6: Only super_admin can activate subscriptions',
    )

    // Vector 7: Applicant cannot modify adminUid or organization ownership
    assert.ok(
      validateRule.includes("root.child('users').child(auth.uid).child('role').val() === 'super_admin' || !data.exists() || (!data.hasChild('adminUid') && !newData.hasChild('adminUid')) || (newData.child('adminUid').val() === data.child('adminUid').val())"),
      'Vector 7: Non-super_admin cannot change adminUid',
    )
  })

  await t.test('Document Privacy: Sensitive supporting documents remain strictly private', () => {
    // 1. Realtime Database /departments read rule protects non-active dossiers
    const rulesPath = path.resolve('database.rules.json')
    const rulesContent = fs.readFileSync(rulesPath, 'utf8')
    const rules = JSON.parse(rulesContent)
    const depts = rules.rules.departments
    assert.ok(
      depts['.read'].includes("query.orderByChild == 'status' && query.equalTo == 'Active'"),
      'Pending applicants can only query Active approved organizations',
    )
    assert.ok(
      depts.$departmentId['.read'].includes("data.child('adminUid').val() === auth.uid || data.child('status').val() === 'Active'"),
      'Pending applicants can only read their own department record or Active approved organizations',
    )

    // 2. Storage rules isolate verification documents to owner and super admin
    const storagePath = path.resolve('storage.rules')
    const storageContent = fs.readFileSync(storagePath, 'utf8')
    assert.ok(
      storageContent.includes('match /verification_documents/{userId}/{documentId}/{filename}'),
      'Verification documents path must exist in storage rules',
    )
    assert.ok(
      storageContent.includes('request.auth.uid == userId || isSuperAdmin()'),
      'Verification documents strictly restricted to owner or Super Admin',
    )
  })
})
