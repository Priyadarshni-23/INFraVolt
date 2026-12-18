import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Clock3,
  Eye,
  Filter,
  Search,
  Send,
  Wrench,
  X,
} from 'lucide-react'
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  subscribeDepartmentCitizenComplaints,
  updateDepartmentComplaintProgress,
} from '../../services/firebase/citizenComplaintService.js'
import {
  COMPLAINT_WORK_ORDER_STATUSES,
  dispatchComplaintToEngineering,
  subscribeComplaintWorkOrders,
} from '../../services/firebase/complaintWorkOrderService.js'
import {
  ComplaintLocationPreview,
  ComplaintReferencePreview,
  ComplaintStatusBadge,
} from './CitizenComplaintShared.jsx'
import {
  formatComplaintAddress,
  formatComplaintTimestamp,
} from '../../utils/complaintFormatters.js'

export default function DepartmentComplaintsModule({
  currentUser,
  departmentId = '',
  notify,
}) {
  const [complaintState, setComplaintState] = useState({ deptId: '', rows: [], error: '' })
  const [workOrderState, setWorkOrderState] = useState({ rows: [], error: '' })

  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('ALL')
  const [locationFilter, setLocationFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')

  const [selectedComplaintId, setSelectedComplaintId] = useState('')
  const [nextStatus, setNextStatus] = useState(COMPLAINT_STATUSES.IN_PROGRESS)
  const [progressRemarks, setProgressRemarks] = useState('')
  const [actionError, setActionError] = useState('')
  const [isUpdating, setIsUpdating] = useState(false)
  const [dispatchInstructions, setDispatchInstructions] = useState('')
  const [dispatchPriority, setDispatchPriority] = useState('High')
  const [isDispatching, setIsDispatching] = useState(false)

  useEffect(() => {
    if (!departmentId) return undefined
    const targetDeptId = departmentId
    const unsubscribe = subscribeDepartmentCitizenComplaints(
      targetDeptId,
      (rows) => {
        setComplaintState({ deptId: targetDeptId, rows, error: '' })
      },
      (err) => {
        setComplaintState({
          deptId: targetDeptId,
          rows: [],
          error: err?.message || 'Unable to load approved citizen complaints for this department.',
        })
      },
    )
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [departmentId])

  useEffect(() => {
    if (!departmentId) return undefined
    const unsubscribe = subscribeComplaintWorkOrders(
      null,
      (rows) => setWorkOrderState({ rows, error: '' }),
      (err) => setWorkOrderState({
        rows: [],
        error: err?.message || 'Unable to load complaint work-order status.',
      }),
    )
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [departmentId])

  const complaints = useMemo(
    () => (departmentId && complaintState.deptId === departmentId ? complaintState.rows : []),
    [complaintState.deptId, complaintState.rows, departmentId],
  )
  const loading = Boolean(departmentId) && complaintState.deptId !== departmentId
  const error = departmentId && complaintState.deptId === departmentId ? complaintState.error : ''

  const selectedComplaint = useMemo(
    () => complaints.find((item) => item.id === selectedComplaintId) || null,
    [complaints, selectedComplaintId],
  )
  const workOrdersByComplaint = useMemo(
    () => new Map(workOrderState.rows.map((item) => [item.complaintId, item])),
    [workOrderState.rows],
  )
  const selectedWorkOrder = selectedComplaint
    ? workOrdersByComplaint.get(selectedComplaint.id) || null
    : null

  const locationOptions = useMemo(() => {
    const locations = new Set()
    for (const item of complaints) {
      const city = String(item?.address?.city || '').trim()
      if (city) locations.add(city)
    }
    return Array.from(locations).sort()
  }, [complaints])

  const metrics = useMemo(() => ({
    total: complaints.length,
    forwarded: complaints.filter((c) => c.status === COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT).length,
    inProgress: complaints.filter((c) => c.status === COMPLAINT_STATUSES.IN_PROGRESS).length,
    resolved: complaints.filter((c) => c.status === COMPLAINT_STATUSES.RESOLVED).length,
    awaitingEngineer: workOrderState.rows.filter(
      (item) => item.status === COMPLAINT_WORK_ORDER_STATUSES.PENDING_ENGINEER_ASSIGNMENT,
    ).length,
  }), [complaints, workOrderState.rows])

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return complaints.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false
      if (locationFilter !== 'ALL' && String(item?.address?.city || '').trim() !== locationFilter) return false
      if (q) {
        const haystack = [
          item.referenceNumber,
          item.title,
          item.category,
          item.address?.city,
          item.address?.area,
          item.address?.street,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [complaints, searchQuery, statusFilter, categoryFilter, locationFilter])

  const openComplaint = (item) => {
    setSelectedComplaintId(item.id)
    setNextStatus(
      item.status === COMPLAINT_STATUSES.IN_PROGRESS
        ? COMPLAINT_STATUSES.RESOLVED
        : COMPLAINT_STATUSES.IN_PROGRESS,
    )
    setProgressRemarks('')
    setActionError('')
    setDispatchInstructions('')
    setDispatchPriority('High')
  }

  const handleDispatchToEngineering = async (event) => {
    event.preventDefault()
    if (!selectedComplaint) return
    setActionError('')
    setIsDispatching(true)
    try {
      await dispatchComplaintToEngineering(selectedComplaint, currentUser, {
        instructions: dispatchInstructions,
        priority: dispatchPriority,
      })
      notify?.(`Complaint ${selectedComplaint.referenceNumber} dispatched to the organization engineering queue.`)
      setDispatchInstructions('')
    } catch (err) {
      setActionError(err?.message || 'Unable to dispatch complaint to engineering.')
    } finally {
      setIsDispatching(false)
    }
  }

  const handleUpdateProgress = async (event) => {
    event.preventDefault()
    if (!selectedComplaint) return
    setActionError('')
    setIsUpdating(true)
    try {
      await updateDepartmentComplaintProgress(selectedComplaint, currentUser, {
        nextStatus,
        departmentRemarks: progressRemarks,
        publicRemarks: progressRemarks,
      })
      notify?.(`Complaint ${selectedComplaint.referenceNumber} updated to ${nextStatus}.`)
      setProgressRemarks('')
    } catch (err) {
      setActionError(err?.message || 'Unable to update complaint progress.')
    } finally {
      setIsUpdating(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <section className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Approved &amp; Assigned</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{metrics.total}</strong>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Awaiting Action</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{metrics.forwarded}</strong>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Awaiting Engineer</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{metrics.awaitingEngineer}</strong>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">In Progress</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{metrics.inProgress}</strong>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Resolved</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{metrics.resolved}</strong>
        </div>
      </section>

      <section className="panel" style={{ padding: '18px 20px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
          <label className="top-search" style={{ flex: '1 1 240px', maxWidth: '360px' }}>
            <Search size={16} />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by reference number or location…"
            />
          </label>

          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Filter by category">
            <option value="ALL">All categories</option>
            {COMPLAINT_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} aria-label="Filter by city">
            <option value="ALL">All locations</option>
            {locationOptions.map((city) => (
              <option key={city} value={city}>{city}</option>
            ))}
          </select>

          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
            <option value="ALL">All approved statuses</option>
            <option value={COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT}>Forwarded to Department</option>
            <option value={COMPLAINT_STATUSES.IN_PROGRESS}>In Progress</option>
            <option value={COMPLAINT_STATUSES.RESOLVED}>Resolved</option>
          </select>
        </div>
      </section>

      <section className="panel" style={{ padding: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <h3 style={{ margin: 0, fontFamily: 'var(--serif-font)', fontSize: '20px', color: 'var(--text-heading)' }}>
            Super Admin-Approved Citizen Complaints
          </h3>
          <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
            <Filter size={14} style={{ verticalAlign: 'text-bottom' }} /> {filteredComplaints.length} complaint(s)
          </span>
        </div>

        {!departmentId && (
          <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginBottom: '14px' }}>
            No verified department identity was resolved for your account.
          </div>
        )}

        {error && (
          <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginBottom: '14px' }}>
            {error}
          </div>
        )}
        {workOrderState.error && (
          <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginBottom: '14px' }}>
            {workOrderState.error}
          </div>
        )}

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Reference No.</th>
                <th>Title</th>
                <th>Category</th>
                <th>Location</th>
                <th>Forwarded</th>
                <th>Status</th>
                <th>Field Work</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                    Loading approved complaints…
                  </td>
                </tr>
              ) : filteredComplaints.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                    No approved complaints have been forwarded to your department yet.
                  </td>
                </tr>
              ) : (
                filteredComplaints.map((item) => (
                  <tr key={item.id}>
                    <td><b>{item.referenceNumber}</b></td>
                    <td>{item.title}</td>
                    <td>{item.category}</td>
                    <td>{[item.address?.city, item.address?.area].filter(Boolean).join(' · ') || '—'}</td>
                    <td>{formatComplaintTimestamp(item.forwardedAt || item.updatedAt)}</td>
                    <td><ComplaintStatusBadge status={item.status} /></td>
                    <td>
                      {workOrdersByComplaint.get(item.id)?.status
                        ? String(workOrdersByComplaint.get(item.id).status).replaceAll('_', ' ')
                        : item.fieldWorkOrderId
                          ? 'Loading…'
                          : 'Not dispatched'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ padding: '6px 12px', fontSize: '13px' }}
                        onClick={() => openComplaint(item)}
                      >
                        <Eye size={14} /> Open
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedComplaint && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSelectedComplaintId('')}>
          <div className="portal-modal" role="dialog" aria-modal="true" style={{ maxWidth: '840px' }}>
            <div className="modal-header">
              <div>
                <div className="eyebrow">APPROVED DEPARTMENT WORK ITEM</div>
                <h2>{selectedComplaint.referenceNumber} · {selectedComplaint.title}</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close" onClick={() => setSelectedComplaintId('')}>
                <X size={19} />
              </button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', marginBottom: '16px' }}>
              <ComplaintStatusBadge status={selectedComplaint.status} />
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                Category: <strong>{selectedComplaint.category}</strong>
              </span>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                Noticed: {formatComplaintTimestamp(selectedComplaint.noticedAt)}
              </span>
            </div>

            <div style={{
              padding: '14px',
              background: 'var(--surface-subtle)',
              borderRadius: '10px',
              border: '1px solid var(--border-line)',
              marginBottom: '16px',
              fontSize: '13.5px',
              display: 'grid',
              gap: '8px',
            }}>
              <div><strong>Full Address:</strong> {formatComplaintAddress(selectedComplaint.address)}</div>
              <div><strong>Description:</strong> {selectedComplaint.description}</div>
              {selectedComplaint.departmentRemarks && (
                <div><strong>Latest Department Remarks:</strong> {selectedComplaint.departmentRemarks}</div>
              )}
            </div>

            <section style={{
              padding: '14px',
              background: 'var(--surface-subtle)',
              borderRadius: '10px',
              border: '1px solid var(--border-line)',
              marginBottom: '18px',
            }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 8px' }}>
                Engineering &amp; Field Work
              </h4>
              {selectedWorkOrder ? (
                <div style={{ display: 'grid', gap: '6px', fontSize: '13.5px' }}>
                  <div><strong>Work-order status:</strong> {selectedWorkOrder.status.replaceAll('_', ' ')}</div>
                  {selectedWorkOrder.assignedEngineerName && (
                    <div><strong>Engineer:</strong> {selectedWorkOrder.assignedEngineerName}</div>
                  )}
                  {selectedWorkOrder.assignedSurveyorName && (
                    <div><strong>Surveyor:</strong> {selectedWorkOrder.assignedSurveyorName}</div>
                  )}
                  {selectedWorkOrder.completionRemarks && (
                    <div><strong>Surveyor completion notes:</strong> {selectedWorkOrder.completionRemarks}</div>
                  )}
                </div>
              ) : selectedComplaint.fieldWorkOrderId ? (
                <div style={{ color: 'var(--text-muted)', fontSize: '13.5px' }}>Loading the linked work order…</div>
              ) : selectedComplaint.status === COMPLAINT_STATUSES.RESOLVED ? (
                <div style={{ color: 'var(--text-muted)', fontSize: '13.5px' }}>No engineering work order was created for this complaint.</div>
              ) : (
                <form onSubmit={handleDispatchToEngineering} style={{ display: 'grid', gap: '10px' }}>
                  <div style={{ color: 'var(--text-muted)', fontSize: '13.5px' }}>
                    Dispatch this approved complaint to Engineers in your organization. The Engineer will assign a verified Surveyor.
                  </div>
                  {actionError && (
                    <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
                      {actionError}
                    </div>
                  )}
                  <label className="form-field">
                    <span>Priority</span>
                    <select value={dispatchPriority} onChange={(e) => setDispatchPriority(e.target.value)}>
                      <option value="Low">Low</option>
                      <option value="Medium">Medium</option>
                      <option value="High">High</option>
                      <option value="Critical">Critical</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Instructions for the engineering team</span>
                    <textarea
                      rows={2}
                      placeholder="Add access, safety, or inspection instructions…"
                      value={dispatchInstructions}
                      onChange={(e) => setDispatchInstructions(e.target.value)}
                    />
                  </label>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="submit" className="primary-button" disabled={isDispatching}>
                      <Send size={16} /> {isDispatching ? 'Dispatching…' : 'Dispatch to Engineers'}
                    </button>
                  </div>
                </form>
              )}
            </section>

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
                Location &amp; Map
              </h4>
              <ComplaintLocationPreview complaint={selectedComplaint} />
            </div>

            <div style={{ borderTop: '1px solid var(--border-line)', paddingTop: '16px' }}>
              <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Wrench size={16} /> Update Department Action &amp; Status
              </h4>

              {selectedComplaint.status === COMPLAINT_STATUSES.RESOLVED ? (
                <div className="detail-note" style={{ color: '#166534', borderLeftColor: '#16a34a' }}>
                  <CheckCircle2 size={15} style={{ verticalAlign: 'text-bottom', marginRight: '6px' }} />
                  This complaint was marked <strong>Resolved</strong> on {formatComplaintTimestamp(selectedComplaint.resolvedAt || selectedComplaint.updatedAt)}.
                </div>
              ) : (
                <form onSubmit={handleUpdateProgress} style={{ display: 'grid', gap: '12px' }}>
                  {actionError && (
                    <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
                      {actionError}
                    </div>
                  )}

                  <label className="form-field">
                    <span>Next Status</span>
                    <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}>
                      <option value={COMPLAINT_STATUSES.IN_PROGRESS}>In Progress</option>
                      <option value={COMPLAINT_STATUSES.RESOLVED}>Resolved</option>
                    </select>
                  </label>

                  <label className="form-field">
                    <span>Progress &amp; Resolution Remarks (Visible to Citizen on Tracking) *</span>
                    <textarea
                      rows={3}
                      required
                      placeholder="Describe inspection findings, crew dispatch, repair progress, or resolution summary..."
                      value={progressRemarks}
                      onChange={(e) => setProgressRemarks(e.target.value)}
                    />
                  </label>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setSelectedComplaintId('')}
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      className="primary-button"
                      disabled={
                        isUpdating
                        || (nextStatus === COMPLAINT_STATUSES.RESOLVED
                          && Boolean(selectedComplaint.fieldWorkOrderId)
                          && selectedWorkOrder?.status !== COMPLAINT_WORK_ORDER_STATUSES.COMPLETED)
                      }
                    >
                      <Clock3 size={16} /> {isUpdating ? 'Updating…' : `Save as ${nextStatus}`}
                    </button>
                  </div>
                  {nextStatus === COMPLAINT_STATUSES.RESOLVED
                    && selectedComplaint.fieldWorkOrderId
                    && selectedWorkOrder?.status !== COMPLAINT_WORK_ORDER_STATUSES.COMPLETED && (
                      <div className="detail-note">
                        The linked Surveyor work order must be completed before this complaint can be resolved.
                      </div>
                  )}
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
