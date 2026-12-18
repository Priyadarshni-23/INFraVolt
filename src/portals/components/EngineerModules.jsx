import { useEffect, useState } from 'react'
import {
  Cable,
  Check,
  Edit2,
  Plus,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../../contexts/useAuth.js'
import {
  createSurveyAssignment,
  loadFieldSurveyDraft,
  saveFieldSurveyDraft,
  subscribeApprovalHistory,
} from '../../services/firebase/workflowService.js'
import {
  createFeasibilityAssessment,
  subscribeFeasibility,
  updateFeasibilityAssessment,
} from '../../services/firebase/feasibilityService.js'
import {
  createTechnicalRemark,
  subscribeTechnicalRemarks,
  updateTechnicalRemark,
} from '../../services/firebase/technicalRemarksService.js'
import {
  createUndergroundUtilityRecord,
  subscribeUndergroundUtilities,
  updateUndergroundUtilityRecord,
} from '../../services/firebase/undergroundUtilitiesService.js'
import {
  createSoilFloodAssessment,
  subscribeSoilFloodAssessments,
  updateSoilFloodAssessment,
} from '../../services/firebase/soilFloodAssessmentService.js'
import { assignedSurveyors } from '../portalData.js'

// 1. Assigned Surveyors Workspace
export function AssignedSurveyorsView({ notify, surveyors: incomingSurveyors = null, assets = null }) {
  const { user } = useAuth()
  const surveyors = Array.isArray(incomingSurveyors) && incomingSurveyors.length > 0
    ? incomingSurveyors
    : assignedSurveyors

  const [assignModal, setAssignModal] = useState(null)
  const [taskForm, setTaskForm] = useState({ area: '', assetId: '', deadline: '', instructions: '' })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [assignError, setAssignError] = useState('')

  const handleAssign = async (e) => {
    e.preventDefault()
    if (!taskForm.assetId.trim() || !taskForm.area.trim()) {
      notify?.('Please fill in required fields: Asset ID and Target Area.')
      return
    }

    setIsSubmitting(true)
    setAssignError('')

    const payload = {
      assetId: taskForm.assetId.trim(),
      area: taskForm.area.trim(),
      surveyorUid: assignModal.uid || assignModal.userId || assignModal.id,
      surveyorName: assignModal.name,
      deadline: taskForm.deadline.trim() || 'Pending schedule',
      instructions: taskForm.instructions.trim(),
    }

    try {
      await createSurveyAssignment(payload, user)
      notify?.(`Survey assignment dispatched to ${assignModal.name} and saved to Firebase.`)
      setAssignModal(null)
      setTaskForm({ area: '', assetId: '', deadline: '', instructions: '' })
    } catch (err) {
      console.error('[AssignedSurveyorsView] Firebase assignment dispatch failed:', err)
      setAssignError(err.message || 'Unable to save assignment to Firebase.')
      notify?.(`Assignment dispatch failed: ${err.message || 'Unable to save the assignment to Firebase.'}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">FIELD PERSONNEL SUPERVISION</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Assigned Field Surveyors ({surveyors.length})
          </h2>
          <p>Monitor field surveyor deployment, real-time activity status, and dispatch survey work orders.</p>
        </div>
      </div>

      <div style={{ marginTop: '16px' }}>
        {surveyors.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '20px' }}>
            {surveyors.map((srv) => (
              <div key={srv.id} className="panel" style={{ padding: '22px', display: 'flex', flexDirection: 'column' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px' }}>
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                    <div className="avatar" style={{ width: '40px', height: '40px', fontSize: '14px' }}>
                      {srv.name.split(' ').map(n => n[0]).join('')}
                    </div>
                    <div>
                      <h4 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)', fontWeight: '600' }}>{srv.name}</h4>
                      <small style={{ color: 'var(--text-muted)', fontSize: '12px' }}>{srv.phone}</small>
                    </div>
                  </div>
                  <span className={`status-pill ${srv.status === 'In Field' ? 'green' : 'blue'}`}>
                    <i /> {srv.status}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px', margin: '12px 0 20px', borderTop: '1px solid var(--border-line)', paddingTop: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Assigned Operational Zone</span>
                    <b>{srv.zone}</b>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Survey Work Orders</span>
                    <b>{srv.activeTasks} Pending</b>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Surveys Verified This Month</span>
                    <b>{srv.completedMonth} Completed</b>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Accuracy Rating</span>
                    <b style={{ color: '#16a34a' }}>{srv.rating}</b>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Last Active</span>
                    <span style={{ color: 'var(--text-muted)' }}>{srv.lastActive}</span>
                  </div>
                </div>

                <button
                  className="primary-button"
                  style={{ marginTop: 'auto' }}
                  onClick={() => {
                    setAssignModal(srv)
                    setTaskForm({ area: '', assetId: '', deadline: '', instructions: '' })
                    setAssignError('')
                  }}
                >
                  <Plus size={16} /> Dispatch Survey Task
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="panel" style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
            <Users size={32} style={{ margin: '0 auto 12px', opacity: 0.5 }} />
            <b>No assigned field surveyors.</b>
            <p style={{ margin: '4px 0 0', fontSize: '14px' }}>Field surveyors registered in the platform will appear here.</p>
          </div>
        )}
      </div>

      {assignModal && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setAssignModal(null)}>
          <div className="portal-modal" role="dialog" aria-modal="true">
            <div className="modal-header">
              <div>
                <div className="eyebrow">DISPATCH SURVEY</div>
                <h2>Assign Survey to {assignModal.name}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setAssignModal(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleAssign}>
              <div className="modal-fields">
                <label className="form-field">
                  <span>Target Asset ID</span>
                  {Array.isArray(assets) && assets.length > 0 ? (
                    <select
                      required
                      value={taskForm.assetId}
                      onChange={(e) => {
                        const selAsset = assets.find((a) => (a.assetId || a.id) === e.target.value)
                        setTaskForm({
                          ...taskForm,
                          assetId: e.target.value,
                          ...(selAsset?.area ? { area: selAsset.area } : {}),
                        })
                      }}
                    >
                      <option value="">Select an infrastructure asset</option>
                      {assets.map((a) => (
                        <option key={a.assetId || a.id} value={a.assetId || a.id}>
                          {a.assetId || a.id} — {a.name || a.type} ({a.area})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input required value={taskForm.assetId} onChange={(e) => setTaskForm({ ...taskForm, assetId: e.target.value })} />
                  )}
                </label>
                <label className="form-field">
                  <span>Target Area / Feeder</span>
                  <input required value={taskForm.area} onChange={(e) => setTaskForm({ ...taskForm, area: e.target.value })} />
                </label>
                <label className="form-field">
                  <span>Deadline</span>
                  <input required value={taskForm.deadline} onChange={(e) => setTaskForm({ ...taskForm, deadline: e.target.value })} />
                </label>
                <label className="form-field">
                  <span>Inspection Instructions</span>
                  <textarea rows={3} placeholder="Describe specific items to verify (e.g. pole foundation cracks, tree clearance, conductor sag)..." value={taskForm.instructions} onChange={(e) => setTaskForm({ ...taskForm, instructions: e.target.value })} />
                </label>
              </div>
              {assignError && (
                <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', margin: '0 0 16px' }}>
                  <b>Error:</b> {assignError}
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setAssignModal(null)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={isSubmitting}>
                  <Check size={16} /> {isSubmitting ? 'Dispatching…' : 'Dispatch Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

// 2. Technical Feasibility Checker
export function TechnicalFeasibilityChecker({ notify, surveys = [] }) {
  const { user } = useAuth()
  const [assessments, setAssessments] = useState([])
  const [selectedRecordId, setSelectedRecordId] = useState(null)
  const [assetId, setAssetId] = useState('')
  const [area, setArea] = useState('')
  const [projectId, setProjectId] = useState('')
  const [selectedSolution, setSelectedSolution] = useState('Underground XLPE')
  const [rowInput, setRowInput] = useState(2.8)
  const [soilCapacity, setSoilCapacity] = useState('185')
  const [feederLength, setFeederLength] = useState(1.8)
  const [notes, setNotes] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState('')

  const voltageDropPct = (feederLength * 0.95).toFixed(1)
  const isFeasible = rowInput >= 2.0 && parseFloat(voltageDropPct) <= 5.0
  const verdict = isFeasible ? 'Technically Feasible' : 'Constraints Identified (Mitigation Required)'
  const relatedSurveyEvidence = assetId.trim()
    ? surveys.filter((survey) => (
      String(survey.assetId || '').trim() === assetId.trim()
      && ['Submitted', 'Approved', 'Revision Requested'].includes(survey.status)
      && survey.undergroundUtilities
    ))
    : []

  useEffect(() => {
    if (!user?.uid) return
    return subscribeFeasibility(
      (data) => {
        setAssessments(data || [])
      },
      (err) => console.warn('[TechnicalFeasibilityChecker] Sync error:', err),
      { engineerUid: user.uid },
    )
  }, [user?.uid])

  const handleSelectRecord = (rec) => {
    setSelectedRecordId(rec.id)
    setAssetId(rec.assetId || '')
    setArea(rec.area || '')
    setProjectId(rec.projectId || '')
    setSelectedSolution(rec.proposedSolution?.includes('ABC') ? 'Aerial Bundled Cable' : rec.proposedSolution?.includes('Tree') ? 'Covered Conductor' : 'Underground XLPE')
    setRowInput(Number(rec.rowAvailable) || 2.8)
    setSoilCapacity(String(rec.soilBearingCapacity || '185').replace(/\D/g, '') || '185')
    setFeederLength(Number(rec.feederLength) || 1.8)
    setNotes(rec.notes || '')
    setFormError('')
  }

  const handleResetForm = () => {
    setSelectedRecordId(null)
    setAssetId('')
    setArea('')
    setProjectId('')
    setSelectedSolution('Underground XLPE')
    setRowInput(2.8)
    setSoilCapacity('185')
    setFeederLength(1.8)
    setNotes('')
    setFormError('')
  }

  const handleSignOff = async (e) => {
    if (e && e.preventDefault) e.preventDefault()
    if (!assetId.trim()) {
      setFormError('Target Infrastructure Asset ID is required.')
      return
    }

    setIsSubmitting(true)
    setFormError('')

    const payload = {
      assetId: assetId.trim(),
      area: area.trim() || 'General Area',
      projectId: projectId.trim() || null,
      proposedSolution: selectedSolution,
      rowAvailable: rowInput,
      rowRequired: 2.0,
      soilBearingCapacity: `${soilCapacity} kN/m²`,
      feederLength,
      voltageDropEst: `${voltageDropPct}%`,
      verdict,
      status: 'Approved',
      notes: notes.trim() || 'Feasibility report saved and signed with engineering stamp.',
    }

    try {
      if (selectedRecordId) {
        await updateFeasibilityAssessment(selectedRecordId, payload, user)
        notify?.(`Feasibility assessment ${selectedRecordId} updated and signed with engineering stamp.`)
      } else {
        const created = await createFeasibilityAssessment(payload, user)
        notify?.(`Feasibility assessment ${created.id} saved and signed with engineering stamp.`)
      }
      handleResetForm()
    } catch (err) {
      console.warn('[TechnicalFeasibilityChecker] Save error:', err)
      setFormError(err.message || 'Unable to save feasibility assessment.')
      notify?.(`Feasibility sign-off failed: ${err.message}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">ELECTRICAL & CIVIL VERIFICATION</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Technical Feasibility Checker
          </h2>
          <p>Evaluate Right-of-Way (RoW) constraints, soil bearing ratings, and CEA voltage drop standards.</p>
        </div>
      </div>

      <section className="panel" style={{ padding: '20px 24px', marginTop: '16px' }}>
        <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', margin: '0 0 12px' }}>
          Field Survey Utility Evidence
        </h3>
        {!assetId.trim() ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>Enter a Target Asset ID to view its submitted field survey utility assessment.</p>
        ) : relatedSurveyEvidence.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {relatedSurveyEvidence.map((survey) => {
              const utilityAssessment = survey.undergroundUtilities
              const utilities = Array.isArray(utilityAssessment.utilitiesIdentified)
                ? utilityAssessment.utilitiesIdentified
                : []
              return (
                <article key={survey.id} style={{ borderTop: '1px solid var(--border-line)', paddingTop: '12px' }}>
                  <b>{survey.id} · {utilityAssessment.overallConflictRisk || 'Conflict risk not recorded'}</b>
                  {utilities.length ? (
                    <div className="table-scroll" style={{ marginTop: '8px' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Utility</th>
                            <th>Location</th>
                            <th>Depth</th>
                            <th>Condition</th>
                            <th>Route Conflict</th>
                            <th>Field Observations</th>
                            <th>Additional Inspection</th>
                          </tr>
                        </thead>
                        <tbody>
                          {utilities.map((utility, index) => (
                            <tr key={`${survey.id}-${utility.type || index}`}>
                              <td>{utility.type || 'Not recorded'}</td>
                              <td>{utility.location || 'Not recorded'}</td>
                              <td>{utility.depth || 'Not recorded'}</td>
                              <td>{utility.condition || 'Not recorded'}</td>
                              <td>{utility.potentialConflict || utility.mitigation || 'Not recorded'}</td>
                              <td>{utility.observations || utility.fieldObservations || 'Not recorded'}</td>
                              <td>{utility.additionalInspectionRequired || 'Not recorded'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p style={{ margin: '8px 0 0', color: 'var(--text-muted)' }}>Utility-specific records: Not recorded.</p>
                  )}
                  <p style={{ margin: '8px 0 0', color: 'var(--text-muted)' }}>
                    Recommendation: {utilityAssessment.recommendation || 'Not recorded'}
                  </p>
                </article>
              )
            })}
          </div>
        ) : (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>No submitted underground utility assessment is recorded for this asset.</p>
        )}
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: '24px', marginTop: '16px' }}>
        <section className="panel" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', margin: 0 }}>
              Technical Input Parameters {selectedRecordId && <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>({selectedRecordId})</span>}
            </h3>
            {selectedRecordId && (
              <button className="secondary-button" style={{ fontSize: '12px', padding: '4px 10px' }} onClick={handleResetForm}>
                New Assessment
              </button>
            )}
          </div>
          <div className="form-grid">
            <label className="form-field">
              <span>Target Asset ID</span>
              <input required value={assetId} onChange={(e) => setAssetId(e.target.value)} placeholder="e.g. AST-1001" />
            </label>
            <label className="form-field">
              <span>Target Area / Feeder</span>
              <input required value={area} onChange={(e) => setArea(e.target.value)} placeholder="e.g. Sector 4" />
            </label>
            <label className="form-field">
              <span>Associated Project ID (Optional)</span>
              <input value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="e.g. PRJ-1001" />
            </label>
            <label className="form-field">
              <span>Proposed Solution Architecture</span>
              <select value={selectedSolution} onChange={(e) => setSelectedSolution(e.target.value)}>
                <option value="Underground XLPE">11 kV Underground XLPE (Double Armoured)</option>
                <option value="Aerial Bundled Cable">Aerial Bundled Cable (ABC with Messenger)</option>
                <option value="Covered Conductor">Covered Conductor (Tree-wire)</option>
              </select>
            </label>
            <label className="form-field">
              <span>Available Right of Way: <b>{rowInput} m</b></span>
              <input type="number" step="0.1" min="0.5" max="10" value={rowInput} onChange={(e) => setRowInput(parseFloat(e.target.value) || 0.5)} />
            </label>
            <label className="form-field">
              <span>Soil Bearing Capacity (kN/m²)</span>
              <input type="number" value={soilCapacity} onChange={(e) => setSoilCapacity(e.target.value)} />
            </label>
            <label className="form-field">
              <span>Feeder Span / Route Length (km)</span>
              <input type="number" step="0.1" value={feederLength} onChange={(e) => setFeederLength(parseFloat(e.target.value) || 0.1)} />
            </label>
            <label className="form-field">
              <span>Technical Mitigation Notes</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Trenchless HDD under junction..." />
            </label>
          </div>
          {formError && (
            <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginTop: '14px' }}>
              <b>Error:</b> {formError}
            </div>
          )}
        </section>

        <aside className="panel" style={{ padding: '24px' }}>
          <span className="eyebrow">EVALUATION VERDICT</span>
          <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '20px', margin: '4px 0 14px', color: isFeasible ? '#16a34a' : '#dc2626' }}>
            {verdict}
          </h3>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-line)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Right-of-Way Compliance</span>
              <b style={{ color: rowInput >= 2.0 ? '#16a34a' : '#dc2626' }}>{rowInput >= 2.0 ? 'Pass (Min 2.0m met)' : 'Insufficient Width'}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-line)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Calculated Voltage Drop (ΔV)</span>
              <b style={{ color: parseFloat(voltageDropPct) <= 5.0 ? '#16a34a' : '#dc2626' }}>{voltageDropPct}% (CEA Limit &lt; 5.0%)</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-line)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Foundation Stability</span>
              <b>Pass ({soilCapacity} kN/m² SBC)</b>
            </div>
          </div>

          <button
            className="primary-button"
            style={{ marginTop: '20px', width: '100%' }}
            disabled={isSubmitting}
            onClick={handleSignOff}
          >
            <Check size={16} /> {isSubmitting ? 'Signing Off…' : selectedRecordId ? 'Update Feasibility Assessment' : 'Sign Off Technical Feasibility'}
          </button>
        </aside>
      </div>

      {/* Historical Feasibility Records */}
      <section className="panel" style={{ padding: '22px', marginTop: '20px' }}>
        <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', marginBottom: '14px' }}>
          Verified Feasibility Assessments Log
        </h3>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Record ID</th>
                <th>Asset ID</th>
                <th>Area</th>
                <th>Proposed Solution</th>
                <th>RoW Width</th>
                <th>Voltage Drop</th>
                <th>Feasibility Verdict</th>
                <th>Assessing Engineer</th>
              </tr>
            </thead>
            <tbody>
              {assessments.length > 0 ? (
                assessments.map((rec) => (
                  <tr
                    key={rec.id}
                    style={{ cursor: 'pointer', background: selectedRecordId === rec.id ? 'var(--surface-subtle)' : 'transparent' }}
                    onClick={() => handleSelectRecord(rec)}
                    title="Click to view/edit parameters"
                  >
                    <td><b>{rec.id}</b></td>
                    <td>{rec.assetId}</td>
                    <td>{rec.area}</td>
                    <td>{rec.proposedSolution}</td>
                    <td>{rec.rowAvailable}m (Req: {rec.rowRequired}m)</td>
                    <td>{rec.voltageDropEst}</td>
                    <td><span className={`status-pill ${rec.verdict?.includes('Feasible') ? 'green' : 'amber'}`}><i /> {rec.verdict}</span></td>
                    <td>{rec.engineer || rec.engineerName}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                    No technical feasibility assessments recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

// 3. Underground Utility Assessment
export function UndergroundUtilityAssessmentView({ notify, surveyAssignmentId = null }) {
  const { user } = useAuth()
  const [records, setRecords] = useState([])
  const [surveyAssignment, setSurveyAssignment] = useState(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingRecord, setEditingRecord] = useState(null)
  const [form, setForm] = useState({
    assetId: '',
    location: '',
    projectId: '',
    overallConflictRisk: '',
    trialPitSurveyDone: null,
    gprRadarCompleted: null,
    recommendation: '',
    utilitiesIdentified: [],
  })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const isSurveyorMode = surveyAssignmentId !== null

  useEffect(() => {
    if (isSurveyorMode) {
      let isCurrent = true
      if (!surveyAssignmentId) {
        return () => { isCurrent = false }
      }

      loadFieldSurveyDraft(surveyAssignmentId, user)
        .then(({ assignment, survey }) => {
          if (!isCurrent) return
          setSurveyAssignment(assignment)
          const record = survey?.undergroundUtilities
            ? { ...survey.undergroundUtilities, id: survey.id }
            : null
          setRecords(record ? [record] : [])
          setForm((current) => ({
            ...current,
            ...(record || {}),
            assetId: record?.assetId || assignment.assetId || '',
            location: record?.location || assignment.area || '',
            utilitiesIdentified: Array.isArray(record?.utilitiesIdentified) ? record.utilitiesIdentified : [],
          }))
          setErrorMsg('')
        })
        .catch((error) => {
          if (!isCurrent) return
          console.error('[UndergroundUtilityAssessmentView] Survey draft load failed:', error)
          setErrorMsg(error.message || 'Unable to load underground utility information from Firebase.')
        })

      return () => { isCurrent = false }
    }

    return subscribeUndergroundUtilities(
      (data) => {
        setRecords(data || [])
      },
      (err) => console.warn('[UndergroundUtilityAssessmentView] Sync error:', err),
    )
  }, [isSurveyorMode, surveyAssignmentId, user])

  const handleOpenCreate = () => {
    setEditingRecord(null)
    setForm({
      assetId: surveyAssignment?.assetId || '',
      location: surveyAssignment?.area || '',
      projectId: '',
      overallConflictRisk: '',
      trialPitSurveyDone: null,
      gprRadarCompleted: null,
      recommendation: '',
      utilitiesIdentified: [],
    })
    setErrorMsg('')
    setModalOpen(true)
  }

  const handleOpenEdit = (rec) => {
    setEditingRecord(rec)
    setForm({
      assetId: rec.assetId || '',
      location: rec.location || '',
      projectId: rec.projectId || '',
      overallConflictRisk: rec.overallConflictRisk || '',
      trialPitSurveyDone: typeof rec.trialPitSurveyDone === 'boolean' ? rec.trialPitSurveyDone : null,
      gprRadarCompleted: typeof rec.gprRadarCompleted === 'boolean' ? rec.gprRadarCompleted : null,
      recommendation: rec.recommendation || '',
      utilitiesIdentified: Array.isArray(rec.utilitiesIdentified) ? rec.utilitiesIdentified : [],
    })
    setErrorMsg('')
    setModalOpen(true)
  }

  const updateUtility = (index, key, value) => {
    setForm((current) => ({
      ...current,
      utilitiesIdentified: current.utilitiesIdentified.map((utility, utilityIndex) => (
        utilityIndex === index ? { ...utility, [key]: value } : utility
      )),
    }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if ((!form.assetId.trim() && !surveyAssignment?.complaintWorkOrder) || !form.location.trim()) {
      setErrorMsg(surveyAssignment?.complaintWorkOrder
        ? 'Location is required.'
        : 'Asset ID and Location are required.')
      return
    }

    setIsSubmitting(true)
    setErrorMsg('')

    const payload = {
      assetId: form.assetId.trim(),
      location: form.location.trim(),
      projectId: form.projectId.trim() || null,
      ...(form.overallConflictRisk ? { overallConflictRisk: form.overallConflictRisk } : {}),
      ...(typeof form.trialPitSurveyDone === 'boolean' ? { trialPitSurveyDone: form.trialPitSurveyDone } : {}),
      ...(typeof form.gprRadarCompleted === 'boolean' ? { gprRadarCompleted: form.gprRadarCompleted } : {}),
      recommendation: form.recommendation.trim(),
      utilitiesIdentified: (Array.isArray(form.utilitiesIdentified) ? form.utilitiesIdentified : [])
        .filter((utility) => Object.values(utility).some((value) => String(value || '').trim()))
        .map((utility) => ({
          ...utility,
          type: String(utility.type || '').trim(),
          location: String(utility.location || '').trim(),
          depth: String(utility.depth || '').trim(),
          condition: String(utility.condition || '').trim(),
          potentialConflict: String(utility.potentialConflict || '').trim(),
          observations: String(utility.observations || '').trim(),
          additionalInspectionRequired: String(utility.additionalInspectionRequired || '').trim(),
        })),
    }

    if (form.utilitiesIdentified?.some((utility) => !utility.type?.trim())) {
      setErrorMsg('Select a utility type for each utility record.')
      setIsSubmitting(false)
      return
    }

    try {
      if (isSurveyorMode) {
        const saved = await saveFieldSurveyDraft(
          surveyAssignmentId,
          { undergroundUtilities: payload },
          user,
        )
        setRecords([{ ...payload, id: saved.id }])
        notify?.(`Underground utility information saved to Firebase for survey ${saved.id}.`)
      } else if (editingRecord) {
        await updateUndergroundUtilityRecord(editingRecord.id, payload, user)
        notify?.(`Underground utility assessment ${editingRecord.id} updated in Firebase.`)
      } else {
        const created = await createUndergroundUtilityRecord(payload, user)
        notify?.(`Underground utility assessment ${created.id} saved to Firebase.`)
      }
      setModalOpen(false)
    } catch (err) {
      console.warn('[UndergroundUtilityAssessmentView] Save error:', err)
      setErrorMsg(err.message || 'Unable to save utility assessment.')
      notify?.(`Save failed: ${err.message}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">SUBTERRANEAN CONFLICT ANALYSIS</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Underground Utility Assessment
          </h2>
          <p>Trial pit surveys, Ground Penetrating Radar (GPR) scans, and spatial conflict verification.</p>
        </div>
        <button className="primary-button" onClick={handleOpenCreate} disabled={isSurveyorMode && (!surveyAssignmentId || !surveyAssignment)}>
          <Plus size={16} /> {isSurveyorMode ? 'Record Utility Information' : 'New Utility Assessment'}
        </button>
      </div>

      {isSurveyorMode && !surveyAssignmentId && (
        <div className="detail-note" style={{ color: '#92400e', borderLeftColor: '#f59e0b' }}>
          Start a survey from an assigned work order before recording underground utility information.
        </div>
      )}
      {isSurveyorMode && errorMsg && !modalOpen && (
        <div className="detail-note" style={{ color: '#92400e', borderLeftColor: '#f59e0b' }}>
          {errorMsg}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', marginTop: '16px' }}>
        {records.length > 0 ? (
          records.map((record) => (
            <article key={record.id} className="panel" style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px', borderBottom: '1px solid var(--border-line)', paddingBottom: '12px' }}>
                <div>
                  <span className="eyebrow">{record.id} · {record.assetId}</span>
                  <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '19px', margin: '3px 0', color: 'var(--text-heading)' }}>
                    {record.location}
                  </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span className={`status-pill ${record.overallConflictRisk.includes('High') ? 'red' : 'amber'}`}>
                    <i /> {record.overallConflictRisk}
                  </span>
                  <button
                    className="secondary-button"
                    style={{ fontSize: '12px', padding: '4px 8px' }}
                    title="Edit Assessment"
                    onClick={() => handleOpenEdit(record)}
                  >
                    <Edit2 size={13} /> Edit
                  </button>
                </div>
              </div>

              <h4 style={{ fontSize: '15px', color: 'var(--text-main)', margin: '0 0 10px' }}>
                Subterranean Utility Overlap Register
              </h4>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Utility Network Type</th>
                      <th>Utility Location</th>
                      <th>Approximate Depth</th>
                      <th>Condition</th>
                      <th>Potential Route Conflict</th>
                      <th>Field Observations</th>
                      <th>Additional Inspection</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(record.utilitiesIdentified || []).length ? (record.utilitiesIdentified || []).map((util, idx) => (
                      <tr key={`${util.type || 'utility'}-${idx}`}>
                        <td><b>{util.type || 'Not recorded'}</b></td>
                        <td>{util.location || 'Not recorded'}</td>
                        <td>{util.depth || 'Not recorded'}</td>
                        <td>{util.condition || (util.risk ? `Risk: ${util.risk}` : 'Not recorded')}</td>
                        <td style={{ fontSize: '13.5px' }}>{util.potentialConflict || util.mitigation || 'Not recorded'}</td>
                        <td style={{ fontSize: '13.5px' }}>{util.observations || util.fieldObservations || 'Not recorded'}</td>
                        <td>{util.additionalInspectionRequired || 'Not recorded'}</td>
                      </tr>
                    )) : (
                      <tr><td colSpan={7} style={{ color: 'var(--text-muted)' }}>Not recorded</td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ marginTop: '14px', padding: '14px', borderRadius: '8px', background: 'var(--surface-subtle)', fontSize: '13.5px' }}>
                <b style={{ color: 'var(--text-main)', display: 'block', marginBottom: '4px' }}>Executive Recommendation:</b>
                <p style={{ margin: 0, color: 'var(--text-muted)' }}>{record.recommendation}</p>
              </div>
            </article>
          ))
        ) : (
          <div className="panel" style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
            <Cable size={32} style={{ margin: '0 auto 12px', opacity: 0.5 }} />
            <b>No underground utility conflict assessments recorded.</b>
            <p style={{ margin: '4px 0 0', fontSize: '14px' }}>Click "New Utility Assessment" above to record subterranean line surveys.</p>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setModalOpen(false)}>
          <div className="portal-modal" role="dialog" aria-modal="true">
            <div className="modal-header">
              <div>
                <div className="eyebrow">{editingRecord ? 'UPDATE ASSESSMENT' : 'NEW ASSESSMENT'}</div>
                <h2>{editingRecord ? `Edit Assessment ${editingRecord.id}` : 'Subterranean Utility Assessment'}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setModalOpen(false)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-fields">
                <label className="form-field">
                  <span>{surveyAssignment?.complaintWorkOrder ? 'Linked Asset ID (optional)' : 'Target Asset ID'}</span>
                  <input
                    required={!surveyAssignment?.complaintWorkOrder}
                    disabled={Boolean(surveyAssignment?.complaintWorkOrder)}
                    value={form.assetId}
                    onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                  />
                </label>
                <label className="form-field">
                  <span>Location / Feeder Junction</span>
                  <input required value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
                </label>
                <label className="form-field">
                  <span>Associated Project ID (Optional)</span>
                  <input value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })} placeholder="e.g. Project identifier" />
                </label>
                <label className="form-field">
                  <span>Overall Conflict Risk</span>
                  <select value={form.overallConflictRisk} onChange={(e) => setForm({ ...form, overallConflictRisk: e.target.value })}>
                    <option value="">Not recorded</option>
                    <option value="No Conflict">No Conflict</option>
                    <option value="Low Conflict">Low Conflict</option>
                    <option value="Moderate Conflict">Moderate Conflict</option>
                    <option value="High Conflict">High Conflict</option>
                    <option value="Severe Conflict">Severe Conflict</option>
                  </select>
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                  <label className="form-field">
                    <span>Trial Pit Survey Done</span>
                    <select value={form.trialPitSurveyDone === true ? 'Yes' : form.trialPitSurveyDone === false ? 'No' : ''} onChange={(e) => setForm({ ...form, trialPitSurveyDone: e.target.value === '' ? null : e.target.value === 'Yes' })}>
                      <option value="">Not recorded</option>
                      <option value="Yes">Yes (Completed)</option>
                      <option value="No">No (Pending)</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>GPR Radar Completed</span>
                    <select value={form.gprRadarCompleted === true ? 'Yes' : form.gprRadarCompleted === false ? 'No' : ''} onChange={(e) => setForm({ ...form, gprRadarCompleted: e.target.value === '' ? null : e.target.value === 'Yes' })}>
                      <option value="">Not recorded</option>
                      <option value="Yes">Yes (Completed)</option>
                      <option value="No">No (Pending)</option>
                    </select>
                  </label>
                </div>
                <label className="form-field">
                  <span>Executive Engineering Recommendation</span>
                  <textarea rows={3} required value={form.recommendation} onChange={(e) => setForm({ ...form, recommendation: e.target.value })} />
                </label>
                <div className="form-field full-width">
                  <span>Utility Details</span>
                  {(Array.isArray(form.utilitiesIdentified) ? form.utilitiesIdentified : []).map((utility, index) => (
                    <div key={`utility-${index}`} style={{ border: '1px solid var(--border-line)', borderRadius: '8px', padding: '14px', marginTop: '10px' }}>
                      <div className="form-grid">
                        <label className="form-field">
                          <span>Utility Type</span>
                          <select value={utility.type || ''} onChange={(e) => updateUtility(index, 'type', e.target.value)}>
                            <option value="">Select utility type</option>
                            <option value="Water Pipeline">Water Pipeline</option>
                            <option value="Sewage Line">Sewage Line</option>
                            <option value="Gas Pipeline">Gas Pipeline</option>
                            <option value="Telecom Cable">Telecom Cable</option>
                            <option value="Electrical Cable">Electrical Cable</option>
                            <option value="Other">Other</option>
                          </select>
                        </label>
                        <label className="form-field">
                          <span>Utility Location / Road Position</span>
                          <input value={utility.location || ''} onChange={(e) => updateUtility(index, 'location', e.target.value)} />
                        </label>
                        <label className="form-field">
                          <span>Approximate Depth</span>
                          <input value={utility.depth || ''} onChange={(e) => updateUtility(index, 'depth', e.target.value)} placeholder="e.g. 1.2 metres" />
                        </label>
                        <label className="form-field">
                          <span>Utility Condition</span>
                          <input value={utility.condition || ''} onChange={(e) => updateUtility(index, 'condition', e.target.value)} placeholder="e.g. Existing and operational" />
                        </label>
                        <label className="form-field full-width">
                          <span>Potential Conflict with Proposed Cable Route</span>
                          <textarea rows={2} value={utility.potentialConflict || ''} onChange={(e) => updateUtility(index, 'potentialConflict', e.target.value)} />
                        </label>
                        <label className="form-field full-width">
                          <span>Field Observations</span>
                          <textarea rows={2} value={utility.observations || ''} onChange={(e) => updateUtility(index, 'observations', e.target.value)} />
                        </label>
                        <label className="form-field">
                          <span>Additional Inspection Required</span>
                          <select value={utility.additionalInspectionRequired || ''} onChange={(e) => updateUtility(index, 'additionalInspectionRequired', e.target.value)}>
                            <option value="">Not recorded</option>
                            <option value="Required">Required</option>
                            <option value="Not required">Not required</option>
                          </select>
                        </label>
                      </div>
                      <button
                        type="button"
                        className="secondary-button"
                        style={{ marginTop: '10px' }}
                        onClick={() => setForm((current) => ({
                          ...current,
                          utilitiesIdentified: current.utilitiesIdentified.filter((_, utilityIndex) => utilityIndex !== index),
                        }))}
                      >
                        Remove Utility
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ marginTop: '10px' }}
                    onClick={() => setForm((current) => ({
                      ...current,
                      utilitiesIdentified: [
                        ...current.utilitiesIdentified,
                        {
                          type: '',
                          location: '',
                          depth: '',
                          condition: '',
                          potentialConflict: '',
                          observations: '',
                          additionalInspectionRequired: '',
                        },
                      ],
                    }))}
                  >
                    Add Utility
                  </button>
                </div>
              </div>
              {errorMsg && (
                <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', margin: '0 0 16px' }}>
                  <b>Error:</b> {errorMsg}
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={isSubmitting}>
                  <Check size={16} /> {isSubmitting ? 'Saving…' : editingRecord ? 'Save Changes' : 'Record Assessment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

// 4. Soil and Flood Assessment
export function SoilAndFloodAssessmentView({ notify, surveyAssignmentId = null }) {
  const { user } = useAuth()
  const [assessments, setAssessments] = useState([])
  const [surveyAssignment, setSurveyAssignment] = useState(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState(null)
  const [form, setForm] = useState({
    assetId: '',
    location: '',
    projectId: '',
    soilType: '',
    bearingCapacity: '',
    soilResistivity: '',
    floodRiskLevel: 'Moderate',
    drainageAdequacy: 'Marginal',
    highFloodLevel: '',
    transformerPlinthReq: '',
    poleFoundationAdvice: '',
  })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const isSurveyorMode = surveyAssignmentId !== null

  useEffect(() => {
    if (isSurveyorMode) {
      let isCurrent = true
      if (!surveyAssignmentId) {
        return () => { isCurrent = false }
      }

      loadFieldSurveyDraft(surveyAssignmentId, user)
        .then(({ assignment, survey }) => {
          if (!isCurrent) return
          setSurveyAssignment(assignment)
          const record = survey?.soilFloodAssessment
            ? { ...survey.soilFloodAssessment, id: survey.id }
            : null
          setAssessments(record ? [record] : [])
          setForm((current) => ({
            ...current,
            ...(record || {}),
            assetId: record?.assetId || assignment.assetId || '',
            location: record?.location || assignment.area || '',
          }))
          setErrorMsg('')
        })
        .catch((error) => {
          if (!isCurrent) return
          console.error('[SoilAndFloodAssessmentView] Survey draft load failed:', error)
          setErrorMsg(error.message || 'Unable to load flood and tree information from Firebase.')
        })

      return () => { isCurrent = false }
    }

    return subscribeSoilFloodAssessments(
      (data) => {
        setAssessments(data || [])
      },
      (err) => console.warn('[SoilAndFloodAssessmentView] Sync error:', err),
    )
  }, [isSurveyorMode, surveyAssignmentId, user])

  const handleOpenCreate = () => {
    setEditingItem(null)
    setForm({
      assetId: surveyAssignment?.assetId || '',
      location: surveyAssignment?.area || '',
      projectId: '',
      soilType: '',
      bearingCapacity: '',
      soilResistivity: '',
      floodRiskLevel: 'Moderate',
      drainageAdequacy: 'Marginal',
      highFloodLevel: '',
      transformerPlinthReq: '',
      poleFoundationAdvice: '',
    })
    setErrorMsg('')
    setModalOpen(true)
  }

  const handleOpenEdit = (item) => {
    setEditingItem(item)
    setForm({
      assetId: item.assetId || '',
      location: item.location || '',
      projectId: item.projectId || '',
      soilType: item.soilType || '',
      bearingCapacity: item.bearingCapacity || '',
      soilResistivity: item.soilResistivity || '',
      floodRiskLevel: item.floodRiskLevel || 'Moderate',
      drainageAdequacy: item.drainageAdequacy || 'Marginal',
      highFloodLevel: item.highFloodLevel || '',
      transformerPlinthReq: item.transformerPlinthReq || '',
      poleFoundationAdvice: item.poleFoundationAdvice || '',
    })
    setErrorMsg('')
    setModalOpen(true)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if ((!form.assetId.trim() && !surveyAssignment?.complaintWorkOrder) || !form.location.trim() || !form.soilType.trim()) {
      setErrorMsg(surveyAssignment?.complaintWorkOrder
        ? 'Location and Soil Type are required.'
        : 'Asset ID, Location, and Soil Type are required.')
      return
    }

    setIsSubmitting(true)
    setErrorMsg('')

    const payload = {
      assetId: form.assetId.trim(),
      location: form.location.trim(),
      projectId: form.projectId.trim() || null,
      soilType: form.soilType.trim(),
      bearingCapacity: form.bearingCapacity.trim(),
      soilResistivity: form.soilResistivity.trim(),
      floodRiskLevel: form.floodRiskLevel,
      drainageAdequacy: form.drainageAdequacy,
      highFloodLevel: form.highFloodLevel.trim(),
      transformerPlinthReq: form.transformerPlinthReq.trim(),
      poleFoundationAdvice: form.poleFoundationAdvice.trim(),
    }

    try {
      if (isSurveyorMode) {
        const saved = await saveFieldSurveyDraft(
          surveyAssignmentId,
          { soilFloodAssessment: payload },
          user,
        )
        setAssessments([{ ...payload, id: saved.id }])
        notify?.(`Flood and tree information saved to Firebase for survey ${saved.id}.`)
      } else if (editingItem && editingItem.id) {
        await updateSoilFloodAssessment(editingItem.id, payload, user)
        notify?.(`Soil & flood assessment ${editingItem.id} updated in Firebase.`)
      } else {
        const created = await createSoilFloodAssessment(editingItem ? { id: editingItem.id, ...payload } : payload, user)
        notify?.(`Soil & flood assessment ${created.id} saved to Firebase.`)
      }
      setModalOpen(false)
    } catch (err) {
      console.warn('[SoilAndFloodAssessmentView] Save error:', err)
      setErrorMsg(err.message || 'Unable to save assessment.')
      notify?.(`Save failed: ${err.message}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">GEOLOGICAL & HYDROLOGICAL CONDITIONS</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Soil & Flood Risk Assessment
          </h2>
          <p>Soil resistivity, swelling clay characteristics, 50-year High Flood Level (HFL), and plinth elevation design.</p>
        </div>
        <button className="primary-button" onClick={handleOpenCreate} disabled={isSurveyorMode && (!surveyAssignmentId || !surveyAssignment)}>
          <Plus size={16} /> {isSurveyorMode ? 'Record Flood & Tree Information' : 'New Soil & Flood Assessment'}
        </button>
      </div>

      {isSurveyorMode && !surveyAssignmentId && (
        <div className="detail-note" style={{ color: '#92400e', borderLeftColor: '#f59e0b' }}>
          Start a survey from an assigned work order before recording flood and tree information.
        </div>
      )}
      {isSurveyorMode && errorMsg && !modalOpen && (
        <div className="detail-note" style={{ color: '#92400e', borderLeftColor: '#f59e0b' }}>
          {errorMsg}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(460px, 1fr))', gap: '20px', marginTop: '16px' }}>
        {assessments.length === 0 ? (
          <div className="panel empty-state" style={{ padding: '40px', textAlign: 'center', gridColumn: '1 / -1' }}>
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>No soil and flood assessments have been recorded yet.</p>
          </div>
        ) : (
          assessments.map((data) => (
          <article key={data.id} className="panel" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
              <span className="eyebrow">{data.id} · GEOLOGICAL LOG</span>
              <button
                className="secondary-button"
                style={{ fontSize: '12px', padding: '4px 8px' }}
                title="Edit Assessment"
                onClick={() => handleOpenEdit(data)}
              >
                <Edit2 size={13} /> Edit
              </button>
            </div>
            <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '19px', margin: '4px 0 14px', color: 'var(--text-heading)' }}>
              {data.location}
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Target Asset</span>
                <b>{data.assetId}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Soil Strata Classification</span>
                <b>{data.soilType}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Safe Bearing Capacity</span>
                <b>{data.bearingCapacity}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Soil Resistivity (Earthing)</span>
                <b>{data.soilResistivity}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Seasonal Flood Risk</span>
                <span className={`status-pill ${data.floodRiskLevel?.includes('Moderate') ? 'amber' : data.floodRiskLevel?.includes('High') ? 'red' : 'green'}`}><i /> {data.floodRiskLevel}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>50-Year High Flood Level (HFL)</span>
                <b>{data.highFloodLevel}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Transformer Plinth Requirement</span>
                <b style={{ color: 'var(--forest)' }}>{data.transformerPlinthReq}</b>
              </div>
            </div>

            <div style={{ marginTop: '14px', padding: '12px', borderRadius: '8px', background: 'var(--surface-subtle)', fontSize: '13px', color: 'var(--text-muted)' }}>
              <b style={{ color: 'var(--text-main)', display: 'block', marginBottom: '4px' }}>Foundation Directive:</b>
              {data.poleFoundationAdvice}
            </div>
          </article>
        )))}
      </div>

      {modalOpen && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setModalOpen(false)}>
          <div className="portal-modal" role="dialog" aria-modal="true">
            <div className="modal-header">
              <div>
                <div className="eyebrow">{editingItem ? 'UPDATE ASSESSMENT' : 'NEW ASSESSMENT'}</div>
                <h2>{editingItem ? `Edit Assessment ${editingItem.id}` : 'Soil & Flood Assessment'}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setModalOpen(false)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-fields">
                <label className="form-field">
                  <span>{surveyAssignment?.complaintWorkOrder ? 'Linked Asset ID (optional)' : 'Target Asset ID'}</span>
                  <input
                    required={!surveyAssignment?.complaintWorkOrder}
                    disabled={Boolean(surveyAssignment?.complaintWorkOrder)}
                    value={form.assetId}
                    onChange={(e) => setForm({ ...form, assetId: e.target.value })}
                  />
                </label>
                <label className="form-field">
                  <span>Location / Zone</span>
                  <input required value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
                </label>
                <label className="form-field">
                  <span>Associated Project ID (Optional)</span>
                  <input value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })} placeholder="e.g. Project identifier" />
                </label>
                <label className="form-field">
                  <span>Soil Strata Classification</span>
                  <input required value={form.soilType} onChange={(e) => setForm({ ...form, soilType: e.target.value })} placeholder="e.g. Black Cotton Soil, Murrum" />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                  <label className="form-field">
                    <span>Safe Bearing Capacity</span>
                    <input required value={form.bearingCapacity} onChange={(e) => setForm({ ...form, bearingCapacity: e.target.value })} placeholder="e.g. 150 kN/m²" />
                  </label>
                  <label className="form-field">
                    <span>Soil Resistivity</span>
                    <input required value={form.soilResistivity} onChange={(e) => setForm({ ...form, soilResistivity: e.target.value })} placeholder="e.g. 22 Ω·m" />
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                  <label className="form-field">
                    <span>Seasonal Flood Risk</span>
                    <select value={form.floodRiskLevel} onChange={(e) => setForm({ ...form, floodRiskLevel: e.target.value })}>
                      <option value="Negligible">Negligible</option>
                      <option value="Low">Low</option>
                      <option value="Moderate">Moderate</option>
                      <option value="High">High</option>
                      <option value="Severe Flooding Zone">Severe Flooding Zone</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Drainage Adequacy</span>
                    <select value={form.drainageAdequacy} onChange={(e) => setForm({ ...form, drainageAdequacy: e.target.value })}>
                      <option value="Good">Good</option>
                      <option value="Marginal">Marginal</option>
                      <option value="Poor">Poor</option>
                    </select>
                  </label>
                </div>
                <label className="form-field">
                  <span>50-Year High Flood Level (HFL)</span>
                  <input value={form.highFloodLevel} onChange={(e) => setForm({ ...form, highFloodLevel: e.target.value })} placeholder="e.g. 542.4 m MSL" />
                </label>
                <label className="form-field">
                  <span>Transformer Plinth Requirement</span>
                  <input value={form.transformerPlinthReq} onChange={(e) => setForm({ ...form, transformerPlinthReq: e.target.value })} placeholder="e.g. +600mm above ground level" />
                </label>
                <label className="form-field">
                  <span>Foundation Engineering Advice</span>
                  <textarea rows={3} required value={form.poleFoundationAdvice} onChange={(e) => setForm({ ...form, poleFoundationAdvice: e.target.value })} />
                </label>
              </div>
              {errorMsg && (
                <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', margin: '0 0 16px' }}>
                  <b>Error:</b> {errorMsg}
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={isSubmitting}>
                  <Check size={16} /> {isSubmitting ? 'Saving…' : editingItem ? 'Save Changes' : 'Record Assessment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

// 5. Technical Remarks Register
export function TechnicalRemarksView({ notify }) {
  const { user } = useAuth()
  const [remarks, setRemarks] = useState([])
  const [newRemarkOpen, setNewRemarkOpen] = useState(false)
  const [editingRemark, setEditingRemark] = useState(null)
  const [remarkForm, setRemarkForm] = useState({
    assetId: '',
    category: 'Safety Violation & Hazard',
    text: '',
    priority: 'Critical',
    status: 'Immediate Action Needed',
    projectId: '',
  })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    return subscribeTechnicalRemarks(
      (data) => {
        setRemarks(data || [])
      },
      (err) => console.warn('[TechnicalRemarksView] Sync error:', err),
    )
  }, [])

  const handleOpenNew = () => {
    setEditingRemark(null)
    setRemarkForm({
      assetId: '',
      category: 'Safety Violation & Hazard',
      text: '',
      priority: 'Critical',
      status: 'Immediate Action Needed',
      projectId: '',
    })
    setErrorMsg('')
    setNewRemarkOpen(true)
  }

  const handleOpenEdit = (item) => {
    setEditingRemark(item)
    setRemarkForm({
      assetId: item.assetId || '',
      category: item.category || 'Safety Violation & Hazard',
      text: item.text || '',
      priority: item.priority || 'Critical',
      status: item.status || 'Immediate Action Needed',
      projectId: item.projectId || '',
    })
    setErrorMsg('')
    setNewRemarkOpen(true)
  }

  const handleAddRemark = async (e) => {
    e.preventDefault()
    if (!remarkForm.text.trim()) {
      setErrorMsg('Technical remark text is required.')
      return
    }

    setIsSubmitting(true)
    setErrorMsg('')

    const payload = {
      assetId: remarkForm.assetId.trim(),
      category: remarkForm.category,
      text: remarkForm.text.trim(),
      priority: remarkForm.priority,
      status: remarkForm.status,
      projectId: remarkForm.projectId.trim() || null,
    }

    try {
      if (editingRemark && editingRemark.id) {
        await updateTechnicalRemark(editingRemark.id, payload, user)
        notify?.(`Technical remark ${editingRemark.id} updated in Firebase.`)
      } else {
        const created = await createTechnicalRemark(editingRemark ? { id: editingRemark.id, ...payload } : payload, user)
        notify?.(`Technical remark ${created.id} officially registered in Firebase.`)
      }
      setNewRemarkOpen(false)
    } catch (err) {
      console.warn('[TechnicalRemarksView] Save error:', err)
      setErrorMsg(err.message || 'Unable to save technical remark.')
      notify?.(`Save failed: ${err.message}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div className="eyebrow">FORMAL DIRECTIVES REGISTER</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Engineering Technical Remarks
          </h2>
        </div>
        <button className="primary-button" onClick={handleOpenNew}>
          <Plus size={16} /> Add Formal Engineering Remark
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px' }}>
        {remarks.length === 0 ? (
          <div className="panel empty-state" style={{ padding: '40px', textAlign: 'center' }}>
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>No formal engineering remarks have been registered yet.</p>
          </div>
        ) : (
          remarks.map((item) => (
          <div key={item.id} className="panel" style={{ padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
              <div>
                <span className="eyebrow">{item.id} · {item.assetId} · {item.category}</span>
                <b style={{ display: 'block', fontSize: '14px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  By {item.author || item.authorName} · {item.date}
                </b>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span className={`status-pill ${item.priority === 'Critical' ? 'red' : item.priority === 'High' ? 'amber' : 'green'}`}>
                  <i /> {item.priority}
                </span>
                <button
                  className="secondary-button"
                  style={{ fontSize: '12px', padding: '4px 8px' }}
                  title="Edit / Resolve Remark"
                  onClick={() => handleOpenEdit(item)}
                >
                  <Edit2 size={13} /> Edit
                </button>
              </div>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: '14px', color: 'var(--text-main)', lineHeight: '1.5', background: 'var(--surface-subtle)', padding: '14px', borderRadius: '8px' }}>
              {item.text}
            </p>
          </div>
        )))}
      </div>

      {newRemarkOpen && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setNewRemarkOpen(false)}>
          <div className="portal-modal" role="dialog" aria-modal="true">
            <div className="modal-header">
              <div>
                <div className="eyebrow">{editingRemark ? 'UPDATE DIRECTIVE' : 'NEW DIRECTIVE'}</div>
                <h2>{editingRemark ? `Edit Engineering Remark ${editingRemark.id}` : 'Register Formal Engineering Remark'}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setNewRemarkOpen(false)}><X size={18} /></button>
            </div>
            <form onSubmit={handleAddRemark}>
              <div className="modal-fields">
                <label className="form-field">
                  <span>Target Asset ID</span>
                  <input required value={remarkForm.assetId} onChange={(e) => setRemarkForm({ ...remarkForm, assetId: e.target.value })} />
                </label>
                <label className="form-field">
                  <span>Directive Category</span>
                  <select value={remarkForm.category} onChange={(e) => setRemarkForm({ ...remarkForm, category: e.target.value })}>
                    <option value="Safety Violation & Hazard">Safety Violation & Hazard</option>
                    <option value="Safety Violation & Structural Hazard">Safety Violation & Structural Hazard</option>
                    <option value="Maintenance Directive">Maintenance Directive</option>
                    <option value="Clearance Notice">Clearance Notice</option>
                    <option value="Design Deviation Approval">Design Deviation Approval</option>
                    <option value="Overload & Thermal Stress">Overload & Thermal Stress</option>
                    <option value="Vegetation Hazard">Vegetation Hazard</option>
                  </select>
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                  <label className="form-field">
                    <span>Priority Severity</span>
                    <select value={remarkForm.priority} onChange={(e) => setRemarkForm({ ...remarkForm, priority: e.target.value })}>
                      <option value="Critical">Critical (Immediate Remediation)</option>
                      <option value="High">High (Within 7 Days)</option>
                      <option value="Medium">Medium (Routine Program)</option>
                      <option value="Low">Low (Informational)</option>
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Directive Status</span>
                    <select value={remarkForm.status} onChange={(e) => setRemarkForm({ ...remarkForm, status: e.target.value })}>
                      <option value="Immediate Action Needed">Immediate Action Needed</option>
                      <option value="Active Directive">Active Directive</option>
                      <option value="Under Investigation">Under Investigation</option>
                      <option value="Scheduled">Scheduled</option>
                      <option value="Under Coordination">Under Coordination</option>
                      <option value="Resolved">Resolved</option>
                      <option value="Dismissed">Dismissed</option>
                    </select>
                  </label>
                </div>
                <label className="form-field">
                  <span>Associated Project ID (Optional)</span>
                  <input value={remarkForm.projectId} onChange={(e) => setRemarkForm({ ...remarkForm, projectId: e.target.value })} placeholder="e.g. Project identifier" />
                </label>
                <label className="form-field">
                  <span>Technical Remark Text</span>
                  <textarea rows={4} required placeholder="Detail specific observations, safety clearances, and mandated repairs..." value={remarkForm.text} onChange={(e) => setRemarkForm({ ...remarkForm, text: e.target.value })} />
                </label>
              </div>
              {errorMsg && (
                <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', margin: '0 0 16px' }}>
                  <b>Error:</b> {errorMsg}
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setNewRemarkOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={isSubmitting}>
                  <Check size={16} /> {isSubmitting ? 'Saving…' : editingRemark ? 'Update Remark' : 'Save Remark'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

// 6. Approval History Timeline
export function ApprovalHistoryView() {
  const [approvals, setApprovals] = useState([])

  useEffect(() => {
    return subscribeApprovalHistory(
      (data) => {
        if (data && data.length > 0) {
          // 1. Self-deduplicate incoming RTDB approval events
          const rtdbMap = new Map()
          for (const item of data) {
            const canonicalId = (item.id || item.approvalId || '').trim()
            if (!canonicalId) continue
            if (!rtdbMap.has(canonicalId)) {
              rtdbMap.set(canonicalId, {
                id: canonicalId,
                date: item.date || 'Today',
                time: item.time || 'Now',
                reviewer: item.reviewer || item.reviewerName || 'System',
                target: item.target || item.targetId || 'Survey Review',
                outcome: item.outcome || item.status || 'Approved',
                remarks: item.remarks || '',
                badge: item.badge || item.outcome || 'Approved',
                createdAt: item.createdAt || Date.now(),
              })
            }
          }
          setApprovals(Array.from(rtdbMap.values()))
        } else {
          setApprovals([])
        }
      },
      (err) => console.warn('[ApprovalHistoryView] Sync error:', err),
    )
  }, [])

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">AUDIT & SIGN-OFF TIMELINE</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Engineering Approval & Sign-Off History
          </h2>
          <p>Chronological audit trail of verified field surveys, feasibility reviews, and project milestones.</p>
        </div>
      </div>

      {approvals.length === 0 ? (
        <div className="panel empty-state" style={{ padding: '40px', textAlign: 'center' }}>
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>No approval history available.</p>
        </div>
      ) : (
        <div className="timeline-list">
          {approvals.map((item) => (
            <div key={item.id} className="timeline-item">
              <div className="timeline-dot" />
              <div className="timeline-content">
                <div className="timeline-header">
                  <div className="timeline-header-info">
                    <div className="eyebrow timeline-target">
                      {item.id} · {item.target}
                    </div>
                    <div className="timeline-reviewer">
                      Reviewed by <b>{item.reviewer}</b>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span className={`status-pill ${item.badge === 'Approved' ? 'green' : item.badge === 'Conditional' || String(item.badge).includes('Conditions') ? 'amber' : 'red'}`}>
                      <i /> {item.badge}
                    </span>
                    <time>{item.date} at {item.time}</time>
                  </div>
                </div>
                <p>{item.remarks}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
