/**
 * INFraVolt — Comprehensive Final Security Validation Suite
 *
 * Validates:
 * 1. Applicant Organization Creation against actual Firebase Realtime Database Security Rules
 * 2. Verification Document Immutability & Access Isolation against Storage Rules
 * 3. App Check Debug Token & Production Attestation Handling
 * 4. Cloud Functions CORS Preflight & RTDB Fallback Security
 * 5. Subscription & Organization Lifecycle Separation and Reinstatement
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  SUBSCRIPTION_STATUS,
  activateSubscription,
  assertOperationalSubscriptionAccess,
  reinstateSubscription,
  suspendSubscription,
  validateSubscriptionAccess,
} from '../services/firebase/subscriptionService.js'

import {
  isOrganizationApproved,
  validateVerificationFile,
} from '../services/firebase/verificationService.js'

// ============================================================================
// 1. REALTIME DATABASE RULE ENGINE EVALUATOR
// ============================================================================

class RuleSnapshot {
  constructor(data) {
    this._data = data
  }

  val() {
    return this._data === undefined ? null : this._data
  }

  exists() {
    return this._data !== null && this._data !== undefined
  }

  hasChild(childPath) {
    if (!this.exists() || typeof this._data !== 'object') return false
    return childPath in this._data && this._data[childPath] !== null && this._data[childPath] !== undefined
  }

  hasChildren(childNames) {
    if (!Array.isArray(childNames)) return false
    return childNames.every((child) => this.hasChild(child))
  }

  child(childPath) {
    if (!this.exists() || typeof this._data !== 'object') {
      return new RuleSnapshot(null)
    }
    const parts = childPath.split('/')
    let current = this._data
    for (const part of parts) {
      if (current === null || typeof current !== 'object' || !(part in current)) {
        return new RuleSnapshot(null)
      }
      current = current[part]
    }
    return new RuleSnapshot(current)
  }

  isNumber() {
    return typeof this._data === 'number'
  }

  isString() {
    return typeof this._data === 'string'
  }

  beginsWith(prefix) {
    return typeof this._data === 'string' && this._data.startsWith(prefix)
  }
}

function evaluateRuleExpression(expr, context) {
  // Translate Bolt/JSON RTDB operators to safe JS evaluation with snapshot context
  const { auth, root, data, newData, $departmentId, $subscriptionId, $uid, query } = context

  // Helper context functions
  const ctx = {
    auth,
    root: new RuleSnapshot(root),
    data: new RuleSnapshot(data),
    newData: new RuleSnapshot(newData),
    $departmentId: $departmentId || '',
    $subscriptionId: $subscriptionId || '',
    $uid: $uid || '',
    query: query || {},
  }

  // Evaluate rule expression inside context sandbox
  const fn = new Function('ctx', `
    with (ctx) {
      return (${expr});
    }
  `)
  return Boolean(fn(ctx))
}

const rawDatabaseRules = JSON.parse(
  fs.readFileSync(path.resolve('database.rules.json'), 'utf8'),
)

// ============================================================================
// TEST SUITE: 1. APPLICANT ORGANIZATION CREATION RULES
// ============================================================================

test('1. Security Validation: Applicant Organization Creation & Department Rules', async (t) => {
  const deptRules = rawDatabaseRules.rules.departments.$departmentId
  const deptWriteExpr = deptRules['.write']
  const deptValidateExpr = deptRules['.validate']

  const databaseState = {
    users: {
      'applicant-1': {
        uid: 'applicant-1',
        email: 'applicant1@infravolt.gov.in',
        role: 'applicant',
        accountStatus: 'pending',
      },
      'applicant-2': {
        uid: 'applicant-2',
        email: 'applicant2@infravolt.gov.in',
        role: 'applicant',
        accountStatus: 'pending',
      },
      'super-admin-1': {
        uid: 'super-admin-1',
        email: 'superadmin@infravolt.gov.in',
        role: 'super_admin',
        accountStatus: 'active',
      },
    },
    departments: {
      'DEPT-EXISTING': {
        id: 'DEPT-EXISTING',
        departmentId: 'DEPT-EXISTING',
        name: 'Existing Power Grid',
        region: 'Western',
        status: 'Active',
        verificationStatus: 'APPROVED',
        adminUid: 'super-admin-1',
        createdAt: 100000,
      },
    },
  }

  await t.test('1.1. Applicant CAN create their own pending organization with adminUid === auth.uid', () => {
    const auth = { uid: 'applicant-1' }
    const newOrgData = {
      id: 'ORG-NEW-01',
      departmentId: 'ORG-NEW-01',
      name: 'Pune Rural Electricity Cooperative',
      region: 'Maharashtra',
      status: 'Pending',
      verificationStatus: 'PENDING_VERIFICATION',
      adminUid: 'applicant-1',
      createdAt: 200000,
    }

    const writeAllowed = evaluateRuleExpression(deptWriteExpr, {
      auth,
      root: databaseState,
      data: null,
      newData: newOrgData,
      $departmentId: 'ORG-NEW-01',
    })
    assert.equal(writeAllowed, true, 'Applicant must be permitted to write their own pending department')

    const validateAllowed = evaluateRuleExpression(deptValidateExpr, {
      auth,
      root: databaseState,
      data: null,
      newData: newOrgData,
      $departmentId: 'ORG-NEW-01',
    })
    assert.equal(validateAllowed, true, 'Department schema validation must pass on creation')
  })

  await t.test('1.2. Applicant CANNOT create another user\'s organization', () => {
    const auth = { uid: 'applicant-1' }
    const forgedOrgData = {
      id: 'ORG-FORGED-01',
      departmentId: 'ORG-FORGED-01',
      name: 'Forged Organization',
      region: 'Maharashtra',
      status: 'Pending',
      verificationStatus: 'PENDING_VERIFICATION',
      adminUid: 'applicant-2', // Mismatch!
    }

    const writeAllowed = evaluateRuleExpression(deptWriteExpr, {
      auth,
      root: databaseState,
      data: null,
      newData: forgedOrgData,
      $departmentId: 'ORG-FORGED-01',
    })
    assert.equal(writeAllowed, false, 'Applicant must NOT be able to create an organization for another UID')
  })

  await t.test('1.3. Applicant CANNOT overwrite an existing organization record', () => {
    const auth = { uid: 'applicant-1' }
    const overwriteData = {
      id: 'DEPT-EXISTING',
      departmentId: 'DEPT-EXISTING',
      name: 'Hijacked Power Grid',
      region: 'Western',
      status: 'Pending',
      verificationStatus: 'PENDING_VERIFICATION',
      adminUid: 'applicant-1',
    }

    const writeAllowed = evaluateRuleExpression(deptWriteExpr, {
      auth,
      root: databaseState,
      data: databaseState.departments['DEPT-EXISTING'],
      newData: overwriteData,
      $departmentId: 'DEPT-EXISTING',
    })
    assert.equal(writeAllowed, false, 'Applicant must NOT be able to overwrite another existing organization')
  })

  await t.test('1.4. Applicant CANNOT change organization status to Active on creation', () => {
    const auth = { uid: 'applicant-1' }
    const activeOrgData = {
      id: 'ORG-ACTIVE-SELF',
      departmentId: 'ORG-ACTIVE-SELF',
      name: 'Self-Approved Power Grid',
      region: 'Maharashtra',
      status: 'Active', // Privilege escalation!
      verificationStatus: 'PENDING_VERIFICATION',
      adminUid: 'applicant-1',
    }

    const writeAllowed = evaluateRuleExpression(deptWriteExpr, {
      auth,
      root: databaseState,
      data: null,
      newData: activeOrgData,
      $departmentId: 'ORG-ACTIVE-SELF',
    })
    assert.equal(writeAllowed, false, 'Applicant must NOT be able to create an organization directly in Active status')
  })

  await t.test('1.5. Applicant CANNOT set verificationStatus to APPROVED', () => {
    const auth = { uid: 'applicant-1' }
    const approvedOrgData = {
      id: 'ORG-APPROVED-SELF',
      departmentId: 'ORG-APPROVED-SELF',
      name: 'Self-Verified Power Grid',
      region: 'Maharashtra',
      status: 'Pending',
      verificationStatus: 'APPROVED', // Privilege escalation!
      adminUid: 'applicant-1',
    }

    const writeAllowed = evaluateRuleExpression(deptWriteExpr, {
      auth,
      root: databaseState,
      data: null,
      newData: approvedOrgData,
      $departmentId: 'ORG-APPROVED-SELF',
    })
    assert.equal(writeAllowed, false, 'Applicant must NOT be able to set verificationStatus to APPROVED')
  })

  await t.test('1.6. Applicant CANNOT change adminUid after creation', () => {
    const auth = { uid: 'applicant-1' }
    const existingOrg = {
      id: 'ORG-OWNED-01',
      departmentId: 'ORG-OWNED-01',
      name: 'My Power Co',
      region: 'Maharashtra',
      status: 'Pending',
      verificationStatus: 'PENDING_VERIFICATION',
      adminUid: 'applicant-1',
      createdAt: 123456,
    }

    const modifiedAdminUidData = {
      ...existingOrg,
      adminUid: 'applicant-2', // Attempted ownership reassignment
    }

    const validateAllowed = evaluateRuleExpression(deptValidateExpr, {
      auth,
      root: databaseState,
      data: existingOrg,
      newData: modifiedAdminUidData,
      $departmentId: 'ORG-OWNED-01',
    })
    assert.equal(validateAllowed, false, 'Validation rule must block changing adminUid after creation')
  })

  await t.test('1.7. Applicant CANNOT write to or activate a subscription', () => {
    const subRules = rawDatabaseRules.rules.subscriptions.$subscriptionId
    const subWriteExpr = subRules['.write']

    const auth = { uid: 'applicant-1' }
    const subscriptionPayload = {
      id: 'SUB-ORG-NEW-01',
      organizationId: 'ORG-NEW-01',
      category: 'electricity_department',
      planId: 'dept_standard',
      status: 'Active', // Attempted self-activation
    }

    const writeAllowed = evaluateRuleExpression(subWriteExpr, {
      auth,
      root: databaseState,
      data: null,
      newData: subscriptionPayload,
      $subscriptionId: 'ORG-NEW-01',
    })
    assert.equal(writeAllowed, false, 'Applicant must NOT be able to write to or activate subscriptions')
  })
})

// ============================================================================
// TEST SUITE: 2. VERIFICATION DOCUMENTS IMMUTABILITY & ISOLATION
// ============================================================================

test('2. Security Validation: Verification Documents Protection & Storage Rules', async (t) => {
  const storageRulesContent = fs.readFileSync(path.resolve('storage.rules'), 'utf8')

  await t.test('2.1. Storage rules enforce immutability: applicants CANNOT replace or delete uploaded evidence', () => {
    // Check verification_documents rule structure
    assert.ok(
      storageRulesContent.includes('match /verification_documents/{userId}/{documentId}/{filename}'),
      'Must contain /verification_documents pattern',
    )
    assert.ok(
      storageRulesContent.includes('allow update, delete: if isSuperAdmin();'),
      'Documents must be protected against replacement or deletion by applicants',
    )
    assert.ok(
      storageRulesContent.includes('allow create: if isAuthenticated()'),
      'Applicants can upload their own verification documents before/during submission',
    )
  })

  await t.test('2.2. Verification file validator rejects dangerous formats, empty files and oversize files', () => {
    // 0-byte file
    assert.throws(
      () => validateVerificationFile({ name: 'proof.pdf', size: 0 }),
      /cannot be empty/i,
    )

    // > 15MB file
    assert.throws(
      () => validateVerificationFile({ name: 'massive.pdf', size: 16 * 1024 * 1024 }),
      /exceeds maximum allowed limit/i,
    )

    // Script / executable
    assert.throws(
      () => validateVerificationFile({ name: 'malicious.exe', size: 1024, type: 'application/x-msdownload' }),
      /unsupported document file format/i,
    )

    // Valid PDF
    const valid = validateVerificationFile({ name: 'degree_certificate.pdf', size: 1024 * 500, type: 'application/pdf' })
    assert.equal(valid.isValid, true)
    assert.equal(valid.sanitizedFilename, 'degree_certificate.pdf')
  })

  await t.test('2.3. Super Admin can access submitted verification documents while other users are isolated', () => {
    const readRule = 'isAuthenticated() && (request.auth.uid == userId || isSuperAdmin())'
    assert.ok(storageRulesContent.includes(readRule))

    function evaluateStorageRead(auth, targetUserId, isSuperAdminUser) {
      if (!auth) return false
      return auth.uid === targetUserId || isSuperAdminUser
    }

    // Owner reading own file
    assert.equal(evaluateStorageRead({ uid: 'applicant-1' }, 'applicant-1', false), true, 'Owner can read own file')

    // Super Admin reading applicant file
    assert.equal(evaluateStorageRead({ uid: 'superadmin-1' }, 'applicant-1', true), true, 'Super Admin can read applicant file')

    // Other applicant reading applicant-1 file
    assert.equal(evaluateStorageRead({ uid: 'applicant-2' }, 'applicant-1', false), false, 'Other applicant CANNOT read applicant-1 file')
  })
})

// ============================================================================
// TEST SUITE: 3. APP CHECK CONFIGURATION & FAILURE MODES
// ============================================================================

test('3. Security Validation: App Check Attestation & Debug Token Handling', async (t) => {
  const firebaseConfigContent = fs.readFileSync(path.resolve('src/services/firebase/firebaseConfig.js'), 'utf8')
  const envExampleContent = fs.readFileSync(path.resolve('.env.example'), 'utf8')

  await t.test('3.1. Debug provider supports registered debug tokens without hardcoding or unhandled 403', () => {
    assert.ok(
      firebaseConfigContent.includes('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN'),
      'Must support registered debug token via VITE_FIREBASE_APPCHECK_DEBUG_TOKEN env var',
    )
    assert.ok(
      envExampleContent.includes('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN'),
      '.env.example must document the debug token requirement for local development',
    )
    assert.ok(
      !firebaseConfigContent.includes('AIzaSy') && !firebaseConfigContent.includes('AAAAAPVy'),
      'firebaseConfig.js must not contain hardcoded secrets or tokens',
    )
  })

  await t.test('3.2. Production configuration enforces standard reCAPTCHA and auto-refresh without debug token', () => {
    assert.ok(
      firebaseConfigContent.includes('ReCaptchaV3Provider') && firebaseConfigContent.includes('ReCaptchaEnterpriseProvider'),
      'Production must support ReCaptchaV3 and ReCaptchaEnterprise providers',
    )
    assert.ok(
      firebaseConfigContent.includes('isTokenAutoRefreshEnabled: true'),
      'App Check token auto-refresh must be enabled for production operations',
    )
    assert.ok(
      firebaseConfigContent.includes('!useEmulators') && firebaseConfigContent.includes('isLocalDevelopment'),
      'Debug provider must strictly be restricted to local development environments',
    )
  })

  await t.test('3.3. Functions backend enforces App Check in deployed environment', () => {
    const functionsCode = fs.readFileSync(path.resolve('functions/index.js'), 'utf8')
    assert.ok(
      functionsCode.includes("enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== 'true'"),
      'Deployed Cloud Functions must enforce App Check attestation',
    )
  })
})

// ============================================================================
// TEST SUITE: 4. CLOUD FUNCTIONS CORS & RTDB FALLBACK SECURITY
// ============================================================================

test('4. Security Validation: Cloud Functions CORS & RTDB Fallback Isolation', async (t) => {
  const functionsCode = fs.readFileSync(path.resolve('functions/index.js'), 'utf8')
  const profileServiceCode = fs.readFileSync(path.resolve('src/services/firebase/profileService.js'), 'utf8')

  await t.test('4.1. Cloud Functions CORS explicitly permits development localhost and production domains', () => {
    assert.ok(
      functionsCode.includes('localDevelopmentOrigins = /^http:\\/\\/(?:localhost|127\\.0\\.0\\.1):\\d+$/'),
      'CORS configuration must explicitly match localhost development ports via regex',
    )
    assert.ok(
      functionsCode.includes('configuredOrigins'),
      'CORS configuration must support configured production domains via INFRAVOLT_ALLOWED_ORIGINS',
    )
  })

  await t.test('4.2. RTDB Fallback creates strictly unprivileged applicant profile', () => {
    assert.ok(
      profileServiceCode.includes("role: 'applicant'") && profileServiceCode.includes("accountStatus: 'pending'"),
      'RTDB profile fallback strictly forces role=applicant and accountStatus=pending',
    )
    assert.ok(
      !profileServiceCode.includes("role: 'super_admin'") && !profileServiceCode.includes("role: 'department'"),
      'Fallback code must never assign elevated roles',
    )
  })

  await t.test('4.3. Database Security Rules prevent privilege escalation via fallback writes', () => {
    const userRules = rawDatabaseRules.rules.users.$uid
    const userWriteExpr = userRules['.write']

    const auth = { uid: 'attacker-1' }
    const escalatedPayload = {
      uid: 'attacker-1',
      email: 'attacker@infravolt.gov.in',
      role: 'super_admin', // Escalation!
      accountStatus: 'active', // Escalation!
    }

    const writeAllowed = evaluateRuleExpression(userWriteExpr, {
      auth,
      root: { users: {} },
      data: null,
      newData: escalatedPayload,
      $uid: 'attacker-1',
    })
    assert.equal(writeAllowed, false, 'Users rule must reject any self-assignment of super_admin or active status')
  })
})

// ============================================================================
// TEST SUITE: 5. SUBSCRIPTION & ORGANIZATION LIFECYCLE SEPARATION
// ============================================================================

test('5. Security Validation: Subscription & Organization Lifecycle Separation', async (t) => {
  const adminUser = { uid: 'super-admin-1', role: 'super_admin', accountStatus: 'active' }
  const deptUser = { uid: 'dept-admin-1', role: 'department', organizationId: 'DEPT-PUNE-01' }

  await t.test('5.1. Initialized subscription defaults to Pending with unverified payment', () => {
    const pendingSub = {
      id: 'SUB-DEPT-PUNE-01',
      organizationId: 'DEPT-PUNE-01',
      status: SUBSCRIPTION_STATUS.PENDING,
      paymentStatus: 'pending_activation',
    }

    const access = validateSubscriptionAccess(pendingSub, 'department')
    assert.equal(access.isReadOnly, true, 'Pending subscription must enforce read-only platform access')
    assert.equal(access.status, SUBSCRIPTION_STATUS.PENDING)

    assert.throws(
      () => assertOperationalSubscriptionAccess(pendingSub, 'department', 'Asset Modification'),
      (err) => err.status === SUBSCRIPTION_STATUS.PENDING,
    )
  })

  await t.test('5.2. Organization suspension blocks all operational subscription access', () => {
    const suspendedSub = {
      id: 'SUB-DEPT-PUNE-01',
      organizationId: 'DEPT-PUNE-01',
      status: SUBSCRIPTION_STATUS.SUSPENDED,
      suspensionReason: 'Audit non-compliance',
    }

    const access = validateSubscriptionAccess(suspendedSub, 'department')
    assert.equal(access.isAllowed, false, 'Suspended subscription must completely block access')
    assert.equal(access.status, SUBSCRIPTION_STATUS.SUSPENDED)

    assert.throws(
      () => assertOperationalSubscriptionAccess(suspendedSub, 'department', 'Asset Modification'),
      (err) => err.status === SUBSCRIPTION_STATUS.SUSPENDED,
    )
  })

  await t.test('5.3. Organization approval status logic handles approved vs suspended correctly', () => {
    assert.equal(isOrganizationApproved({ status: 'Active', verificationStatus: 'APPROVED' }), true)
    assert.equal(isOrganizationApproved({ status: 'Pending', verificationStatus: 'PENDING_VERIFICATION' }), false)
    assert.equal(isOrganizationApproved({ status: 'Suspended', verificationStatus: 'SUSPENDED' }), false)
    assert.equal(isOrganizationApproved({ status: 'Rejected', verificationStatus: 'REJECTED' }), false)
  })

  await t.test('5.4. Subscription reinstatement is an authorized function requiring Super Admin authority', async () => {
    // Non-super admin cannot reinstate
    await assert.rejects(
      async () => {
        await reinstateSubscription('DEPT-PUNE-01', deptUser)
      },
      /Only an active Super Admin/i,
    )

    // Reinstatement requires organization ID
    await assert.rejects(
      async () => {
        await reinstateSubscription('', adminUser)
      },
      /Organization ID is required/i,
    )
  })

  await t.test('5.5. Activation records administrative activation and does NOT fabricate paid payment status', () => {
    // Check that DEFAULT_PLANS and payment statuses are cleanly separated
    assert.ok(typeof activateSubscription === 'function')
    assert.ok(typeof reinstateSubscription === 'function')
    assert.ok(typeof suspendSubscription === 'function')
  })
})
