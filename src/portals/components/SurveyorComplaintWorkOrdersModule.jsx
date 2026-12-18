import { useEffect, useState } from 'react'
import { ClipboardList, MapPin, Play } from 'lucide-react'
import { useAuth } from '../../contexts/useAuth.js'
import {
  SoilAndFloodAssessmentView,
  UndergroundUtilityAssessmentView,
} from './EngineerModules.jsx'
import {
  SurveyorGpsView,
  SurveyorPhotosView,
  SurveyorStreetDetailsView,
  SurveyorSubmissionView,
} from './SurveyorModules.jsx'
import {
  COMPLAINT_WORK_ORDER_STATUSES,
  subscribeComplaintWorkOrders,
  updateComplaintWorkOrderStatus,
} from '../../services/firebase/complaintWorkOrderService.js'
import { formatComplaintAddress } from '../../utils/complaintFormatters.js'

const SURVEY_STEPS = [
  ['street-details', 'Street Details'],
  ['gps-location', 'GPS Location'],
  ['condition-assessment', 'Condition Assessment'],
  ['photos', 'Photo Upload'],
  ['underground', 'Underground Utilities'],
  ['flood-tree', 'Flood & Tree Records'],
  ['submission', 'Survey Submission'],
  ['history', 'Survey History'],
]

export default function SurveyorComplaintWorkOrdersModule({
  notify,
  subscription = null,
  subscriptionAccess = null,
}) {
  const { user } = useAuth()
  const [workOrderState, setWorkOrderState] = useState({ rows: [], loading: true, error: '' })
  const [activeWorkOrderId, setActiveWorkOrderId] = useState('')
  const [activeStep, setActiveStep] = useState('street-details')
  const [savingId, setSavingId] = useState('')
  const [actionError, setActionError] = useState('')

  useEffect(() => subscribeComplaintWorkOrders(
    null,
    (rows) => setWorkOrderState({ rows, loading: false, error: '' }),
    (error) => setWorkOrderState({
      rows: [],
      loading: false,
      error: error?.message || 'Unable to load your complaint work orders.',
    }),
  ), [])

  const activeWorkOrder = workOrderState.rows.find((row) => row.id === activeWorkOrderId) || null

  const openSurvey = (workOrder, step = 'street-details') => {
    setActiveWorkOrderId(workOrder.id)
    setActiveStep(step)
    setActionError('')
  }

  const startFieldWork = async (workOrder) => {
    setActionError('')
    setSavingId(workOrder.id)
    try {
      const updatedWorkOrder = await updateComplaintWorkOrderStatus(workOrder, user, {
        nextStatus: COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS,
      })
      setWorkOrderState((current) => ({
        ...current,
        rows: current.rows.map((row) => row.id === workOrder.id ? updatedWorkOrder : row),
      }))
      notify?.(`Field work for ${workOrder.referenceNumber} started.`)
      openSurvey(updatedWorkOrder)
    } catch (error) {
      setActionError(error?.message || 'Unable to start this complaint work order.')
    } finally {
      setSavingId('')
    }
  }

  const renderSurveyStep = (step = activeStep) => {
    if (!activeWorkOrder) return null
    const assignmentId = activeWorkOrder.id
    switch (step) {
      case 'street-details':
        return <SurveyorStreetDetailsView key={`${assignmentId}-${activeStep}`} notify={notify} assignmentId={assignmentId} complaintWorkOrder />
      case 'gps-location':
        return <SurveyorGpsView key={assignmentId} notify={notify} assignmentId={assignmentId} />
      case 'condition-assessment':
        return (
          <SurveyorSubmissionView
            key={`${assignmentId}-condition`}
            notify={notify}
            assignmentId={assignmentId}
            subscription={subscription}
            subscriptionAccess={subscriptionAccess}
            mode="condition"
          />
        )
      case 'submission':
        return (
          <SurveyorSubmissionView
            key={`${assignmentId}-submission`}
            notify={notify}
            assignmentId={assignmentId}
            subscription={subscription}
            subscriptionAccess={subscriptionAccess}
          />
        )
      case 'photos':
        return <SurveyorPhotosView key={assignmentId} notify={notify} assignmentId={assignmentId} />
      case 'underground':
        return <UndergroundUtilityAssessmentView key={assignmentId} notify={notify} surveyAssignmentId={assignmentId} />
      case 'flood-tree':
        return <SoilAndFloodAssessmentView key={assignmentId} notify={notify} surveyAssignmentId={assignmentId} />
      case 'history': {
        const survey = activeWorkOrder.survey
        return (
          <section className="panel" style={{ padding: '22px' }}>
            <h3 style={{ marginTop: 0 }}>Survey History · {activeWorkOrder.referenceNumber}</h3>
            {!survey ? (
              <p className="detail-note">No survey has been saved for this complaint work order.</p>
            ) : (
              <div style={{ display: 'grid', gap: '10px' }}>
                <div><b>Status:</b> {survey.status || activeWorkOrder.status}</div>
                <div><b>Area:</b> {survey.area || activeWorkOrder.address?.area || 'Not recorded'}</div>
                <div><b>Coordinates:</b> {survey.coordinates || 'Not recorded'}</div>
                <div><b>Condition:</b> {survey.risk || survey.roadCondition || 'Not recorded'}</div>
                <div><b>Photos:</b> {Array.isArray(survey.photos) ? survey.photos.length : 0}</div>
                <div><b>Field observations:</b> {survey.observations || 'Not recorded'}</div>
                {activeWorkOrder.completionRemarks && (
                  <div className="detail-note">
                    <b>Completion remarks:</b> {activeWorkOrder.completionRemarks}
                  </div>
                )}
              </div>
            )}
          </section>
        )
      }
      default:
        return null
    }
  }
  const displayedStep = activeWorkOrder?.status === COMPLAINT_WORK_ORDER_STATUSES.COMPLETED
    ? 'history'
    : activeStep

  return (
    <div className="dashboard-stack">
      <section className="panel" style={{ padding: '20px' }}>
        <div className="eyebrow">ASSIGNED FIELD WORK</div>
        <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '24px', color: 'var(--text-heading)', margin: '4px 0' }}>
          Citizen Complaint Work Orders
        </h2>
        <p style={{ margin: 0, color: 'var(--text-muted)' }}>
          Complete each assigned complaint through the same location, condition, evidence, and survey-submission steps used for infrastructure surveys.
        </p>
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
          Loading your assigned complaints…
        </section>
      ) : workOrderState.rows.length === 0 ? (
        <section className="panel" style={{ padding: '36px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <ClipboardList size={30} style={{ margin: '0 auto 10px', opacity: 0.55 }} />
          <b>No complaint work orders are assigned to you.</b>
          <p style={{ margin: '6px 0 0' }}>Your Engineer will assign work from the organization complaint queue.</p>
        </section>
      ) : (
        <div style={{ display: 'grid', gap: '14px' }}>
          {workOrderState.rows.map((item) => (
            <article key={item.id} className="panel" style={{ padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-start' }}>
                <div>
                  <div className="eyebrow">{item.referenceNumber} · {item.category} · {item.priority || 'High'} priority</div>
                  <h3 style={{ margin: '5px 0', fontFamily: 'var(--serif-font)', color: 'var(--text-heading)' }}>{item.title}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted)', fontSize: '13px' }}>
                    <MapPin size={14} /> {formatComplaintAddress(item.address)}
                  </div>
                </div>
                <span className={`status-pill ${item.status === COMPLAINT_WORK_ORDER_STATUSES.COMPLETED ? 'green' : 'blue'}`}>
                  <i /> {item.status.replaceAll('_', ' ')}
                </span>
              </div>

              <p style={{ margin: '12px 0', lineHeight: 1.55 }}>{item.description}</p>
              {item.instructions && (
                <div className="detail-note"><b>Department instructions:</b> {item.instructions}</div>
              )}
              {item.assignedEngineerName && (
                <div style={{ marginTop: '10px', fontSize: '13px' }}>
                  Assigned by Engineer: <b>{item.assignedEngineerName}</b>
                </div>
              )}
              {item.status === COMPLAINT_WORK_ORDER_STATUSES.ASSIGNED_TO_SURVEYOR && (
                <div style={{ marginTop: '16px' }}>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={savingId === item.id}
                    onClick={() => startFieldWork(item)}
                  >
                    <Play size={16} /> {savingId === item.id ? 'Starting…' : 'Start Field Work'}
                  </button>
                </div>
              )}
              {item.status === COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS && (
                <div style={{ marginTop: '16px' }}>
                  <button type="button" className="primary-button" onClick={() => openSurvey(item)}>
                    Continue Field Survey
                  </button>
                </div>
              )}
              {item.status === COMPLAINT_WORK_ORDER_STATUSES.COMPLETED && (
                <div style={{ marginTop: '14px' }}>
                  <button type="button" className="secondary-button" onClick={() => openSurvey(item, 'history')}>
                    View Survey History
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {activeWorkOrder && (
        <section className="panel" style={{ padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div>
              <div className="eyebrow">{activeWorkOrder.referenceNumber} · {activeWorkOrder.title}</div>
              <h3 style={{ margin: '5px 0' }}>Complaint Field Survey</h3>
              <div style={{ color: 'var(--text-muted)', fontSize: '13px' }}>
                {formatComplaintAddress(activeWorkOrder.address)}
                {activeWorkOrder.assetId ? ` · Asset ${activeWorkOrder.assetId}` : ' · No registered asset required'}
              </div>
            </div>
            <button type="button" className="secondary-button" onClick={() => setActiveWorkOrderId('')}>
              Close Survey
            </button>
          </div>

          <div role="tablist" aria-label="Complaint survey steps" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '18px 0' }}>
            {SURVEY_STEPS.map(([step, label]) => {
              const isHistory = step === 'history'
              const isCompleted = activeWorkOrder.status === COMPLAINT_WORK_ORDER_STATUSES.COMPLETED
              return (
                <button
                  key={step}
                  type="button"
                  role="tab"
                  aria-selected={displayedStep === step}
                  className={displayedStep === step ? 'primary-button' : 'secondary-button'}
                  disabled={!isHistory && (isCompleted || activeWorkOrder.status !== COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS)}
                  onClick={() => setActiveStep(step)}
                >
                  {label}
                </button>
              )
            })}
          </div>

          {activeWorkOrder.status === COMPLAINT_WORK_ORDER_STATUSES.IN_PROGRESS
            ? renderSurveyStep(displayedStep)
            : displayedStep === 'history'
              ? renderSurveyStep('history')
              : <div className="detail-note">Start the field work before recording survey details.</div>}
        </section>
      )}
    </div>
  )
}
