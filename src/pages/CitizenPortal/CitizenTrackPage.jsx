import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  FilePlus2,
  LoaderCircle,
  Search,
  ShieldCheck,
} from 'lucide-react'
import CitizenLayout from './CitizenLayout.jsx'
import {
  COMPLAINT_STATUSES,
  trackCitizenComplaint,
} from '../../services/firebase/citizenComplaintService.js'

const PROGRESS_STEPS = [
  COMPLAINT_STATUSES.SUBMITTED,
  COMPLAINT_STATUSES.UNDER_ADMIN_REVIEW,
  COMPLAINT_STATUSES.APPROVED,
  COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT,
  COMPLAINT_STATUSES.IN_PROGRESS,
  COMPLAINT_STATUSES.RESOLVED,
]

function formatTimestamp(ts) {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return '—'
  }
}

function getStatusBadgeClass(status) {
  if (status === COMPLAINT_STATUSES.REJECTED) return 'cp-status-badge cp-status-badge--rejected'
  if (status === COMPLAINT_STATUSES.RESOLVED) return 'cp-status-badge cp-status-badge--resolved'
  if (status === COMPLAINT_STATUSES.IN_PROGRESS || status === COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT) {
    return 'cp-status-badge cp-status-badge--progress'
  }
  return 'cp-status-badge'
}

export default function CitizenTrackPage() {
  const [searchParams] = useSearchParams()
  const [referenceNumber, setReferenceNumber] = useState(() => searchParams.get('ref') || '')
  const [verificationType, setVerificationType] = useState('phone')
  const [verificationValue, setVerificationValue] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  const handleTrack = async (event) => {
    event.preventDefault()
    setError('')
    setResult(null)
    setIsLoading(true)
    try {
      const tracking = await trackCitizenComplaint({
        referenceNumber,
        verificationType,
        verificationValue,
      })
      setResult(tracking)
    } catch (err) {
      setError(err?.message || 'Unable to check complaint status right now.')
    } finally {
      setIsLoading(false)
    }
  }

  const currentStepIndex = result ? PROGRESS_STEPS.indexOf(result.status) : -1

  return (
    <CitizenLayout>
      <section className="cp-page-banner">
        <div className="cp-container">
          <p className="cp-eyebrow">PUBLIC COMPLAINT TRACKING</p>
          <h1>Track your complaint status</h1>
          <p className="cp-page-banner__lead">
            Enter your Complaint Reference Number along with the registered contact number or email
            address used during submission. No login is required.
          </p>
        </div>
      </section>

      <section className="cp-section">
        <div className="cp-container" style={{ maxWidth: '860px' }}>
          <form className="cp-form-section" onSubmit={handleTrack} noValidate>
            <div className="cp-form-section__head">
              <div>
                <h2>Verify &amp; Look Up Status</h2>
                <p>Both your reference number and matching contact verification detail are required.</p>
              </div>
              <ShieldCheck size={22} color="#29483b" />
            </div>

            {error && (
              <div className="cp-alert cp-alert--error" role="alert" style={{ marginBottom: '18px' }}>
                <AlertCircle size={18} style={{ flexShrink: 0 }} />
                <div>{error}</div>
              </div>
            )}

            <div className="cp-field-grid">
              <div className="cp-field cp-field--full">
                <label htmlFor="track-ref">Complaint Reference Number <span>*</span></label>
                <input
                  id="track-ref"
                  type="text"
                  required
                  placeholder="e.g. IVC-2026-8K4M2P"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value.toUpperCase())}
                />
              </div>

              <div className="cp-field">
                <label htmlFor="track-method">Verification method <span>*</span></label>
                <select
                  id="track-method"
                  value={verificationType}
                  onChange={(e) => {
                    setVerificationType(e.target.value)
                    setVerificationValue('')
                    setError('')
                  }}
                >
                  <option value="phone">Registered contact number</option>
                  <option value="email">Registered email address</option>
                </select>
              </div>

              <div className="cp-field">
                <label htmlFor="track-verify">
                  {verificationType === 'email' ? 'Registered email address' : 'Registered contact number'}{' '}
                  <span>*</span>
                </label>
                <input
                  id="track-verify"
                  type={verificationType === 'email' ? 'email' : 'tel'}
                  required
                  placeholder={verificationType === 'email' ? 'you@example.com' : 'e.g. 9876543210'}
                  value={verificationValue}
                  onChange={(e) => setVerificationValue(e.target.value)}
                />
              </div>
            </div>

            <div style={{ marginTop: '20px', display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center' }}>
              <Link className="cp-btn cp-btn--secondary" to="/citizen/report">
                <FilePlus2 size={16} /> Report New Issue
              </Link>
              <button type="submit" className="cp-btn cp-btn--primary" disabled={isLoading}>
                {isLoading ? <LoaderCircle size={17} /> : <Search size={17} />}
                {isLoading ? 'Checking Status…' : 'Check Complaint Status'}
              </button>
            </div>
          </form>

          {result && (
            <section className="cp-card" style={{ marginTop: '24px' }} aria-live="polite">
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px', paddingBottom: '16px', borderBottom: '1px solid var(--cp-border)' }}>
                <div>
                  <span className="cp-eyebrow" style={{ marginBottom: '4px', display: 'block' }}>COMPLAINT STATUS SUMMARY</span>
                  <h2 style={{ margin: 0, fontFamily: 'var(--cp-serif)', color: 'var(--cp-forest)', fontSize: '26px' }}>
                    {result.referenceNumber}
                  </h2>
                </div>
                <span className={getStatusBadgeClass(result.status)}>
                  {result.status === COMPLAINT_STATUSES.RESOLVED ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}
                  {result.status}
                </span>
              </div>

              <div className="cp-grid cp-grid--2" style={{ marginTop: '18px' }}>
                <div>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--cp-muted)', fontWeight: 700 }}>Category</div>
                  <div style={{ fontWeight: 600, marginTop: '3px' }}>{result.category}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--cp-muted)', fontWeight: 700 }}>Resolution status</div>
                  <div style={{ fontWeight: 600, marginTop: '3px' }}>{result.resolutionStatus || result.status}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--cp-muted)', fontWeight: 700 }}>Submitted on</div>
                  <div style={{ marginTop: '3px' }}>{formatTimestamp(result.submittedAt)}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--cp-muted)', fontWeight: 700 }}>Last updated</div>
                  <div style={{ marginTop: '3px' }}>{formatTimestamp(result.updatedAt)}</div>
                </div>
                {result.departmentProgress && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--cp-muted)', fontWeight: 700 }}>Department progress</div>
                    <div style={{ fontWeight: 600, marginTop: '3px', color: 'var(--cp-forest)' }}>{result.departmentProgress}</div>
                  </div>
                )}
              </div>

              {result.status === COMPLAINT_STATUSES.REJECTED && result.rejectionReason && (
                <div className="cp-alert cp-alert--error" style={{ marginTop: '18px' }}>
                  <AlertCircle size={18} style={{ flexShrink: 0 }} />
                  <div>
                    <strong>Rejection reason:</strong> {result.rejectionReason}
                  </div>
                </div>
              )}

              {result.publicRemarks && (
                <div className="cp-alert cp-alert--info" style={{ marginTop: '18px' }}>
                  <div>
                    <strong>Latest public remarks:</strong> {result.publicRemarks}
                  </div>
                </div>
              )}

              {result.status !== COMPLAINT_STATUSES.REJECTED && (
                <div style={{ marginTop: '22px' }}>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--cp-muted)', fontWeight: 700, marginBottom: '10px' }}>
                    Workflow progress
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {PROGRESS_STEPS.map((step, index) => {
                      const reached = currentStepIndex >= index
                      return (
                        <span
                          key={step}
                          className="cp-status-badge"
                          style={{
                            background: reached ? 'var(--cp-forest)' : '#eef1ec',
                            color: reached ? '#ffffff' : 'var(--cp-muted)',
                          }}
                        >
                          {index + 1}. {step}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}

              {result.statusHistory?.length > 0 && (
                <div style={{ marginTop: '24px' }}>
                  <h3 style={{ fontFamily: 'var(--cp-serif)', color: 'var(--cp-forest)', margin: '0 0 10px' }}>
                    Status history
                  </h3>
                  <div className="cp-timeline">
                    {result.statusHistory.map((item, idx) => (
                      <div className="cp-timeline__item" key={item.id || `${item.status}-${idx}`}>
                        <div>
                          <strong>{item.status}</strong>{' '}
                          <span style={{ fontSize: '12.5px', color: 'var(--cp-muted)' }}>
                            · {formatTimestamp(item.timestamp)} {item.actorRoleLabel ? `· ${item.actorRoleLabel}` : ''}
                          </span>
                          {item.publicRemark && (
                            <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--cp-text)' }}>
                              {item.publicRemark}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </section>
    </CitizenLayout>
  )
}
