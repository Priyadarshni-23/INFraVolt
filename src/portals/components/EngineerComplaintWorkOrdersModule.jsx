import { useEffect, useMemo, useState } from 'react'
import { Check, ClipboardList, MapPin, Search } from 'lucide-react'
import {
  COMPLAINT_WORK_ORDER_STATUSES,
  assignComplaintWorkOrderToSurveyor,
  subscribeComplaintWorkOrders,
} from '../../services/firebase/complaintWorkOrderService.js'
import { formatComplaintAddress } from '../../utils/complaintFormatters.js'

export default function EngineerComplaintWorkOrdersModule({
  currentUser,
  surveyors = [],
  notify,
}) {
  const [workOrderState, setWorkOrderState] = useState({ rows: [], loading: true, error: '' })
  const [selectedSurveyors, setSelectedSurveyors] = useState({})
  const [actionError, setActionError] = useState('')
  const [assigningId, setAssigningId] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => subscribeComplaintWorkOrders(
    null,
    (rows) => setWorkOrderState({ rows, loading: false, error: '' }),
    (error) => setWorkOrderState({
      rows: [],
      loading: false,
      error: error?.message || 'Unable to load organization complaint work orders.',
    }),
  ), [])

  const filteredWorkOrders = useMemo(() => {
    const queryText = search.trim().toLowerCase()
    if (!queryText) return workOrderState.rows
    return workOrderState.rows.filter((item) => [
      item.referenceNumber,
      item.title,
      item.category,
      item.address?.city,
      item.address?.area,
    ].filter(Boolean).join(' ').toLowerCase().includes(queryText))
  }, [search, workOrderState.rows])

  const pendingCount = workOrderState.rows.filter(
    (item) => item.status === COMPLAINT_WORK_ORDER_STATUSES.PENDING_ENGINEER_ASSIGNMENT,
  ).length
  const activeCount = workOrderState.rows.filter(
    (item) => [
      COMPLAINT_WORK_ORDER_STATUSES.ASSIGNED_TO_SURVEYOR,
      COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS,
    ].includes(item.status),
  ).length
  const completedCount = workOrderState.rows.filter(
    (item) => item.status === COMPLAINT_WORK_ORDER_STATUSES.COMPLETED,
  ).length

  const handleAssign = async (workOrder) => {
    const surveyorUid = selectedSurveyors[workOrder.id]
    if (!surveyorUid) {
      setActionError('Select a verified Surveyor before assigning this complaint.')
      return
    }
    const surveyor = surveyors.find((item) => (
      (item.uid || item.userId || item.id) === surveyorUid
    ))
    if (!surveyor) {
      setActionError('The selected Surveyor is no longer available. Refresh the list and try again.')
      return
    }

    setActionError('')
    setAssigningId(workOrder.id)
    try {
      await assignComplaintWorkOrderToSurveyor(workOrder, surveyor, currentUser)
      notify?.(`Complaint ${workOrder.referenceNumber} assigned to ${surveyor.name || 'the Surveyor'}.`)
    } catch (error) {
      setActionError(error?.message || 'Unable to assign this complaint to a Surveyor.')
    } finally {
      setAssigningId('')
    }
  }

  return (
    <div className="dashboard-stack">
      <section className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Awaiting Engineer</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{pendingCount}</strong>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Assigned / In Progress</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{activeCount}</strong>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <span className="stat-label">Surveyor Completed</span>
          <strong className="stat-value" style={{ fontSize: '26px' }}>{completedCount}</strong>
        </div>
      </section>

      <section className="panel" style={{ padding: '18px 20px' }}>
        <div className="panel-heading" style={{ marginBottom: 0 }}>
          <div>
            <div className="eyebrow">ORGANIZATION ENGINEERING QUEUE</div>
            <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '24px', color: 'var(--text-heading)', margin: '4px 0' }}>
              Citizen Complaint Work Orders
            </h2>
            <p style={{ margin: 0 }}>Review Department-dispatched complaints and assign verified Surveyors from your organization.</p>
          </div>
          <label className="top-search" style={{ flex: '0 1 320px' }}>
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search reference, issue, or location"
              aria-label="Search complaint work orders"
            />
          </label>
        </div>
      </section>

      {workOrderState.error && (
        <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
          {workOrderState.error}
        </div>
      )}
      {actionError && (
        <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
          {actionError}
        </div>
      )}

      {workOrderState.loading ? (
        <section className="panel" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading complaint work orders…
        </section>
      ) : filteredWorkOrders.length === 0 ? (
        <section className="panel" style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <ClipboardList size={30} style={{ margin: '0 auto 10px', opacity: 0.55 }} />
          <b>No complaints are waiting in your organization’s engineering queue.</b>
          <p style={{ margin: '6px 0 0' }}>Department-dispatched complaints will appear here.</p>
        </section>
      ) : (
        <div style={{ display: 'grid', gap: '14px' }}>
          {filteredWorkOrders.map((item) => (
            <article key={item.id} className="panel" style={{ padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-start' }}>
                <div>
                  <div className="eyebrow">{item.referenceNumber} · {item.category} · {item.priority || 'High'} priority</div>
                  <h3 style={{ margin: '5px 0', fontFamily: 'var(--serif-font)', color: 'var(--text-heading)' }}>{item.title}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted)', fontSize: '13px' }}>
                    <MapPin size={14} /> {formatComplaintAddress(item.address)}
                  </div>
                </div>
                <span className="status-pill blue"><i /> {item.status.replaceAll('_', ' ')}</span>
              </div>

              <p style={{ margin: '12px 0', lineHeight: 1.55 }}>{item.description}</p>
              {item.instructions && (
                <div className="detail-note"><b>Department instructions:</b> {item.instructions}</div>
              )}
              {item.assignedSurveyorName && (
                <div style={{ marginTop: '10px', fontSize: '13px' }}>
                  Assigned Surveyor: <b>{item.assignedSurveyorName}</b>
                  {item.assignedEngineerName && <> · Engineer: <b>{item.assignedEngineerName}</b></>}
                </div>
              )}
              {item.completionRemarks && (
                <div className="detail-note" style={{ marginTop: '10px' }}>
                  <b>Surveyor completion report:</b> {item.completionRemarks}
                </div>
              )}

              {item.status === COMPLAINT_WORK_ORDER_STATUSES.PENDING_ENGINEER_ASSIGNMENT && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '16px', alignItems: 'center' }}>
                  {surveyors.length > 0 ? (
                    <>
                      <select
                        value={selectedSurveyors[item.id] || ''}
                        onChange={(event) => setSelectedSurveyors((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))}
                        aria-label={`Select Surveyor for ${item.referenceNumber}`}
                      >
                        <option value="">Select verified Surveyor</option>
                        {surveyors.map((surveyor) => {
                          const uid = surveyor.uid || surveyor.userId || surveyor.id
                          return (
                            <option key={uid} value={uid}>
                              {surveyor.name || surveyor.displayName || uid}
                            </option>
                          )
                        })}
                      </select>
                      <button
                        type="button"
                        className="primary-button"
                        disabled={assigningId === item.id}
                        onClick={() => handleAssign(item)}
                      >
                        <Check size={16} /> {assigningId === item.id ? 'Assigning…' : 'Assign Surveyor'}
                      </button>
                    </>
                  ) : (
                    <div className="detail-note">No active, verified Surveyors are available in your organization.</div>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
