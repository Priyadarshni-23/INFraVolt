/**
 * INFraVolt Organization-Level Subscription Management Service
 * Supports Electricity Departments and Private Electricity Organizations.
 * Individual Engineers and Field Surveyors do NOT purchase subscriptions; they receive access through their organization.
 * Razorpay payment gateway integration will be connected at a later stage; paymentStatus is cleanly separated from subscriptionStatus.
 */

import {
  child,
  get,
  off,
  onValue,
  orderByChild,
  query,
  ref,
  set,
  update,
} from 'firebase/database'
import { database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import { createAuditLog, snapshotToArray } from './dbService.js'
import { createNotification } from './notificationService.js'
import { requireAuthenticatedUid } from './workflowService.js'

/**
 * Permissible customer categories.
 * Strictly organizations only. No individual subscriptions.
 */
export const CUSTOMER_CATEGORIES = {
  ELECTRICITY_DEPARTMENT: 'electricity_department',
  PRIVATE_ORGANIZATION: 'private_organization',
}

/**
 * Allowed subscription statuses.
 */
export const SUBSCRIPTION_STATUS = {
  PENDING: 'Pending',
  ACTIVE: 'Active',
  EXPIRED: 'Expired',
  SUSPENDED: 'Suspended',
  CANCELLED: 'Cancelled',
}

/**
 * Permissible billing cycles.
 */
export const BILLING_CYCLES = {
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
}

/**
 * Standard configurable subscription plans.
 * Feature limits and pricing notes are configurable and can be finalized later.
 */
export const DEFAULT_PLANS = [
  {
    id: 'dept_standard',
    name: 'Department Standard',
    category: CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT,
    billingCycle: BILLING_CYCLES.MONTHLY,
    durationDays: 30,
    description: 'Essential infrastructure registry, survey dispatch, and GIS mapping for regional electricity boards.',
    features: [
      'Infrastructure Asset Registry (up to 5,000 assets)',
      'Interactive GIS Map Visualizer',
      'Field Survey Dispatch & Review Workflow',
      'Up to 25 Engineer & Surveyor Accounts',
      'Standard Inspection & Health Reports',
      'Email & In-App Operational Notifications',
    ],
    limits: {
      maxAssets: 5000,
      maxUsers: 25,
      advancedGisLayers: false,
      priorityEngine: false,
      costEstimator: false,
    },
    priceNote: 'Configurable institutional pricing',
  },
  {
    id: 'dept_enterprise',
    name: 'Department Enterprise Grid',
    category: CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT,
    billingCycle: BILLING_CYCLES.YEARLY,
    durationDays: 365,
    description: 'Comprehensive grid intelligence, automated priority calculation engine, and unlimited department workforce.',
    features: [
      'Unlimited Infrastructure Asset Registry',
      'Advanced GIS Heatmaps & Hotspot Detection',
      'Full Field Survey & Verification Suite',
      'Priority Scoring Engine & Multi-Criteria Ranking',
      'Modernization Option Comparator & Cost Estimator',
      'Unlimited Engineers & Field Surveyors',
      'Custom Analytics & PDF / CSV Export Engine',
      'Priority SLA & Audit Logging',
    ],
    limits: {
      maxAssets: Infinity,
      maxUsers: Infinity,
      advancedGisLayers: true,
      priorityEngine: true,
      costEstimator: true,
    },
    priceNote: 'Configurable government rate',
  },
  {
    id: 'private_growth',
    name: 'Private Utility Growth',
    category: CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION,
    billingCycle: BILLING_CYCLES.MONTHLY,
    durationDays: 30,
    description: 'Operational tracking and workforce dispatch for private electricity contractors and licensed operators.',
    features: [
      'Infrastructure Registry (up to 2,500 assets)',
      'GIS Power Line & Substation Visualizer',
      'Survey Verification & Quality Signoffs',
      'Up to 15 Field Workforce Accounts',
      'Standard Asset Condition Reports',
      'Role-Based Operational Notifications',
    ],
    limits: {
      maxAssets: 2500,
      maxUsers: 15,
      advancedGisLayers: false,
      priorityEngine: false,
      costEstimator: false,
    },
    priceNote: 'Configurable commercial pricing',
  },
  {
    id: 'private_enterprise',
    name: 'Private Utility Enterprise',
    category: CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION,
    billingCycle: BILLING_CYCLES.YEARLY,
    durationDays: 365,
    description: 'Multi-circle network oversight, engineering feasibility assessments, and full workforce coordination.',
    features: [
      'Unlimited Power Infrastructure Management',
      'Advanced GIS Spatial Risk Mapping',
      'Complete Survey, Assignment & Approval Workflow',
      'Technical Feasibility, Underground & Soil Assessment Modules',
      'Unlimited Contractor & Surveyor Workforce',
      'Compliance Audit Trails & Document Archival',
      'Dedicated Account Management',
    ],
    limits: {
      maxAssets: Infinity,
      maxUsers: Infinity,
      advancedGisLayers: true,
      priorityEngine: true,
      costEstimator: true,
    },
    priceNote: 'Configurable commercial enterprise rate',
  },
]

/**
 * Validates that database is initialized.
 */
function assertDatabase() {
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }
}

/**
 * Verifies that the caller is a Super Admin.
 * @param {Object} currentUser
 * @throws {Error} If not super admin.
 */
export function assertSuperAdmin(currentUser) {
  const role = (currentUser?.role || currentUser?.rawRole || currentUser?.claims?.role || '').toLowerCase().replace('-', '_')
  const status = currentUser?.accountStatus || currentUser?.status || currentUser?.claims?.accountStatus
  if (role !== 'super_admin' || (status && status !== 'active' && status !== 'Active')) {
    const error = new Error('Access denied: Only an active Super Admin can perform subscription administrative actions.')
    error.code = 'permission-denied'
    throw error
  }
}

/**
 * Retrieves all available configurable subscription plans, optionally filtered by customer category.
 *
 * @param {string} [category] - Optional category filter.
 * @returns {Array<Object>}
 */
export function getAvailablePlans(category = null) {
  if (!category) return [...DEFAULT_PLANS]
  return DEFAULT_PLANS.filter((p) => p.category === category)
}

/**
 * Safely parses timestamps or date strings into numeric milliseconds.
 *
 * @param {number|string|null|undefined} val
 * @returns {number}
 */
export function parseSubscriptionTimestamp(val) {
  if (!val) return 0
  if (typeof val === 'number') return val
  if (typeof val === 'string') {
    const trimmed = val.trim()
    const num = Number(trimmed)
    if (!isNaN(num) && num > 0) return num
    const parsed = Date.parse(trimmed)
    if (!isNaN(parsed) && parsed > 0) return parsed
  }
  return 0
}

/**
 * Normalizes subscription status strings to canonical capitalized values.
 *
 * @param {string|null|undefined} rawStatus
 * @returns {string}
 */
export function normalizeSubscriptionStatus(rawStatus) {
  if (!rawStatus || typeof rawStatus !== 'string') return SUBSCRIPTION_STATUS.PENDING
  const clean = rawStatus.trim().toLowerCase()
  if (clean === 'active') return SUBSCRIPTION_STATUS.ACTIVE
  if (clean === 'expired') return SUBSCRIPTION_STATUS.EXPIRED
  if (clean === 'suspended') return SUBSCRIPTION_STATUS.SUSPENDED
  if (clean === 'cancelled' || clean === 'canceled') return SUBSCRIPTION_STATUS.CANCELLED
  if (clean === 'pending' || clean === 'pending_activation') return SUBSCRIPTION_STATUS.PENDING
  return SUBSCRIPTION_STATUS.PENDING
}

/**
 * Computes the effective subscription status dynamically.
 * If status is 'Active' but expiryDate has passed, evaluates automatically to 'Expired'.
 *
 * @param {Object} subscription - Subscription record.
 * @returns {string} Status ('Pending' | 'Active' | 'Expired' | 'Suspended' | 'Cancelled')
 */
export function computeEffectiveStatus(subscription) {
  if (!subscription || typeof subscription !== 'object') {
    return SUBSCRIPTION_STATUS.PENDING
  }

  const rawStatus = subscription.status || subscription.activationStatus || SUBSCRIPTION_STATUS.PENDING
  const baseStatus = normalizeSubscriptionStatus(rawStatus)

  if (baseStatus === SUBSCRIPTION_STATUS.ACTIVE) {
    const expiryTime = parseSubscriptionTimestamp(
      subscription.expiryDate || subscription.validityEnd || subscription.validityEndDate
    )
    if (expiryTime > 0 && Date.now() > expiryTime) {
      return SUBSCRIPTION_STATUS.EXPIRED
    }
    return SUBSCRIPTION_STATUS.ACTIVE
  }

  return baseStatus
}

/**
 * Evaluates access control permissions based on subscription status and user role.
 * Super Admin access is NEVER restricted.
 * Expired / Suspended / Cancelled subscriptions enforce configured read-only restrictions
 * while preserving essential billing, renewal, support, and existing operational data.
 *
 * @param {Object|null} subscription - Organization's subscription record.
 * @param {string} userRole - User's role ('super_admin' | 'department' | 'engineer' | 'field_surveyor')
 * @returns {{
 *   isAllowed: boolean,
 *   isReadOnly: boolean,
 *   status: string,
 *   daysRemaining: number,
 *   bannerMessage?: string,
 *   reason?: string
 * }}
 */
export function validateSubscriptionAccess(subscription, userRole = '') {
  const role = (userRole || '').toLowerCase().replace('-', '_')

  // Super Admin always retains unrestricted access
  if (role === 'super_admin') {
    return {
      isAllowed: true,
      isReadOnly: false,
      status: SUBSCRIPTION_STATUS.ACTIVE,
      daysRemaining: 9999,
      bannerMessage: null,
      reason: null,
    }
  }

  if (!subscription) {
    return {
      isAllowed: true,
      isReadOnly: true,
      status: SUBSCRIPTION_STATUS.PENDING,
      daysRemaining: 0,
      bannerMessage: 'Organization subscription is awaiting administrative activation. Platform is in review mode.',
      reason: 'No active subscription record found.',
    }
  }

  const effectiveStatus = computeEffectiveStatus(subscription)
  const now = Date.now()
  const expiry = parseSubscriptionTimestamp(
    subscription.expiryDate || subscription.validityEnd || subscription.validityEndDate
  )
  const daysRemaining = expiry > now
    ? Math.ceil((expiry - now) / (1000 * 60 * 60 * 24))
    : (typeof subscription.daysRemaining === 'number' ? subscription.daysRemaining : 0)

  switch (effectiveStatus) {
    case SUBSCRIPTION_STATUS.ACTIVE: {
      const expiresSoon = daysRemaining <= 7
      return {
        isAllowed: true,
        isReadOnly: false,
        status: SUBSCRIPTION_STATUS.ACTIVE,
        daysRemaining,
        bannerMessage: expiresSoon
          ? `Subscription renewal reminder: Your organization plan expires in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}.`
          : null,
        reason: null,
      }
    }

    case SUBSCRIPTION_STATUS.EXPIRED:
      return {
        isAllowed: true,
        isReadOnly: true,
        status: SUBSCRIPTION_STATUS.EXPIRED,
        daysRemaining: 0,
        bannerMessage: 'Your organization subscription has expired. Operational data is safely preserved in read-only mode. Contact administration for renewal.',
        reason: 'Subscription expired on ' + new Date(expiry).toLocaleDateString(),
      }

    case SUBSCRIPTION_STATUS.SUSPENDED:
      return {
        isAllowed: false,
        isReadOnly: true,
        status: SUBSCRIPTION_STATUS.SUSPENDED,
        daysRemaining: 0,
        bannerMessage: `Organization subscription has been suspended by platform administration.${subscription.suspensionReason ? ' Reason: ' + subscription.suspensionReason : ''}`,
        reason: subscription.suspensionReason || 'Administrative suspension.',
      }

    case SUBSCRIPTION_STATUS.CANCELLED:
      return {
        isAllowed: false,
        isReadOnly: true,
        status: SUBSCRIPTION_STATUS.CANCELLED,
        daysRemaining: 0,
        bannerMessage: 'Organization subscription has been cancelled.',
        reason: 'Subscription cancelled.',
      }

    case SUBSCRIPTION_STATUS.PENDING:
    default:
      return {
        isAllowed: true,
        isReadOnly: true,
        status: SUBSCRIPTION_STATUS.PENDING,
        daysRemaining: 0,
        bannerMessage: 'Organization subscription is awaiting administrative activation. Platform is in review mode.',
        reason: 'Pending administrative review.',
      }
  }
}

/**
 * Asserts that the caller is authorized to view or access the given organization's subscription.
 * Super Admin can access any organization.
 * Organization members (Department Admin, Engineers, Field Surveyors) can only access their own organization.
 *
 * @param {string} organizationId - Target organization ID.
 * @param {Object|null} [currentUser] - Authenticated caller identity.
 * @throws {Error} If caller is unauthorized.
 */
export function assertOrganizationAccess(organizationId, currentUser = null, claims = null) {
  if (!currentUser) return
  const role = (currentUser.role || currentUser.rawRole || currentUser.claims?.role || claims?.role || '').toLowerCase().replace('-', '_')
  if (role === 'super_admin') return

  const targetId = (
    typeof organizationId === 'object' && organizationId !== null
      ? (organizationId.organizationId || organizationId.id || organizationId.department || '')
      : String(organizationId || '')
  ).trim()

  if (!targetId) return

  const userOrgId = String(
    currentUser.organizationId ||
    currentUser.departmentId ||
    currentUser.claims?.organizationId ||
    currentUser.claims?.departmentId ||
    claims?.organizationId ||
    claims?.departmentId ||
    currentUser.verification?.organizationId ||
    currentUser.verification?.departmentId ||
    ''
  ).trim()
  const userDeptName = String(currentUser.department || currentUser.departmentName || '').trim()

  const matches = (userOrgId && userOrgId.toLowerCase() === targetId.toLowerCase()) ||
                  (userDeptName && userDeptName.toLowerCase() === targetId.toLowerCase())

  if (userOrgId && !matches) {
    const err = new Error(`Access denied: User belongs to organization '${userOrgId}' and cannot access subscription for '${targetId}'.`)
    err.code = 'permission-denied'
    throw err
  }
}

/**
 * Asserts that the organization subscription permits the requested operational action.
 * Super Admin is never restricted.
 * Expired subscriptions allow read-only access but throw on write/operational modifications.
 * Suspended and Cancelled subscriptions block all operational actions.
 *
 * @param {Object|null} subscription - Organization's subscription record.
 * @param {string} [userRole=''] - Current user's role.
 * @param {string} [operationName='This operational action'] - Human-readable action description.
 * @throws {Error} If subscription status does not permit the operation.
 * @returns {boolean} True if permitted.
 */
export function assertOperationalSubscriptionAccess(subscription, userRole = '', operationName = 'This operational action') {
  const role = (userRole || '').toLowerCase().replace('-', '_')

  // Super Admin always retains unrestricted access
  if (role === 'super_admin') {
    return true
  }

  if (!subscription) {
    const err = new Error(`${operationName} unavailable: Organization subscription is awaiting administrative activation. System is in read-only mode.`)
    err.code = 'permission-denied'
    err.status = SUBSCRIPTION_STATUS.PENDING
    throw err
  }

  const access = validateSubscriptionAccess(subscription, role)

  if (access.status === SUBSCRIPTION_STATUS.SUSPENDED) {
    const err = new Error(`${operationName} blocked: Organization subscription has been suspended by platform administration.${subscription.suspensionReason ? ' Reason: ' + subscription.suspensionReason : ''}`)
    err.code = 'permission-denied'
    err.status = SUBSCRIPTION_STATUS.SUSPENDED
    throw err
  }

  if (access.status === SUBSCRIPTION_STATUS.CANCELLED) {
    const err = new Error(`${operationName} blocked: Organization subscription has been cancelled.`)
    err.code = 'permission-denied'
    err.status = SUBSCRIPTION_STATUS.CANCELLED
    throw err
  }

  if (access.status === SUBSCRIPTION_STATUS.PENDING) {
    const err = new Error(`${operationName} unavailable: Organization subscription is pending administrative activation. System is in read-only mode.`)
    err.code = 'permission-denied'
    err.status = SUBSCRIPTION_STATUS.PENDING
    throw err
  }

  if (access.isReadOnly) {
    const err = new Error(`${operationName} unavailable in read-only mode: Organization subscription has expired. Historical records are preserved in read-only mode. Contact administration for renewal.`)
    err.code = 'permission-denied'
    err.status = SUBSCRIPTION_STATUS.EXPIRED
    throw err
  }

  if (!access.isAllowed) {
    const err = new Error(`${operationName} unavailable: ${access.reason || 'Organization subscription does not permit this action.'}`)
    err.code = 'permission-denied'
    throw err
  }

  return true
}

/**
 * Creates or associates an organization subscription record under `/subscriptions/{organizationId}`.
 *
 * @param {Object} data
 * @param {string} data.organizationId - Department or Company identifier (e.g. 'DEPT-PUNE-METRO')
 * @param {string} data.organizationName - Legal or department name.
 * @param {string} data.category - 'electricity_department' | 'private_organization'
 * @param {string} [data.planId] - Selected plan ID.
 * @param {string} [data.billingCycle] - 'monthly' | 'yearly'
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} Created subscription record.
 */
export async function createOrganizationSubscription(data, currentUser = null) {
  requireAuthenticatedUid(currentUser)

  if (!data.organizationId || typeof data.organizationId !== 'string' || !data.organizationId.trim()) {
    throw new Error('Organization ID is required to create a subscription.')
  }
  if (!data.organizationName || typeof data.organizationName !== 'string' || !data.organizationName.trim()) {
    throw new Error('Organization name is required.')
  }

  const category = data.category
  if (
    category !== CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT &&
    category !== CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION
  ) {
    throw new Error(
      `Invalid customer category '${category}'. Permissible categories: '${CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT}', '${CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION}'. Individual subscriptions are not supported.`,
    )
  }

  const organizationId = data.organizationId.trim()
  const availablePlans = getAvailablePlans(category)
  const selectedPlan = availablePlans.find((p) => p.id === data.planId) || availablePlans[0]
  const billingCycle = data.billingCycle || selectedPlan.billingCycle || BILLING_CYCLES.MONTHLY

  assertDatabase()

  const now = Date.now()
  const durationDays = selectedPlan.durationDays || (billingCycle === BILLING_CYCLES.YEARLY ? 365 : 30)
  const expiryDate = now + durationDays * 24 * 60 * 60 * 1000

  const subscriptionRecord = {
    id: `SUB-${organizationId}`,
    subscriptionId: `SUB-${organizationId}`,
    organizationId,
    organizationName: data.organizationName.trim(),
    category,
    planId: selectedPlan.id,
    planName: selectedPlan.name,
    billingCycle,
    status: SUBSCRIPTION_STATUS.PENDING,
    // Payment status is cleanly decoupled from subscription status for future Razorpay integration
    paymentStatus: 'pending_activation',
    paymentProvider: null,
    paymentTransactionId: null,
    startDate: now,
    expiryDate,
    durationDays,
    features: selectedPlan.features,
    limits: selectedPlan.limits,
    adminUid: data.adminUid || currentUser?.uid || null,
    notes: data.notes || 'Created during organization onboarding; pending administrative activation.',
    createdAt: now,
    updatedAt: now,
    activatedAt: null,
    activatedBy: null,
  }

  try {
    const subRef = child(ref(database), `subscriptions/${organizationId}`)
    await set(subRef, subscriptionRecord)

    createAuditLog({
      action: 'SUBSCRIPTION_CREATED',
      targetId: organizationId,
      targetType: 'subscriptions',
      details: `Created subscription record for '${subscriptionRecord.organizationName}' [${selectedPlan.name}, ${category}]`,
      actorUid: currentUser?.uid || 'system',
      actorName: currentUser?.displayName || 'System',
      actorRole: currentUser?.role || 'user',
      status: 'Completed',
    }).catch((e) => console.warn('[subscriptionService] Audit log write skipped:', e?.message))

    return subscriptionRecord
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}

/**
 * Activates an organization's subscription through authorized administrative action.
 *
 * @param {string} organizationId
 * @param {Object} [options]
 * @param {string} [options.planId] - Optional plan switch on activation.
 * @param {string} [options.billingCycle] - 'monthly' | 'yearly'
 * @param {number} [options.durationDays] - Custom duration in days.
 * @param {Object} [adminUser] - Super Admin user context.
 * @returns {Promise<Object>} Updated subscription.
 */
export async function activateSubscription(organizationId, options = {}, adminUser = null) {
  assertSuperAdmin(adminUser)
  if (!organizationId) throw new Error('Organization ID is required.')
  assertDatabase()

  const now = Date.now()
  const subRef = child(ref(database), `subscriptions/${organizationId}`)
  const snapshot = await get(subRef)
  
  let existing = snapshot.exists() ? snapshot.val() : null
  let orgName = existing?.organizationName
  let category = existing?.category

  if (!existing) {
    const deptSnap = await get(child(ref(database), `departments/${organizationId}`))
    if (!deptSnap.exists()) {
      throw new Error(`Cannot activate subscription: Organization '${organizationId}' does not exist.`)
    }
    const dept = deptSnap.val()
    orgName = dept.name || dept.departmentName || organizationId
    category = dept.category === 'private_organization' || dept.category === 'PRIVATE_UTILITY'
      ? CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION
      : CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT
    existing = {
      id: `SUB-${organizationId}`,
      subscriptionId: `SUB-${organizationId}`,
      organizationId,
      organizationName: orgName,
      category,
      createdAt: now,
    }
  }

  const planId = options.planId || existing.planId || (category === CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION ? 'private_growth' : 'dept_standard')
  const availablePlans = getAvailablePlans(category)
  const plan = availablePlans.find((p) => p.id === planId) || DEFAULT_PLANS.find((p) => p.id === planId) || DEFAULT_PLANS[0]
  const billingCycle = options.billingCycle || plan.billingCycle || existing.billingCycle || BILLING_CYCLES.MONTHLY
  const durationDays = options.durationDays || plan.durationDays || (billingCycle === BILLING_CYCLES.YEARLY ? 365 : 30)
  const expiryDate = now + durationDays * 24 * 60 * 60 * 1000

  const activationReason = (options.reason || options.activationReason || '').trim() || 'Manual administrative activation by Super Admin'

  const updates = {
    id: `SUB-${organizationId}`,
    subscriptionId: `SUB-${organizationId}`,
    organizationId,
    organizationName: orgName,
    category: category || CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT,
    status: SUBSCRIPTION_STATUS.ACTIVE,
    planId: plan.id,
    planName: plan.name,
    billingCycle,
    durationDays,
    features: plan.features,
    limits: plan.limits,
    startDate: now,
    expiryDate,
    // Explicit manual administrative activation without Razorpay payment
    activationMethod: 'MANUAL_ADMINISTRATIVE',
    activationReason,
    isManualActivation: true,
    paymentStatus: 'administrative_activation',
    paymentProvider: null,
    paymentTransactionId: null,
    paymentVerified: false,
    paymentNote: 'Manual administrative activation approved by Super Admin. Razorpay online payment gateway is not integrated; no payment was verified or collected.',
    activatedAt: now,
    activatedBy: adminUser.uid,
    activatedByEmail: adminUser.email || null,
    updatedAt: now,
    suspensionReason: null,
    ...(existing.createdAt ? { createdAt: existing.createdAt } : { createdAt: now }),
  }

  try {
    await update(subRef, updates)

    createAuditLog({
      action: 'SUBSCRIPTION_ACTIVATED',
      targetId: organizationId,
      targetType: 'subscriptions',
      details: `Super Admin manually activated subscription for '${existing.organizationName || organizationId}' [${plan.name}] until ${new Date(expiryDate).toLocaleDateString()} (Manual administrative activation, Razorpay gateway not integrated). Reason: ${activationReason}`,
      actorUid: adminUser.uid,
      actorName: adminUser.displayName || 'Super Admin',
      actorRole: 'super_admin',
      status: 'Completed',
    }).catch((e) => console.warn('[subscriptionService] Audit log write skipped:', e?.message))

    // Notify organization admin if identified
    const targetAdminUid = existing.adminUid || existing.createdBy
    if (targetAdminUid) {
      createNotification(
        {
          recipientUid: targetAdminUid,
          title: 'Organization Subscription Activated',
          message: `Your INFraVolt organization plan '${plan.name}' is now Active through ${new Date(expiryDate).toLocaleDateString()}. Unrestricted access enabled.`,
          type: 'system',
          relatedEntityType: 'subscription',
          relatedEntityId: organizationId,
          actionUrl: '/department',
          priority: 'Normal',
        },
        adminUser,
      ).catch((e) => console.warn('[subscriptionService] Notification dispatch skipped:', e?.message))
    }

    return { ...existing, ...updates }
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}



/**
 * Suspends an organization's subscription.
 *
 * @param {string} organizationId
 * @param {string} [reason] - Administrative reason for suspension.
 * @param {Object} [adminUser] - Super Admin context.
 * @returns {Promise<Object>}
 */
export async function suspendSubscription(organizationId, reason = '', adminUser = null) {
  assertSuperAdmin(adminUser)
  assertDatabase()

  if (!organizationId) throw new Error('Organization ID is required.')

  const subRef = child(ref(database), `subscriptions/${organizationId}`)
  const snapshot = await get(subRef)
  if (!snapshot.exists()) {
    throw new Error(`Subscription for organization '${organizationId}' was not found.`)
  }

  const existing = snapshot.val()
  const now = Date.now()
  const updates = {
    status: SUBSCRIPTION_STATUS.SUSPENDED,
    suspensionReason: reason.trim() || 'Suspended by platform administrator.',
    suspendedAt: now,
    suspendedBy: adminUser.uid,
    updatedAt: now,
  }

  try {
    await update(subRef, updates)

    createAuditLog({
      action: 'SUBSCRIPTION_SUSPENDED',
      targetId: organizationId,
      targetType: 'subscriptions',
      details: `Suspended subscription for '${existing.organizationName || organizationId}'. Reason: ${updates.suspensionReason}`,
      actorUid: adminUser.uid,
      actorName: adminUser.displayName || 'Super Admin',
      actorRole: 'super_admin',
      status: 'Completed',
    }).catch((e) => console.warn('[subscriptionService] Audit log write skipped:', e?.message))

    const targetAdminUid = existing.adminUid || existing.createdBy
    if (targetAdminUid) {
      createNotification(
        {
          recipientUid: targetAdminUid,
          title: 'Subscription Suspended',
          message: `Your organization subscription has been suspended. Reason: ${updates.suspensionReason}. Contact platform administrator.`,
          type: 'alert',
          relatedEntityType: 'subscription',
          relatedEntityId: organizationId,
          actionUrl: '/department',
          priority: 'Critical',
        },
        adminUser,
      ).catch((e) => console.warn('[subscriptionService] Notification dispatch skipped:', e?.message))
    }

    return { ...existing, ...updates }
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}



/**
 * Renews an organization's subscription by extending its expiry date.
 *
 * @param {string} organizationId
 * @param {number} [durationDays=30] - Additional duration in days.
 * @param {Object} [adminUser] - Super Admin context.
 * @returns {Promise<Object>}
 */
/**
 * Reinstates a suspended organization's subscription through authorized administrative action.
 * This is a separate, explicit administrative action from organization reinstatement.
 *
 * @param {string} organizationId
 * @param {Object} [adminUser] - Super Admin context.
 * @returns {Promise<Object>} Updated subscription record.
 */
export async function reinstateSubscription(organizationId, adminUser = null) {
  assertSuperAdmin(adminUser)
  if (!organizationId) throw new Error('Organization ID is required.')
  assertDatabase()

  const subRef = child(ref(database), `subscriptions/${organizationId}`)
  const snapshot = await get(subRef)
  if (!snapshot.exists()) {
    throw new Error(`Subscription for organization '${organizationId}' was not found.`)
  }

  const existing = snapshot.val()
  const now = Date.now()

  let expiryDate = Number(existing.expiryDate) || 0
  if (expiryDate <= now) {
    const durationDays = Number(existing.durationDays) || 30
    expiryDate = now + durationDays * 24 * 60 * 60 * 1000
  }

  const updates = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    expiryDate,
    suspensionReason: null,
    suspendedAt: null,
    suspendedBy: null,
    reinstatedAt: now,
    reinstatedBy: adminUser.uid,
    updatedAt: now,
  }

  try {
    await update(subRef, updates)

    createAuditLog({
      action: 'SUBSCRIPTION_REINSTATED',
      targetId: organizationId,
      targetType: 'subscriptions',
      details: `Super Admin reinstated subscription for '${existing.organizationName || organizationId}'`,
      actorUid: adminUser.uid,
      actorName: adminUser.displayName || 'Super Admin',
      actorRole: 'super_admin',
      status: 'Completed',
    }).catch((e) => console.warn('[subscriptionService] Audit log write skipped:', e?.message))

    const targetAdminUid = existing.adminUid || existing.createdBy
    if (targetAdminUid) {
      createNotification(
        {
          recipientUid: targetAdminUid,
          title: 'Organization Subscription Reinstated',
          message: `Your organization subscription has been reinstated. Operational access has been restored.`,
          type: 'system',
          relatedEntityType: 'subscription',
          relatedEntityId: organizationId,
          actionUrl: '/department',
          priority: 'Normal',
        },
        adminUser,
      ).catch((e) => console.warn('[subscriptionService] Notification dispatch skipped:', e?.message))
    }

    return { ...existing, ...updates }
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}

export async function renewSubscription(organizationId, durationDays = 30, adminUser = null) {
  assertSuperAdmin(adminUser)
  assertDatabase()

  if (!organizationId) throw new Error('Organization ID is required.')

  const subRef = child(ref(database), `subscriptions/${organizationId}`)
  const snapshot = await get(subRef)
  if (!snapshot.exists()) {
    throw new Error(`Subscription for organization '${organizationId}' was not found.`)
  }

  const existing = snapshot.val()
  const now = Date.now()
  const currentExpiry = Number(existing.expiryDate) || 0
  const baseTimestamp = currentExpiry > now ? currentExpiry : now
  const newExpiryDate = baseTimestamp + durationDays * 24 * 60 * 60 * 1000

  const updates = {
    status: SUBSCRIPTION_STATUS.ACTIVE,
    expiryDate: newExpiryDate,
    renewedAt: now,
    renewedBy: adminUser.uid,
    updatedAt: now,
    suspensionReason: null,
  }

  try {
    await update(subRef, updates)

    createAuditLog({
      action: 'SUBSCRIPTION_RENEWED',
      targetId: organizationId,
      targetType: 'subscriptions',
      details: `Renewed subscription for '${existing.organizationName || organizationId}' (+${durationDays} days) until ${new Date(newExpiryDate).toLocaleDateString()}`,
      actorUid: adminUser.uid,
      actorName: adminUser.displayName || 'Super Admin',
      actorRole: 'super_admin',
      status: 'Completed',
    }).catch((e) => console.warn('[subscriptionService] Audit log write skipped:', e?.message))

    const targetAdminUid = existing.adminUid || existing.createdBy
    if (targetAdminUid) {
      createNotification(
        {
          recipientUid: targetAdminUid,
          title: 'Subscription Renewed',
          message: `Your organization subscription has been renewed through ${new Date(newExpiryDate).toLocaleDateString()}.`,
          type: 'system',
          relatedEntityType: 'subscription',
          relatedEntityId: organizationId,
          actionUrl: '/department',
          priority: 'Normal',
        },
        adminUser,
      ).catch((e) => console.warn('[subscriptionService] Notification dispatch skipped:', e?.message))
    }

    return { ...existing, ...updates }
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}



/**
 * Cancels a subscription record.
 *
 * @param {string} organizationId
 * @param {string} [reason]
 * @param {Object} [adminUser]
 * @returns {Promise<Object>}
 */
export async function cancelSubscription(organizationId, reason = '', adminUser = null) {
  assertSuperAdmin(adminUser)
  assertDatabase()

  if (!organizationId) throw new Error('Organization ID is required.')

  const subRef = child(ref(database), `subscriptions/${organizationId}`)
  const snapshot = await get(subRef)
  if (!snapshot.exists()) {
    throw new Error(`Subscription for organization '${organizationId}' was not found.`)
  }

  const existing = snapshot.val()
  const now = Date.now()
  const updates = {
    status: SUBSCRIPTION_STATUS.CANCELLED,
    cancellationReason: reason.trim() || 'Cancelled by administration.',
    cancelledAt: now,
    cancelledBy: adminUser.uid,
    updatedAt: now,
  }

  try {
    await update(subRef, updates)

    createAuditLog({
      action: 'SUBSCRIPTION_CANCELLED',
      targetId: organizationId,
      targetType: 'subscriptions',
      details: `Cancelled subscription for '${existing.organizationName || organizationId}'`,
      actorUid: adminUser.uid,
      actorName: adminUser.displayName || 'Super Admin',
      actorRole: 'super_admin',
      status: 'Completed',
    }).catch((e) => console.warn('[subscriptionService] Audit log write skipped:', e?.message))

    return { ...existing, ...updates }
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}



/**
 * Fetches an organization's subscription record once.
 * Enforces organization isolation: caller can only fetch their own organization's subscription (unless Super Admin).
 *
 * @param {string} organizationId
 * @param {Object|null} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object|null>}
 */
export async function getOrganizationSubscription(organizationId, currentUser = null) {
  if (!organizationId) return null
  assertOrganizationAccess(organizationId, currentUser)
  assertDatabase()

  try {
    const subRef = child(ref(database), `subscriptions/${organizationId}`)
    const snapshot = await get(subRef)
    if (!snapshot.exists()) return null
    const val = snapshot.val()
    return { ...val, effectiveStatus: computeEffectiveStatus(val) }
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}

/**
 * Fetches all subscriptions once (Super Admin audit).
 *
 * @param {Object} [currentUser]
 * @returns {Promise<Array<Object>>}
 */
export async function getAllSubscriptions(currentUser = null) {
  if (currentUser) assertSuperAdmin(currentUser)
  assertDatabase()

  try {
    const subsRef = child(ref(database), 'subscriptions')
    const snapshot = await get(subsRef)
    const list = snapshotToArray(snapshot)
    return list.map((sub) => ({ ...sub, effectiveStatus: computeEffectiveStatus(sub) }))
  } catch (err) {
    throw classifyDatabaseError(err)
  }
}

/**
 * Subscribes to an organization's subscription record in real time.
 * Enforces organization isolation: caller can only subscribe to their own organization's subscription (unless Super Admin).
 *
 * @param {string} organizationId
 * @param {(subscription: Object|null) => void} onData
 * @param {(err: Error) => void} [onError]
 * @param {Object|null} [currentUser]
 * @returns {() => void} Teardown unsubscribe function
 */
export function subscribeOrganizationSubscription(organizationId, onData, onError, currentUser = null) {
  if (!database || !organizationId) {
    return () => {}
  }

  try {
    assertOrganizationAccess(organizationId, currentUser)
  } catch (err) {
    if (onError) onError(err)
    else console.warn('[subscriptionService] subscribeOrganizationSubscription access denied:', err?.message)
    return () => {}
  }

  const subRef = child(ref(database), `subscriptions/${organizationId}`)
  const unsubscribe = onValue(
    subRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null)
      } else {
        const val = snapshot.val()
        onData({ ...val, effectiveStatus: computeEffectiveStatus(val) })
      }
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[subscriptionService] subscribe error:', classified)
    },
  )

  return () => {
    try {
      off(subRef)
    } catch {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }
}

/**
 * Subscribes to all subscriptions in real time (Super Admin overview).
 *
 * @param {(subscriptions: Array<Object>) => void} onData
 * @param {(err: Error) => void} [onError]
 * @returns {() => void} Teardown unsubscribe function
 */
export function subscribeAllSubscriptions(onData, onError) {
  if (!database) {
    return () => {}
  }

  const subsRef = child(ref(database), 'subscriptions')
  const q = query(subsRef, orderByChild('createdAt'))

  const unsubscribe = onValue(
    q,
    (snapshot) => {
      const list = snapshotToArray(snapshot)
      const mapped = list.map((sub) => ({
        ...sub,
        effectiveStatus: computeEffectiveStatus(sub),
      }))
      // Sort newest first
      mapped.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      onData(mapped)
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[subscriptionService] subscribeAllSubscriptions error:', classified)
    },
  )

  return () => {
    try {
      off(q)
    } catch {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }
}
