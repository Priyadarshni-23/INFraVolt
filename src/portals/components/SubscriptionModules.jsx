import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Check,
  Clock,
  CreditCard,
  Info,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import {
  CUSTOMER_CATEGORIES,
  DEFAULT_PLANS,
  SUBSCRIPTION_STATUS,
  activateSubscription,
  cancelSubscription,
  computeEffectiveStatus,
  getAvailablePlans,
  renewSubscription,
  suspendSubscription,
} from '../../services/firebase/subscriptionService.js'

/**
 * Super Admin Subscription Management View
 * Allows Platform Administrators to audit, activate, suspend, and renew organization subscriptions.
 */
export function SubscriptionsSuperAdminView({
  subscriptions = [],
  departments = [],
  currentUser,
  notify,
}) {
  const [searchTerm, setSearchTerm] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [activeModal, setActiveModal] = useState(null) // { type: 'activate' | 'suspend' | 'renew', orgId, orgName }
  const [modalForm, setModalForm] = useState({
    planId: 'dept_standard',
    billingCycle: 'monthly',
    durationDays: 30,
    reason: '',
  })
  const [confirmedManual, setConfirmedManual] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [currentTime] = useState(() => Date.now())

  // Validation state for manual administrative activation
  const isActivationFormValid = useMemo(() => {
    if (!activeModal || activeModal.type !== 'activate') return true
    const hasReason = Boolean(modalForm.reason && modalForm.reason.trim().length > 0)
    const hasConfirmed = Boolean(confirmedManual)
    const hasPlan = Boolean(modalForm.planId && String(modalForm.planId).trim().length > 0)
    const durationNum = Number(modalForm.durationDays)
    const hasDuration = Number.isFinite(durationNum) && durationNum >= 1 && durationNum <= 730
    return hasReason && hasConfirmed && hasPlan && hasDuration
  }, [activeModal, modalForm, confirmedManual])

  const isSubmitDisabled = isSubmitting || (
    activeModal?.type === 'activate'
      ? !isActivationFormValid
      : activeModal?.type === 'renew'
        ? !(Number(modalForm.durationDays) > 0)
        : (activeModal?.type === 'suspend' || activeModal?.type === 'cancel')
          ? !modalForm.reason?.trim()
          : false
  )

  // Merge subscriptions with registered departments so all organizations are visible
  const mergedSubscriptions = useMemo(() => {
    const subMap = new Map()
    for (const sub of subscriptions) {
      const orgId = sub.organizationId || sub.id
      if (orgId) {
        subMap.set(orgId, {
          ...sub,
          effectiveStatus: computeEffectiveStatus(sub),
        })
      }
    }

    // Include registered departments that might not have an explicit subscription record yet
    for (const dept of departments) {
      const deptId = dept.departmentId || dept.id
      if (deptId && !subMap.has(deptId)) {
        subMap.set(deptId, {
          id: `SUB-${deptId}`,
          organizationId: deptId,
          organizationName: dept.name || deptId,
          category: CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT,
          planId: 'dept_standard',
          planName: 'Department Standard',
          billingCycle: 'monthly',
          status: SUBSCRIPTION_STATUS.PENDING,
          effectiveStatus: SUBSCRIPTION_STATUS.PENDING,
          paymentStatus: 'pending_activation',
          startDate: dept.createdAt || currentTime,
          expiryDate: null,
          features: DEFAULT_PLANS[0].features,
          isSynthetic: true,
        })
      }
    }

    return Array.from(subMap.values())
  }, [subscriptions, departments, currentTime])

  // Filtered subscriptions
  const filteredSubscriptions = useMemo(() => {
    return mergedSubscriptions.filter((sub) => {
      const effective = sub.effectiveStatus || sub.status || SUBSCRIPTION_STATUS.PENDING
      if (categoryFilter !== 'all' && sub.category !== categoryFilter) return false
      if (statusFilter !== 'all' && effective !== statusFilter) return false

      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase()
        const nameMatch = (sub.organizationName || '').toLowerCase().includes(query)
        const idMatch = (sub.organizationId || '').toLowerCase().includes(query)
        const planMatch = (sub.planName || '').toLowerCase().includes(query)
        return nameMatch || idMatch || planMatch
      }
      return true
    })
  }, [mergedSubscriptions, categoryFilter, statusFilter, searchTerm])

  // Metrics tally
  const metrics = useMemo(() => {
    let total = mergedSubscriptions.length
    let active = 0
    let pending = 0
    let expired = 0
    let suspended = 0

    for (const sub of mergedSubscriptions) {
      const status = sub.effectiveStatus || sub.status
      if (status === SUBSCRIPTION_STATUS.ACTIVE) active++
      else if (status === SUBSCRIPTION_STATUS.PENDING) pending++
      else if (status === SUBSCRIPTION_STATUS.EXPIRED) expired++
      else if (status === SUBSCRIPTION_STATUS.SUSPENDED) suspended++
    }

    return { total, active, pending, expired, suspended }
  }, [mergedSubscriptions])

  // Handle Administrative Actions
  const handleActionSubmit = async (e) => {
    e.preventDefault()
    if (!activeModal || isSubmitting) return

    setIsSubmitting(true)
    const { type, orgId, orgName } = activeModal

    try {
      if (type === 'activate') {
        const reason = (modalForm.reason || '').trim()
        if (!reason) {
          notify?.('A mandatory administrative reason is required to activate a plan.')
          setIsSubmitting(false)
          return
        }
        await activateSubscription(
          orgId,
          {
            planId: modalForm.planId,
            billingCycle: modalForm.billingCycle,
            durationDays: Number(modalForm.durationDays) || 30,
            reason,
          },
          currentUser,
        )
        notify?.(`Manual administrative activation confirmed for '${orgName}'. Plan is now Active (Razorpay payment decoupled).`)
      } else if (type === 'suspend') {
        await suspendSubscription(orgId, modalForm.reason, currentUser)
        notify?.(`Subscription for '${orgName}' suspended.`)
      } else if (type === 'renew') {
        const days = Number(modalForm.durationDays) || 30
        await renewSubscription(orgId, days, currentUser)
        notify?.(`Subscription renewed for '${orgName}' (+${days} days).`)
      } else if (type === 'cancel') {
        await cancelSubscription(orgId, modalForm.reason, currentUser)
        notify?.(`Subscription for '${orgName}' cancelled.`)
      }

      setActiveModal(null)
    } catch (err) {
      notify?.(err?.message || 'Administrative subscription operation failed.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
        <div className="panel" style={{ padding: '20px' }}>
          <small style={{ color: 'var(--text-muted)', fontSize: '12px', fontWeight: 600, textTransform: 'uppercase' }}>
            Total Organizations
          </small>
          <div style={{ fontSize: '28px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
            {metrics.total}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>Registered departments & private orgs</small>
        </div>

        <div className="panel" style={{ padding: '20px', borderLeft: '4px solid #16a34a' }}>
          <small style={{ color: '#16a34a', fontSize: '12px', fontWeight: 600, textTransform: 'uppercase' }}>
            Active Subscriptions
          </small>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#16a34a', marginTop: '4px' }}>
            {metrics.active}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>Unrestricted plan access</small>
        </div>

        <div className="panel" style={{ padding: '20px', borderLeft: '4px solid #d97706' }}>
          <small style={{ color: '#d97706', fontSize: '12px', fontWeight: 600, textTransform: 'uppercase' }}>
            Pending Activation
          </small>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#d97706', marginTop: '4px' }}>
            {metrics.pending}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>Awaiting Super Admin review</small>
        </div>

        <div className="panel" style={{ padding: '20px', borderLeft: '4px solid #dc2626' }}>
          <small style={{ color: '#dc2626', fontSize: '12px', fontWeight: 600, textTransform: 'uppercase' }}>
            Expired Subscriptions
          </small>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#dc2626', marginTop: '4px' }}>
            {metrics.expired}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>Read-only operational mode</small>
        </div>

        <div className="panel" style={{ padding: '20px', borderLeft: '4px solid #9333ea' }}>
          <small style={{ color: '#9333ea', fontSize: '12px', fontWeight: 600, textTransform: 'uppercase' }}>
            Suspended
          </small>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#9333ea', marginTop: '4px' }}>
            {metrics.suspended}
          </div>
          <small style={{ color: 'var(--text-muted)' }}>Administrative holds</small>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="panel" style={{ padding: '16px 20px', display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ position: 'relative', minWidth: '280px', flex: '1 1 300px' }}>
          <Search size={16} style={{ position: 'absolute', left: '12px', top: '12px', color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder="Search by organization name, ID or plan…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 12px 8px 36px',
              borderRadius: '10px',
              border: '1px solid var(--border-line)',
              background: 'var(--surface)',
              color: 'var(--text-main)',
              fontSize: '13.5px',
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{
              padding: '8px 14px',
              borderRadius: '10px',
              border: '1px solid var(--border-line)',
              background: 'var(--surface)',
              color: 'var(--text-main)',
              fontSize: '13px',
            }}
          >
            <option value="all">All Customer Categories</option>
            <option value={CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT}>Electricity Departments</option>
            <option value={CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION}>Private Electricity Companies</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              padding: '8px 14px',
              borderRadius: '10px',
              border: '1px solid var(--border-line)',
              background: 'var(--surface)',
              color: 'var(--text-main)',
              fontSize: '13px',
            }}
          >
            <option value="all">All Statuses</option>
            <option value={SUBSCRIPTION_STATUS.ACTIVE}>Active</option>
            <option value={SUBSCRIPTION_STATUS.PENDING}>Pending</option>
            <option value={SUBSCRIPTION_STATUS.EXPIRED}>Expired</option>
            <option value={SUBSCRIPTION_STATUS.SUSPENDED}>Suspended</option>
            <option value={SUBSCRIPTION_STATUS.CANCELLED}>Cancelled</option>
          </select>
        </div>
      </div>

      {/* Subscriptions Table */}
      <section className="panel" style={{ padding: '0', overflow: 'hidden' }}>
        <div style={{ padding: '18px 24px', borderBottom: '1px solid var(--border-line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-heading)' }}>
              Organization Subscriptions Registry
            </h3>
            <small style={{ color: 'var(--text-muted)' }}>
              Showing {filteredSubscriptions.length} organization subscription{filteredSubscriptions.length === 1 ? '' : 's'}
            </small>
          </div>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Info size={14} /> Razorpay payment boundary decoupled; Super Admin controlled activation active
          </span>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ background: 'var(--surface-alt, rgba(0, 0, 0, 0.02))', borderBottom: '1px solid var(--border-line)' }}>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Organization</th>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Category</th>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Selected Plan</th>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Status</th>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Validity Period</th>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)' }}>Days Left</th>
                <th style={{ padding: '12px 18px', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', textAlign: 'right' }}>Administrative Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredSubscriptions.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No organization subscriptions found matching criteria.
                  </td>
                </tr>
              ) : (
                filteredSubscriptions.map((sub) => {
                  const effective = sub.effectiveStatus || sub.status || SUBSCRIPTION_STATUS.PENDING
                  const isDept = sub.category === CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT
                  const now = currentTime
                  const expiry = Number(sub.expiryDate) || 0
                  const daysRemaining = expiry > now ? Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)) : 0

                  return (
                    <tr key={sub.organizationId} style={{ borderBottom: '1px solid var(--border-line)' }}>
                      <td style={{ padding: '14px 18px' }}>
                        <div style={{ fontWeight: 650, color: 'var(--text-main)', fontSize: '13.5px' }}>
                          {sub.organizationName}
                        </div>
                        <small style={{ color: 'var(--text-muted)', fontSize: '11px', fontFamily: 'monospace' }}>
                          {sub.organizationId}
                        </small>
                      </td>

                      <td style={{ padding: '14px 18px' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '11.5px',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            background: isDept ? 'rgba(41, 72, 59, 0.08)' : 'rgba(59, 130, 246, 0.08)',
                            color: isDept ? 'var(--forest)' : '#2563eb',
                            fontWeight: 600,
                          }}
                        >
                          <Building2 size={13} />
                          {isDept ? 'Electricity Dept' : 'Private Utility'}
                        </span>
                      </td>

                      <td style={{ padding: '14px 18px' }}>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                          {sub.planName || 'Department Standard'}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '2px' }}>
                          <small style={{ color: 'var(--text-muted)', fontSize: '11px', textTransform: 'capitalize' }}>
                            {sub.billingCycle || 'monthly'} billing
                          </small>
                          {sub.activationMethod === 'MANUAL_ADMINISTRATIVE' || sub.paymentStatus === 'administrative_activation' ? (
                            <span style={{ fontSize: '10.5px', color: '#6d28d9', fontWeight: 600 }}>
                              Manual Activation · Razorpay Decoupled
                            </span>
                          ) : sub.paymentStatus === 'pending_activation' ? (
                            <span style={{ fontSize: '10.5px', color: '#b45309', fontWeight: 600 }}>
                              Payment Gateway: Not Integrated
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td style={{ padding: '14px 18px' }}>
                        <span className={`subscription-status-badge ${effective.toLowerCase()}`}>
                          {effective}
                        </span>
                        {sub.activationMethod === 'MANUAL_ADMINISTRATIVE' && (
                          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '4px' }}>
                            Admin Override
                          </div>
                        )}
                      </td>

                      <td style={{ padding: '14px 18px', fontSize: '12.5px', color: 'var(--text-main)' }}>
                        {sub.startDate ? (
                          <div>
                            <div>{new Date(sub.startDate).toLocaleDateString()}</div>
                            <small style={{ color: 'var(--text-muted)' }}>
                              to {sub.expiryDate ? new Date(sub.expiryDate).toLocaleDateString() : 'N/A'}
                            </small>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>Not activated</span>
                        )}
                      </td>

                      <td style={{ padding: '14px 18px', fontSize: '13px' }}>
                        {effective === SUBSCRIPTION_STATUS.ACTIVE ? (
                          <span style={{ fontWeight: 650, color: daysRemaining <= 7 ? '#d97706' : 'var(--forest)' }}>
                            {daysRemaining} day{daysRemaining === 1 ? '' : 's'}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>0</span>
                        )}
                      </td>

                      <td style={{ padding: '14px 18px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '6px', justifyContent: 'flex-end' }}>
                          {effective !== SUBSCRIPTION_STATUS.ACTIVE && (
                            <button
                              type="button"
                              className="primary-button"
                              style={{ padding: '5px 12px', fontSize: '12px', gap: '4px' }}
                              onClick={() => {
                                setConfirmedManual(false)
                                setModalForm({
                                  planId: sub.planId || (isDept ? 'dept_standard' : 'private_growth'),
                                  billingCycle: sub.billingCycle || 'monthly',
                                  durationDays: sub.billingCycle === 'yearly' ? 365 : 30,
                                  reason: '',
                                })
                                setActiveModal({
                                  type: 'activate',
                                  orgId: sub.organizationId,
                                  orgName: sub.organizationName,
                                  category: sub.category,
                                })
                              }}
                            >
                              <PlayCircle size={14} /> Activate Plan
                            </button>
                          )}

                          {effective === SUBSCRIPTION_STATUS.ACTIVE && (
                            <>
                              <button
                                type="button"
                                className="secondary-button"
                                style={{ padding: '5px 10px', fontSize: '12px', gap: '4px' }}
                                onClick={() => {
                                  setModalForm({ durationDays: 30, reason: '' })
                                  setActiveModal({
                                    type: 'renew',
                                    orgId: sub.organizationId,
                                    orgName: sub.organizationName,
                                  })
                                }}
                              >
                                <RefreshCw size={13} /> Renew
                              </button>
                              <button
                                type="button"
                                className="secondary-button"
                                style={{ padding: '5px 10px', fontSize: '12px', color: '#dc2626', gap: '4px' }}
                                onClick={() => {
                                  setModalForm({ reason: '' })
                                  setActiveModal({
                                    type: 'suspend',
                                    orgId: sub.organizationId,
                                    orgName: sub.organizationName,
                                  })
                                }}
                              >
                                <PauseCircle size={13} /> Suspend
                              </button>
                            </>
                          )}

                          {effective === SUBSCRIPTION_STATUS.SUSPENDED && (
                            <button
                              type="button"
                              className="secondary-button"
                              style={{ padding: '5px 10px', fontSize: '12px', color: 'var(--forest)', gap: '4px' }}
                              onClick={() => {
                                setConfirmedManual(false)
                                setModalForm({
                                  planId: sub.planId || (isDept ? 'dept_standard' : 'private_growth'),
                                  billingCycle: sub.billingCycle || 'monthly',
                                  durationDays: 30,
                                  reason: '',
                                })
                                setActiveModal({
                                  type: 'activate',
                                  orgId: sub.organizationId,
                                  orgName: sub.organizationName,
                                  category: sub.category,
                                })
                              }}
                            >
                              <PlayCircle size={13} /> Reactivate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Available Plans Catalog Reference */}
      <section className="panel" style={{ padding: '24px' }}>
        <h3 style={{ margin: '0 0 6px 0', fontSize: '17px', fontWeight: 700, color: 'var(--text-heading)' }}>
          Configurable Subscription Plans
        </h3>
        <p style={{ margin: '0 0 18px 0', color: 'var(--text-muted)', fontSize: '13px' }}>
          Pricing models and feature limits are configurable. In the future, these will connect to the Razorpay checkout gateway.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
          {DEFAULT_PLANS.map((plan) => (
            <div key={plan.id} className="plan-card">
              <div className="plan-card__header">
                <div>
                  <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--text-main)' }}>{plan.name}</h4>
                  <small style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                    {plan.category.replace('_', ' ')} · {plan.billingCycle}
                  </small>
                </div>
                <span
                  style={{
                    padding: '3px 8px',
                    borderRadius: '6px',
                    background: 'rgba(41, 72, 59, 0.08)',
                    color: 'var(--forest)',
                    fontSize: '11px',
                    fontWeight: 650,
                  }}
                >
                  {plan.durationDays} Days
                </span>
              </div>

              <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                {plan.description}
              </p>

              <ul className="plan-card__features">
                {plan.features.map((feat, idx) => (
                  <li key={idx} className="plan-card__feature-item">
                    <Check size={14} />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>

              <div style={{ marginTop: 'auto', paddingTop: '12px', borderTop: '1px solid var(--border-line)' }}>
                <small style={{ color: 'var(--text-muted)', fontStyle: 'italic', fontSize: '11.5px' }}>
                  {plan.priceNote}
                </small>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Administrative Action Modal */}
      {activeModal && (
        <div className="notification-modal-overlay" onClick={() => setActiveModal(null)}>
          <div
            className="notification-modal"
            style={{
              maxWidth: '520px',
              width: '100%',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="notification-modal__header" style={{ flexShrink: 0 }}>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700 }}>
                {activeModal.type === 'activate' && `Manual / Administrative Activation: ${activeModal.orgName}`}
                {activeModal.type === 'suspend' && `Suspend Subscription: ${activeModal.orgName}`}
                {activeModal.type === 'renew' && `Renew Subscription: ${activeModal.orgName}`}
                {activeModal.type === 'cancel' && `Cancel Subscription: ${activeModal.orgName}`}
              </h3>
              <button
                type="button"
                className="icon-button"
                onClick={() => setActiveModal(null)}
                aria-label="Close modal"
              >
                <XCircle size={18} />
              </button>
            </div>

            <form
              onSubmit={handleActionSubmit}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
                margin: 0,
              }}
            >
              <div
                className="notification-modal__body"
                style={{
                  padding: '20px 24px',
                  overflowY: 'auto',
                  flex: '1 1 auto',
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }}
              >
                {activeModal.type === 'activate' && (
                  <>
                    <div style={{ padding: '12px 14px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', fontSize: '12.5px', color: '#1e40af', lineHeight: 1.45 }}>
                      <strong>Manual / Administrative Activation Notice:</strong> Razorpay online payment gateway integration is pending and has not been processed. This action manually grants active operational status under authorized Super Admin authority. No payment transaction ID is fabricated or claimed as paid.
                    </div>

                    <label className="form-field">
                      <span>Select Plan</span>
                      <select
                        value={modalForm.planId}
                        onChange={(e) => setModalForm((c) => ({ ...c, planId: e.target.value }))}
                      >
                        {getAvailablePlans(activeModal.category).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.billingCycle})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="form-field">
                      <span>Billing Cycle</span>
                      <select
                        value={modalForm.billingCycle}
                        onChange={(e) => {
                          const cycle = e.target.value
                          setModalForm((c) => ({
                            ...c,
                            billingCycle: cycle,
                            durationDays: cycle === 'yearly' ? 365 : 30,
                          }))
                        }}
                      >
                        <option value="monthly">Monthly (30 Days)</option>
                        <option value="yearly">Yearly (365 Days)</option>
                      </select>
                    </label>

                    <label className="form-field">
                      <span>Duration (Days)</span>
                      <input
                        type="number"
                        min={1}
                        max={730}
                        value={modalForm.durationDays}
                        onChange={(e) => setModalForm((c) => ({ ...c, durationDays: e.target.value }))}
                        required
                      />
                    </label>

                    <label className="form-field">
                      <span>Reason for Administrative Activation *</span>
                      <textarea
                        rows={2}
                        placeholder="State operational grounds for manual administrative activation (e.g., Department MOU, Government trial)..."
                        value={modalForm.reason}
                        onChange={(e) => setModalForm((c) => ({ ...c, reason: e.target.value }))}
                        required
                      />
                    </label>

                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: 'var(--text-main)', cursor: 'pointer', marginTop: '4px' }}>
                      <input
                        type="checkbox"
                        checked={confirmedManual}
                        onChange={(e) => setConfirmedManual(e.target.checked)}
                        style={{ marginTop: '2px' }}
                        required
                      />
                      <span>I confirm this is a manual administrative activation without Razorpay payment, performed under Super Admin authority.</span>
                    </label>
                  </>
                )}

                {activeModal.type === 'renew' && (
                  <label className="form-field">
                    <span>Extension Duration (Days)</span>
                    <select
                      value={modalForm.durationDays}
                      onChange={(e) => setModalForm((c) => ({ ...c, durationDays: Number(e.target.value) }))}
                    >
                      <option value={30}>+30 Days (1 Month)</option>
                      <option value={90}>+90 Days (Quarter)</option>
                      <option value={180}>+180 Days (Half Year)</option>
                      <option value={365}>+365 Days (1 Year)</option>
                    </select>
                  </label>
                )}

                {(activeModal.type === 'suspend' || activeModal.type === 'cancel') && (
                  <label className="form-field">
                    <span>Reason for {activeModal.type === 'suspend' ? 'Suspension' : 'Cancellation'}</span>
                    <textarea
                      rows={3}
                      placeholder="Enter administrative justification…"
                      value={modalForm.reason}
                      onChange={(e) => setModalForm((c) => ({ ...c, reason: e.target.value }))}
                      required
                    />
                  </label>
                )}
              </div>

              <div
                className="notification-modal__footer"
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '16px 24px',
                  borderTop: '1px solid var(--border-line)',
                  background: 'var(--surface)',
                  flexShrink: 0,
                }}
              >
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setActiveModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary-button"
                  disabled={isSubmitDisabled}
                >
                  {isSubmitting
                    ? 'Processing…'
                    : activeModal.type === 'activate'
                      ? 'Confirm Manual Activation'
                      : 'Confirm Action'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Electricity Department / Organization Admin Subscription View
 * Allows department administrators to view current plan, status, duration, features, and renewal status.
 */
export function OrganizationSubscriptionView({
  subscription,
  organizationName = 'Electricity Department',
  category = CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT,
}) {
  const [currentTime] = useState(() => Date.now())
  const effectiveStatus = computeEffectiveStatus(subscription)
  const isDept = category === CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT
  const plan = DEFAULT_PLANS.find((p) => p.id === subscription?.planId) || DEFAULT_PLANS[0]

  const now = currentTime
  const expiry = Number(subscription?.expiryDate) || 0
  const daysRemaining = expiry > now ? Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)) : 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Status Alert Banner */}
      {effectiveStatus === SUBSCRIPTION_STATUS.ACTIVE && daysRemaining <= 7 && (
        <div className="subscription-banner reminder">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={20} />
            <span>
              <strong>Renewal Notice:</strong> Your organization plan expires in {daysRemaining} day{daysRemaining === 1 ? '' : 's'}. Contact platform administration for renewal.
            </span>
          </div>
        </div>
      )}

      {effectiveStatus === SUBSCRIPTION_STATUS.EXPIRED && (
        <div className="subscription-banner expired">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <XCircle size={20} />
            <span>
              <strong>Subscription Expired:</strong> Your organization subscription has expired. All operational infrastructure, projects, and survey data are preserved in read-only mode.
            </span>
          </div>
        </div>
      )}

      {effectiveStatus === SUBSCRIPTION_STATUS.SUSPENDED && (
        <div className="subscription-banner suspended">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldAlert size={20} />
            <span>
              <strong>Subscription Suspended:</strong> This account has been placed on administrative hold. Contact platform support.
            </span>
          </div>
        </div>
      )}

      {effectiveStatus === SUBSCRIPTION_STATUS.PENDING && (
        <div className="subscription-banner pending">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Clock size={20} />
            <span>
              <strong>Pending Administrative Activation:</strong> Your organization account is awaiting administrative plan activation. Standard features are available in review mode.
            </span>
          </div>
        </div>
      )}

      {/* Main Grid: Plan Details & Limits */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '24px' }}>
        {/* Current Plan Overview Card */}
        <section className="panel" style={{ padding: '28px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '18px' }}>
            <div>
              <small style={{ color: 'var(--text-muted)', fontSize: '11.5px', fontWeight: 600, textTransform: 'uppercase' }}>
                Active Plan & Organization
              </small>
              <h2 style={{ margin: '4px 0 0 0', fontSize: '22px', fontWeight: 700, color: 'var(--text-heading)' }}>
                {subscription?.planName || plan.name}
              </h2>
              <p style={{ margin: '4px 0 0 0', color: 'var(--text-muted)', fontSize: '13px' }}>
                {organizationName} · {isDept ? 'Electricity Department' : 'Private Electricity Organization'}
              </p>
            </div>
            <span className={`subscription-status-badge ${effectiveStatus.toLowerCase()}`}>
              {effectiveStatus}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '14px', margin: '20px 0', padding: '16px', background: 'var(--surface-alt, rgba(0, 0, 0, 0.02))', borderRadius: '12px', border: '1px solid var(--border-line)' }}>
            <div>
              <small style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Billing Cycle</small>
              <div style={{ fontWeight: 650, fontSize: '14px', textTransform: 'capitalize', color: 'var(--text-main)' }}>
                {subscription?.billingCycle || plan.billingCycle || 'Monthly'}
              </div>
            </div>
            <div>
              <small style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Days Remaining</small>
              <div style={{ fontWeight: 700, fontSize: '14px', color: effectiveStatus === SUBSCRIPTION_STATUS.ACTIVE ? 'var(--forest)' : 'var(--text-muted)' }}>
                {effectiveStatus === SUBSCRIPTION_STATUS.ACTIVE ? `${daysRemaining} Days` : '0 Days'}
              </div>
            </div>
            <div>
              <small style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Start Date</small>
              <div style={{ fontSize: '13px', color: 'var(--text-main)' }}>
                {subscription?.startDate ? new Date(subscription.startDate).toLocaleDateString() : 'N/A'}
              </div>
            </div>
            <div>
              <small style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Expiry Date</small>
              <div style={{ fontSize: '13px', color: 'var(--text-main)' }}>
                {subscription?.expiryDate ? new Date(subscription.expiryDate).toLocaleDateString() : 'N/A'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <b style={{ fontSize: '13.5px', color: 'var(--text-main)' }}>Included Plan Features:</b>
            <ul className="plan-card__features">
              {(subscription?.features || plan.features).map((feat, idx) => (
                <li key={idx} className="plan-card__feature-item">
                  <Check size={14} />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Renewal & Razorpay Notice Card */}
        <section className="panel" style={{ padding: '28px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(41, 72, 59, 0.1)', display: 'grid', placeItems: 'center', color: 'var(--forest)' }}>
              <CreditCard size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: 'var(--text-heading)' }}>
                Billing & Renewal
              </h3>
              <small style={{ color: 'var(--text-muted)' }}>Organization Account Oversight</small>
            </div>
          </div>

          <div style={{ padding: '16px', background: 'rgba(41, 72, 59, 0.05)', borderRadius: '12px', border: '1px solid rgba(41, 72, 59, 0.15)', marginBottom: '18px' }}>
            <div style={{ fontWeight: 650, color: 'var(--forest)', fontSize: '13.5px', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ShieldCheck size={16} /> Pre-Deployment Controlled Activation Mode
            </div>
            <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--text-main)', lineHeight: 1.5 }}>
              INFraVolt subscriptions are currently administered through verified organizational agreements. Razorpay online payment gateway integration will be activated at a later stage after production rollout.
            </p>
          </div>

          {(subscription?.activationMethod === 'MANUAL_ADMINISTRATIVE' || subscription?.paymentStatus === 'administrative_activation') && (
            <div style={{ padding: '12px 14px', background: '#f5f3ff', borderRadius: '10px', border: '1px solid #ddd6fe', marginBottom: '16px', fontSize: '12.5px', color: '#5b21b6' }}>
              <strong>Activation Mode:</strong> Manual / Administrative Activation (Super Admin Approved).<br />
              <span style={{ fontSize: '11.5px', color: '#6d28d9' }}>
                Payment Gateway: Razorpay integration pending. No online payment transaction was recorded.
              </span>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px', color: 'var(--text-muted)' }}>
            <div>
              <strong style={{ color: 'var(--text-main)' }}>Employee Access Coverage:</strong>
              <p style={{ margin: '2px 0 0 0', lineHeight: 1.5 }}>
                All Engineers and Field Surveyors assigned to this organization receive full operational access under this subscription. Individual employees do not purchase or manage plans.
              </p>
            </div>

            <div>
              <strong style={{ color: 'var(--text-main)' }}>Plan Renewal & Upgrades:</strong>
              <p style={{ margin: '2px 0 0 0', lineHeight: 1.5 }}>
                To extend subscription validity or adjust workforce limits, submit a renewal request to the Super Admin platform team.
              </p>
            </div>

            <div>
              <strong style={{ color: 'var(--text-main)' }}>Data Preservation Guarantee:</strong>
              <p style={{ margin: '2px 0 0 0', lineHeight: 1.5 }}>
                Even upon subscription expiration, zero infrastructure assets, surveys, or historical records are deleted. Data remains securely preserved.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
