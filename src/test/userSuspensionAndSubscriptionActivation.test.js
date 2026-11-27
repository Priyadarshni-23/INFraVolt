import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  suspendUserProfile,
  reactivateUserProfile,
} from '../services/firebase/profileService.js'

import {
  SUBSCRIPTION_STATUS,
  assertSuperAdmin,
  activateSubscription,
  validateSubscriptionAccess,
  computeEffectiveStatus,
} from '../services/firebase/subscriptionService.js'

import { getPostLoginPath } from '../utils/authStatus.js'

test('ISSUE 1: User Directory Suspend & Reactivate Operations', async (t) => {
  const superAdmin = { uid: 'admin-123', email: 'admin@infravolt.gov.in', role: 'super_admin', accountStatus: 'active' }

  await t.test('1.1. Missing suspension reason is rejected', async () => {
    await assert.rejects(
      async () => {
        await suspendUserProfile('usr-target-1', { reason: '' }, superAdmin)
      },
      /A mandatory suspension reason is required/i,
    )

    await assert.rejects(
      async () => {
        await suspendUserProfile('usr-target-1', { reason: '   \n  \t  ' }, superAdmin)
      },
      /A mandatory suspension reason is required/i,
    )
  })

  await t.test('1.2. Missing or invalid user ID is rejected', async () => {
    await assert.rejects(
      async () => {
        await suspendUserProfile('', { reason: 'Violation of policy' }, superAdmin)
      },
      /user ID is required/i,
    )

    await assert.rejects(
      async () => {
        await suspendUserProfile('   ', { reason: 'Violation of policy' }, superAdmin)
      },
      /user ID is required/i,
    )
  })

  await t.test('1.3. Super Admin self-suspension is strictly rejected', async () => {
    await assert.rejects(
      async () => {
        await suspendUserProfile('admin-123', { reason: 'Attempting self suspension' }, superAdmin)
      },
      /A Super Admin cannot suspend its own account/i,
    )
  })

  await t.test('1.4. Unauthorized users cannot suspend any user', async () => {
    const engineer = { uid: 'eng-1', role: 'engineer', accountStatus: 'active' }
    const deptAdmin = { uid: 'dept-1', role: 'department', accountStatus: 'active' }
    const surveyor = { uid: 'srv-1', role: 'field_surveyor', accountStatus: 'active' }
    const applicant = { uid: 'app-1', role: 'applicant', accountStatus: 'pending' }

    for (const caller of [engineer, deptAdmin, surveyor, applicant]) {
      await assert.rejects(
        async () => {
          await suspendUserProfile('usr-target-1', { reason: 'Audit flag' }, caller)
        },
        /Only Super Administrators can suspend accounts/i,
      )
    }
  })

  await t.test('1.5. Inactive or suspended Super Admin accounts cannot suspend users', async () => {
    const suspendedAdmin = { uid: 'admin-sus', role: 'super_admin', accountStatus: 'suspended' }
    const pendingAdmin = { uid: 'admin-pend', role: 'super_admin', accountStatus: 'pending' }
    const rejectedAdmin = { uid: 'admin-rej', role: 'super_admin', accountStatus: 'rejected' }

    for (const caller of [suspendedAdmin, pendingAdmin, rejectedAdmin]) {
      await assert.rejects(
        async () => {
          await suspendUserProfile('usr-target-1', { reason: 'Audit flag' }, caller)
        },
        /Only Super Administrators can suspend accounts/i,
      )
    }
  })

  await t.test('1.6. Unauthenticated caller is rejected', async () => {
    await assert.rejects(
      async () => {
        await suspendUserProfile('usr-target-1', { reason: 'Audit flag' }, null)
      },
      /Only Super Administrators can suspend accounts|Authentication required/i,
    )
  })

  await t.test('1.7. Reactivate requires Super Admin authority and valid UID', async () => {
    const engineer = { uid: 'eng-1', role: 'engineer', accountStatus: 'active' }
    await assert.rejects(
      async () => {
        await reactivateUserProfile('usr-target-1', { notes: 'Cleared' }, engineer)
      },
      /Only Super Administrators can reactivate accounts/i,
    )

    await assert.rejects(
      async () => {
        await reactivateUserProfile('', { notes: 'Cleared' }, superAdmin)
      },
      /user ID is required/i,
    )
  })

  await t.test('1.8. Suspended users are denied access to portals and redirected', () => {
    assert.equal(getPostLoginPath('suspended'), '/access-denied')
    assert.equal(getPostLoginPath('Suspended'), '/access-denied')
  })

  await t.test('1.9. Database security rules AST enforces active accountStatus on all protected paths', () => {
    const rulesPath = path.resolve('database.rules.json')
    const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8')).rules

    // All operational endpoints strictly check accountStatus === 'active'
    const pathsToCheck = ['assignments', 'surveys', 'infrastructure', 'projects', 'subscriptions', 'documents']
    for (const p of pathsToCheck) {
      const readRule = rules[p]?.['.read'] || rules[p]?.$assignmentId?.['.read'] || ''
      assert.ok(
        readRule.includes("accountStatus').val() === 'active'"),
        `Path '${p}' must require accountStatus === 'active'`,
      )
    }
  })

  await t.test('1.10. Cloud Functions index.js exports suspendAccount and reactivateAccount', () => {
    const functionsPath = path.resolve('functions/index.js')
    const content = fs.readFileSync(functionsPath, 'utf8')

    assert.ok(content.includes('exports.suspendAccount'), 'functions/index.js must export suspendAccount')
    assert.ok(content.includes('exports.reactivateAccount'), 'functions/index.js must export reactivateAccount')
    assert.ok(content.includes('revokeRefreshTokens'), 'suspendAccount must revoke authentication refresh tokens')
  })

  await t.test('1.11. PortalWorkspace canonicalUsers retains rawStatus and lastActive', () => {
    const workspacePath = path.resolve('src/portals/PortalWorkspace.jsx')
    const content = fs.readFileSync(workspacePath, 'utf8')

    assert.ok(content.includes('rawStatus: u.rawStatus'), 'canonicalUsers must copy rawStatus')
    assert.ok(content.includes('lastActive: u.lastActive'), 'canonicalUsers must copy lastActive')
    assert.ok(content.includes('throw err'), 'updateRecord must rethrow errors so modal handles failure')
  })
})

test('ISSUE 2: Organization Subscription Activation & Razorpay Boundary', async (t) => {
  const superAdmin = { uid: 'admin-123', email: 'admin@infravolt.gov.in', role: 'super_admin', accountStatus: 'active' }
  const superAdminHyphen = { uid: 'admin-456', role: 'super-admin', status: 'Active' }
  const superAdminWithClaims = { uid: 'admin-789', email: 'admin@infravolt.gov.in', claims: { role: 'super_admin', accountStatus: 'active' } }

  await t.test('2.1. assertSuperAdmin authorizes active Super Admins with role or claims', () => {
    assert.doesNotThrow(() => assertSuperAdmin(superAdmin))
    assert.doesNotThrow(() => assertSuperAdmin(superAdminHyphen))
    assert.doesNotThrow(() => assertSuperAdmin(superAdminWithClaims))
  })

  await t.test('2.2. assertSuperAdmin strictly rejects unauthorized or inactive accounts', () => {
    const unauthorizedAccounts = [
      null,
      undefined,
      {},
      { uid: 'u1' },
      { uid: 'u2', role: 'department', accountStatus: 'active' },
      { uid: 'u3', role: 'engineer', accountStatus: 'active' },
      { uid: 'u4', role: 'field_surveyor', accountStatus: 'active' },
      { uid: 'u5', role: 'super_admin', accountStatus: 'suspended' },
      { uid: 'u6', role: 'super_admin', accountStatus: 'pending' },
      { uid: 'u7', role: 'super_admin', accountStatus: 'rejected' },
      { uid: 'u8', claims: { role: 'engineer', accountStatus: 'active' } },
      { uid: 'u9', claims: { role: 'super_admin', accountStatus: 'suspended' } },
    ]

    for (const acc of unauthorizedAccounts) {
      assert.throws(
        () => assertSuperAdmin(acc),
        /Access denied: Only an active Super Admin can perform subscription administrative actions/i,
      )
    }
  })

  await t.test('2.3. Pending subscription remains pending until explicitly activated', () => {
    const pendingSub = {
      organizationId: 'DEPT-MH-01',
      status: SUBSCRIPTION_STATUS.PENDING,
      paymentStatus: 'pending_activation',
    }
    assert.equal(computeEffectiveStatus(pendingSub), SUBSCRIPTION_STATUS.PENDING)
    const access = validateSubscriptionAccess(pendingSub, 'department')
    assert.equal(access.isAllowed, true)
    assert.equal(access.isReadOnly, true)
    assert.equal(access.status, SUBSCRIPTION_STATUS.PENDING)
  })

  await t.test('2.4. activateSubscription requires valid Super Admin and rejects missing organizationId', async () => {
    const regularUser = { uid: 'eng-1', role: 'engineer', accountStatus: 'active' }
    await assert.rejects(
      async () => {
        await activateSubscription('DEPT-MH-01', {}, regularUser)
      },
      /Access denied: Only an active Super Admin/i,
    )

    await assert.rejects(
      async () => {
        await activateSubscription('', {}, superAdmin)
      },
      /Organization ID is required/i,
    )
  })

  await t.test('2.5. Manual activation metadata is strictly decoupled from Razorpay payment', () => {
    // Inspect subscriptionService source code for manual activation attributes
    const subServicePath = path.resolve('src/services/firebase/subscriptionService.js')
    const content = fs.readFileSync(subServicePath, 'utf8')

    assert.ok(content.includes("activationMethod: 'MANUAL_ADMINISTRATIVE'"), 'Must record MANUAL_ADMINISTRATIVE method')
    assert.ok(content.includes('paymentVerified: false'), 'Must record paymentVerified: false')
    assert.ok(content.includes('paymentProvider: null'), 'Must keep paymentProvider null')
    assert.ok(content.includes('paymentTransactionId: null'), 'Must never fabricate a transaction ID')
    assert.ok(!content.includes("paymentStatus: 'paid'"), 'Must never mark unpaid subscription as paid')
  })

  await t.test('2.6. SubscriptionModules UI enforces confirmation and reason for manual activation', () => {
    const modulePath = path.resolve('src/portals/components/SubscriptionModules.jsx')
    const content = fs.readFileSync(modulePath, 'utf8')

    assert.ok(
      content.includes('Manual / Administrative Activation'),
      'Modal must be explicitly labelled as Manual / Administrative Activation',
    )
    assert.ok(
      content.includes('confirmedManual'),
      'UI must require an explicit manual activation confirmation step',
    )
    assert.ok(
      content.includes('Reason for Administrative Activation'),
      'UI must require an administrative reason for activation',
    )
    assert.ok(
      content.includes('Razorpay online payment gateway integration is pending'),
      'UI must clearly state that Razorpay payment gateway is not integrated',
    )
    assert.ok(
      content.includes('Payment Gateway: Not Integrated') || content.includes('Razorpay Decoupled'),
      'Table must indicate that payment gateway is decoupled/not integrated',
    )
    assert.ok(
      content.includes('Confirm Manual Activation'),
      'Submit button must display "Confirm Manual Activation"',
    )
    assert.ok(
      content.includes('isActivationFormValid'),
      'Modal must validate that reason, confirmedManual, plan, and duration are provided before enabling activation',
    )
    assert.ok(
      content.includes('notification-modal__footer'),
      'Modal must include an accessible notification-modal__footer for the submit and cancel actions',
    )
    assert.ok(
      content.includes('notification-modal__body'),
      'Modal content must be contained in a scrollable notification-modal__body',
    )
  })

  await t.test('2.7. PortalWorkspace passes authenticatedAdmin with role and claims to Subscriptions view', () => {
    const workspacePath = path.resolve('src/portals/PortalWorkspace.jsx')
    const content = fs.readFileSync(workspacePath, 'utf8')

    assert.ok(
      content.includes('authenticatedAdmin || user'),
      'PortalWorkspace must pass authenticatedAdmin with role and status to SubscriptionsSuperAdminView',
    )
  })

  await t.test('2.8. Existing subscription statuses and access control remain functional', () => {
    const now = Date.now()
    const activeSub = {
      status: SUBSCRIPTION_STATUS.ACTIVE,
      expiryDate: now + 30 * 24 * 60 * 60 * 1000,
    }
    const expiredSub = {
      status: SUBSCRIPTION_STATUS.ACTIVE,
      expiryDate: now - 1000,
    }
    const suspendedSub = {
      status: SUBSCRIPTION_STATUS.SUSPENDED,
      suspensionReason: 'Audit review pending',
    }

    assert.equal(computeEffectiveStatus(activeSub), SUBSCRIPTION_STATUS.ACTIVE)
    assert.equal(computeEffectiveStatus(expiredSub), SUBSCRIPTION_STATUS.EXPIRED)
    assert.equal(computeEffectiveStatus(suspendedSub), SUBSCRIPTION_STATUS.SUSPENDED)

    assert.equal(validateSubscriptionAccess(activeSub, 'department').isReadOnly, false)
    assert.equal(validateSubscriptionAccess(expiredSub, 'department').isReadOnly, true)
    assert.equal(validateSubscriptionAccess(suspendedSub, 'department').isAllowed, false)

    // Super Admin is never blocked
    assert.equal(validateSubscriptionAccess(suspendedSub, 'super_admin').isAllowed, true)
    assert.equal(validateSubscriptionAccess(suspendedSub, 'super_admin').isReadOnly, false)
  })
})
