import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  Eye,
  Filter,
  Search,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react'
import {
  approveCitizenComplaint,
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  forwardComplaintToDepartment,
  markComplaintUnderReview,
  rejectCitizenComplaint,
  subscribeAllCitizenComplaints,
  subscribeComplaintAuditLogs,
} from '../../services/firebase/citizenComplaintService.js'
import { isOrganizationApproved } from '../../services/firebase/verificationService.js'
import {
  ComplaintLocationPreview,
  ComplaintReferencePreview,
  ComplaintStatusBadge,
} from './CitizenComplaintShared.jsx'
import {
  formatComplaintAddress,
  formatComplaintTimestamp,
} from '../../utils/complaintFormatters.js'

export default function SuperAdminComplaintsModule({
  currentUser,
  departments = [],
  notify,
}) {
  const [complaints, setComplaints] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [categoryFilter, setCategoryFilter] = useState('ALL')
  const [locationFilter, setLocationFilter] = useState('ALL')
  const [sortBy, setSortBy] = useState('newest')

  const [selectedComplaintId, setSelectedComplaintId] = useState('')
  const [auditState, setAuditState] = useState({ complaintId: '', rows: [], loaded: false })

  // Confirmation & action state
  const [pendingAction, setPendingAction] = useState(null) // 'approve' | 'reject' | 'forward'
  const [publicRemarks, setPublicRemarks] = useState('')
  const [privateRemarks, setPrivateRemarks] = useState('')
  const [rejectionReason, setRejectionReason] = useState('')
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('')
  const [actionError, setActionError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    const unsubscribe = subscribeAllCitizenComplaints(
      (rows) => {
        setComplaints(rows)
        setLoading(false)
        setError('')
      },
      (err) => {
        setError(err?.message || 'Unable to load citizen complaints.')
        setLoading(false)
      },
    )
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [])

  const selectedComplaint = useMemo(
    () => complaints.find((item) => item.id === selectedComplaintId) || null,
    [complaints, selectedComplaintId],
  )

  useEffect(() => {
    if (!selectedComplaintId) return undefined
    const targetId = selectedComplaintId
    const unsubscribe = subscribeComplaintAuditLogs(
      targetId,
      (rows) => {
        setAuditState({ complaintId: targetId, rows, loaded: true })
      },
      () => {
        setAuditState({ complaintId: targetId, rows: [], loaded: true })
      },
    )
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [selectedComplaintId])

  const auditLogs = auditState.complaintId === selectedComplaintId ? auditState.rows : []
  const auditLoading = Boolean(selectedComplaintId) && auditState.complaintId !== selectedComplaintId

  const approvedDepartments = useMemo(() => {
    return departments.filter((dept) => dept?.id && isOrganizationApproved(dept))
  }, [departments])

  const locationOptions = useMemo(() => {
    const locations = new Set()
    for (const item of complaints) {
      const city = String(item?.address?.city || '').trim()
      if (city) locations.add(city)
    }
    return Array.from(locations).sort()
  }, [complaints])

  const metrics = useMemo(() => {
    const counts = {
      total: complaints.length,
      pending: 0,
      approved: 0,
      rejected: 0,
      forwarded: 0,
      inProgress: 0,
      resolved: 0,
    }
    for (const item of complaints) {
      if (item.status === COMPLAINT_STATUSES.SUBMITTED || item.status === COMPLAINT_STATUSES.UNDER_ADMIN_REVIEW) {
        counts.pending += 1
      } else if (item.status === COMPLAINT_STATUSES.APPROVED) {
        counts.approved += 1
      } else if (item.status === COMPLAINT_STATUSES.REJECTED) {
        counts.rejected += 1
      } else if (item.status === COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT) {
        counts.forwarded += 1
      } else if (item.status === COMPLAINT_STATUSES.IN_PROGRESS) {
        counts.inProgress += 1
      } else if (item.status === COMPLAINT_STATUSES.RESOLVED) {
        counts.resolved += 1
      }
    }
    return counts
  }, [complaints])

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = complaints.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false
      if (locationFilter !== 'ALL' && String(item?.address?.city || '').trim() !== locationFilter) return false
      if (q) {
        const haystack = [
          item.referenceNumber,
          item.citizenName,
          item.title,
          item.category,
          item.address?.city,
          item.address?.area,
          item.address?.district,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') {
        return Number(a.submittedAt || a.createdAt || 0) - Number(b.submittedAt || b.createdAt || 0)
      }
      if (sortBy === 'reference') {
        return String(a.referenceNumber || '').localeCompare(String(b.referenceNumber || ''))
      }
      if (sortBy === 'status') {
        return String(a.status || '').localeCompare(String(b.status || ''))
      }
      return Number(b.submittedAt || b.createdAt || 0) - Number(a.submittedAt || a.createdAt || 0)
    })
  }, [complaints, searchQuery, statusFilter, categoryFilter, locationFilter, sortBy])

  const openComplaint = (item) => {
    setSelectedComplaintId(item.id)
    setPendingAction(null)
    setPublicRemarks('')
    setPrivateRemarks('')
    setRejectionReason('')
    setSelectedDepartmentId(approvedDepartments[0]?.id || '')
    setActionError('')
  }

  const closeModal = () => {
    setSelectedComplaintId('')
    setPendingAction(null)
    setActionError('')
  }

  const handleMarkUnderReview = async (complaint) => {
    setIsSubmitting(true)
    setActionError('')
    try {
      await markComplaintUnderReview(complaint, currentUser, privateRemarks)
      notify?.(`Complaint ${complaint.referenceNumber} marked as Under Admin Review.`)
    } catch (err) {
      setActionError(err?.message || 'Unable to update complaint review status.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleConfirmAction = async () => {
    if (!selectedComplaint || !pendingAction) return
    setActionError('')
    setIsSubmitting(true)
    try {
      if (pendingAction === 'approve') {
        await approveCitizenComplaint(selectedComplaint, currentUser, {
          publicRemarks,
          adminPrivateRemarks: privateRemarks,
        })
        notify?.(`Complaint ${selectedComplaint.referenceNumber} approved.`)
      } else if (pendingAction === 'reject') {
        await rejectCitizenComplaint(selectedComplaint, currentUser, {
          rejectionReason,
          publicRemarks,
          adminPrivateRemarks: privateRemarks,
        })
        notify?.(`Complaint ${selectedComplaint.referenceNumber} rejected.`)
      } else if (pendingAction === 'forward') {
        const targetDept = approvedDepartments.find((d) => d.id === selectedDepartmentId)
        if (!targetDept) {
          throw new Error('Select an active, approved Electricity Department.')
        }
        await forwardComplaintToDepartment(selectedComplaint, targetDept, currentUser, {
          publicRemarks,
          adminPrivateRemarks: privateRemarks,
        })
        notify?.(`Complaint ${selectedComplaint.referenceNumber} forwarded to ${targetDept.name}.`)
      }
      setPendingAction(null)
      setPublicRemarks('')
      setPrivateRemarks('')
      setRejectionReason('')
    } catch (err) {
      setActionError(err?.message || 'Complaint action failed.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const canReviewDecision = selectedComplaint
    && (selectedComplaint.status === COMPLAINT_STATUSES.SUBMITTED
      || selectedComplaint.status === COMPLAINT_STATUSES.UNDER_ADMIN_REVIEW)
  const canForward = selectedComplaint && selectedComplaint.status === COMPLAINT_STATUSES.APPROVED

  return (
    <div className="dashboard-stack">
      {/* KPI Metrics */}
      <section className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {[
          ['Total complaints', metrics.total],
          ['Pending verification', metrics.pending],
          ['Approved', metrics.approved],
          ['Rejected', metrics.rejected],
          ['Forwarded', metrics.forwarded],
          ['In progress', metrics.inProgress],
          ['Resolved', metrics.resolved],
        ].map(([label, val]) => (
          <div className="stat-card" key={label} style={{ padding: '16px' }}>
            <span className="stat-label">{label}</span>
            <strong className="stat-value" style={{ fontSize: '26px' }}>{val}</strong>
          </div>
        ))}
      </section>

      {/* Filter Toolbar */}
      <section className="panel" style={{ padding: '18px 20px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
          <label className="top-search" style={{ flex: '1 1 240px', maxWidth: '360px' }}>
            <Search size={16} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search reference no., citizen, city, area…"
            />
          </label>

          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
            <option value="ALL">All statuses</option>
            {Object.values(COMPLAINT_STATUSES).map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Filter by category">
            <option value="ALL">All categories</option>
            {COMPLAINT_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} aria-label="Filter by city">
            <option value="ALL">All cities</option>
            {locationOptions.map((city) => (
              <option key={city} value={city}>{city}</option>
            ))}
          </select>

          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort complaints">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="reference">Reference number</option>
            <option value="status">Status</option>
          </select>
        </div>
      </section>

      {/* Complaints Queue */}
      <section className="panel" style={{ padding: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <h3 style={{ margin: 0, fontFamily: 'var(--serif-font)', fontSize: '20px', color: 'var(--text-heading)' }}>
            Citizen Complaint Verification Queue
          </h3>
          <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
            <Filter size={14} style={{ verticalAlign: 'text-bottom' }} /> {filteredComplaints.length} record(s)
          </span>
        </div>

        {error && (
          <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginBottom: '14px' }}>
            {error}
          </div>
        )}

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Reference No.</th>
                <th>Citizen Name</th>
                <th>Category</th>
                <th>City &amp; Area</th>
                <th>Submitted</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                    Loading citizen complaints…
                  </td>
                </tr>
              ) : filteredComplaints.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                    No citizen complaints match the current filters.
                  </td>
                </tr>
              ) : (
                filteredComplaints.map((item) => (
                  <tr key={item.id}>
                    <td><b>{item.referenceNumber}</b></td>
                    <td>{item.citizenName}</td>
                    <td>{item.category}</td>
                    <td>{[item.address?.city, item.address?.area].filter(Boolean).join(' · ') || '—'}</td>
                    <td>{formatComplaintTimestamp(item.submittedAt || item.createdAt)}</td>
                    <td><ComplaintStatusBadge status={item.status} /></td>
                    <td>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ padding: '6px 12px', fontSize: '13px' }}
                        onClick={() => openComplaint(item)}
                      >
                        <Eye size={14} /> Review
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Review & Decision Modal */}
      {selectedComplaint && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeModal()}>
          <div className="portal-modal" role="dialog" aria-modal="true" style={{ maxWidth: '860px' }}>
            <div className="modal-header">
              <div>
                <div className="eyebrow">CITIZEN COMPLAINT VERIFICATION</div>
                <h2>{selectedComplaint.referenceNumber} · {selectedComplaint.title}</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close" onClick={closeModal}>
                <X size={19} />
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginBottom: '16px' }}>
              <ComplaintStatusBadge status={selectedComplaint.status} />
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                Category: <strong>{selectedComplaint.category}</strong>
              </span>
              {selectedComplaint.assignedDepartmentName && (
                <span style={{ fontSize: '13px', color: 'var(--forest)' }}>
                  Assigned Department: <strong>{selectedComplaint.assignedDepartmentName}</strong>
                </span>
              )}
            </div>

            {/* Citizen & Complaint Metadata */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '12px',
              padding: '14px',
              background: 'var(--surface-subtle)',
              borderRadius: '10px',
              border: '1px solid var(--border-line)',
              marginBottom: '16px',
              fontSize: '13.5px',
            }}>
              <div><strong>Citizen Name:</strong><br />{selectedComplaint.citizenName}</div>
              <div><strong>Contact Number:</strong><br />{selectedComplaint.citizenPhone}</div>
              <div><strong>Email Address:</strong><br />{selectedComplaint.citizenEmail}</div>
              <div><strong>Submitted Date/Time:</strong><br />{formatComplaintTimestamp(selectedComplaint.submittedAt || selectedComplaint.createdAt)}</div>
              <div><strong>Issue Noticed:</strong><br />{formatComplaintTimestamp(selectedComplaint.noticedAt)}</div>
              <div><strong>Full Address:</strong><br />{formatComplaintAddress(selectedComplaint.address)}</div>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 6px' }}>
                Complaint Description
              </h4>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: '14px' }}>{selectedComplaint.description}</p>
            </div>

            <div style={{ marginBottom: '18px' }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 8px' }}>
                Complaint Type Reference Image
              </h4>
              <ComplaintReferencePreview
                category={selectedComplaint.category}
                referenceImageId={selectedComplaint.referenceImageId}
              />
            </div>

            <div style={{ marginBottom: '18px' }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 8px' }}>
                Map &amp; Coordinates
              </h4>
              <ComplaintLocationPreview complaint={selectedComplaint} />
            </div>

            {/* Admin Actions */}
            <div style={{ borderTop: '1px solid var(--border-line)', paddingTop: '16px', marginBottom: '18px' }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 10px' }}>
                Super Admin Verification Actions
              </h4>

              {actionError && (
                <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginBottom: '12px' }}>
                  {actionError}
                </div>
              )}

              {!pendingAction && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                  {selectedComplaint.status === COMPLAINT_STATUSES.SUBMITTED && (
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={isSubmitting}
                      onClick={() => handleMarkUnderReview(selectedComplaint)}
                    >
                      <ShieldCheck size={16} /> Mark Under Review
                    </button>
                  )}
                  {canReviewDecision && (
                    <>
                      <button
                        type="button"
                        className="primary-button"
                        disabled={isSubmitting}
                        onClick={() => {
                          setPendingAction('approve')
                          setActionError('')
                        }}
                      >
                        <Check size={16} /> Approve Complaint
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ color: '#b91c1c', borderColor: '#fecaca' }}
                        disabled={isSubmitting}
                        onClick={() => {
                          setPendingAction('reject')
                          setActionError('')
                        }}
                      >
                        <XCircle size={16} /> Reject Complaint
                      </button>
                    </>
                  )}
                  {canForward && (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setPendingAction('forward')
                        setActionError('')
                      }}
                    >
                      <Send size={16} /> Forward to Electricity Department
                    </button>
                  )}
                  {!canReviewDecision && !canForward && (
                    <div className="detail-note" style={{ width: '100%' }}>
                      No further Super Admin approval or forwarding actions are permitted in status{' '}
                      <strong>{selectedComplaint.status}</strong> (duplicate approvals and duplicate forwarding are blocked).
                    </div>
                  )}
                </div>
              )}

              {pendingAction && (
                <div style={{
                  padding: '16px',
                  borderRadius: '12px',
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border-line)',
                  display: 'grid',
                  gap: '12px',
                }}>
                  <strong style={{ fontSize: '15px', color: 'var(--text-heading)' }}>
                    {pendingAction === 'approve' && 'Confirm Approval'}
                    {pendingAction === 'reject' && 'Confirm Rejection (Reason Required)'}
                    {pendingAction === 'forward' && 'Confirm Forwarding to Electricity Department'}
                  </strong>

                  {pendingAction === 'forward' && (
                    <label className="form-field">
                      <span>Target Approved Electricity Department *</span>
                      <select
                        value={selectedDepartmentId}
                        onChange={(e) => setSelectedDepartmentId(e.target.value)}
                      >
                        {approvedDepartments.length === 0 && (
                          <option value="">No approved active departments found</option>
                        )}
                        {approvedDepartments.map((dept) => (
                          <option key={dept.id} value={dept.id}>
                            {dept.name} ({dept.id}{dept.region ? ` · ${dept.region}` : ''})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {pendingAction === 'reject' && (
                    <label className="form-field">
                      <span>Rejection Reason (Visible to Citizen on Tracking) *</span>
                      <textarea
                        rows={2}
                        required
                        placeholder="State why this complaint could not be approved..."
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                      />
                    </label>
                  )}

                  <label className="form-field">
                    <span>Public Verification Remarks (Safe for Citizen Tracking)</span>
                    <textarea
                      rows={2}
                      placeholder="Optional public update shown on the citizen tracking page..."
                      value={publicRemarks}
                      onChange={(e) => setPublicRemarks(e.target.value)}
                    />
                  </label>

                  <label className="form-field">
                    <span>Internal Admin Remarks (Private — Never Shown to Citizens)</span>
                    <textarea
                      rows={2}
                      placeholder="Optional internal audit/verification notes..."
                      value={privateRemarks}
                      onChange={(e) => setPrivateRemarks(e.target.value)}
                    />
                  </label>

                  <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={isSubmitting}
                      onClick={() => setPendingAction(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={isSubmitting}
                      onClick={handleConfirmAction}
                    >
                      {isSubmitting ? 'Saving…' : 'Confirm Decision'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Audit Trail */}
            <div style={{ borderTop: '1px solid var(--border-line)', paddingTop: '14px' }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 8px' }}>
                Audit Trail
              </h4>
              {auditLoading ? (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Loading audit entries…</div>
              ) : auditLogs.length === 0 ? (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No administrative audit entries recorded yet.</div>
              ) : (
                <div style={{ display: 'grid', gap: '8px' }}>
                  {auditLogs.map((entry) => (
                    <div
                      key={entry.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: 'var(--surface-subtle)',
                        fontSize: '13px',
                      }}
                    >
                      <div>
                        <strong>{entry.action}</strong> · {entry.previousStatus} → {entry.newStatus}{' '}
                        <span style={{ color: 'var(--text-muted)' }}>
                          · Actor UID: {entry.adminUid || entry.actorUid} · {formatComplaintTimestamp(entry.timestamp || entry.recordedAtMs)}
                        </span>
                      </div>
                      {entry.remarks && <div style={{ marginTop: '4px', color: 'var(--text-muted)' }}>Remarks: {entry.remarks}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
