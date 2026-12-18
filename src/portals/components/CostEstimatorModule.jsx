import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { saveCostEstimate } from '../../services/firebase/rateCatalogueService.js'
import { subscribeFeasibility } from '../../services/firebase/feasibilityService.js'
import {
  buildDepartmentWorkflowEntityOptions,
  isCurrentSubmittedTechnicalAssessment,
} from '../../utils/departmentWorkflowUtils.js'
import { calculateAlternativeEstimate } from '../../utils/rateCatalogueUtils.js'
import {
  resolveDepartmentWorkflowRelationships,
  selectAssessmentsForSurvey,
} from '../../utils/departmentWorkflowRelationshipUtils.js'
import { getVerifiedField, selectRelatedFieldAssessments } from '../../utils/departmentFieldAssessmentUtils.js'
import useDepartmentFieldAssessments from './useDepartmentFieldAssessments.js'
import useDepartmentCostingData from './useDepartmentCostingData.js'

function displayInput(value) {
  if (value === undefined || value === null || value === '') return 'Not recorded'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function firstRecordedValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '')
}

function CostInput({ label, value }) {
  return (
    <div>
      <small style={{ display: 'block', color: 'var(--text-muted)' }}>{label}</small>
      <b style={{ fontSize: '14px', overflowWrap: 'anywhere' }}>{displayInput(value)}</b>
    </div>
  )
}

export default function CostEstimatorModule({
  assets = [],
  projects = [],
  assignments = [],
  surveys = [],
  surveysLoading = false,
  surveysError = null,
  assetsLoading = false,
  assetsError = null,
  projectsLoading = false,
  projectsError = null,
  assignmentsLoading = false,
  assignmentsError = null,
  departmentId = '',
  organizationId = '',
  user = null,
}) {
  const [selectedEntityKey, setSelectedEntityKey] = useState('')
  const [selectedSurveyId, setSelectedSurveyId] = useState('')
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('')
  const [feasibilityState, setFeasibilityState] = useState({
    scope: '',
    records: [],
    loading: true,
    error: '',
  })
  const fieldAssessments = useDepartmentFieldAssessments({ departmentId, organizationId })
  const costing = useDepartmentCostingData({ departmentId, organizationId, includeEstimates: true })
  const [savingEstimate, setSavingEstimate] = useState('')
  const [estimateError, setEstimateError] = useState('')
  const [estimateNotice, setEstimateNotice] = useState('')
  const feasibilityScope = `${organizationId}:${departmentId}`
  const feasibilityRecords = useMemo(
    () => feasibilityState.scope === feasibilityScope ? feasibilityState.records : [],
    [feasibilityScope, feasibilityState.records, feasibilityState.scope],
  )
  const entityOptions = useMemo(
    () => buildDepartmentWorkflowEntityOptions(assets, projects, departmentId, organizationId),
    [assets, departmentId, organizationId, projects],
  )
  const selectedEntity = entityOptions.find((option) => option.key === selectedEntityKey) || entityOptions[0] || null
  const relationships = useMemo(() => resolveDepartmentWorkflowRelationships({
    selectedEntity,
    assets,
    projects,
    assignments,
    surveys,
    assessments: feasibilityRecords,
    departmentId,
    organizationId,
  }), [
    selectedEntity,
    assets,
    projects,
    assignments,
    surveys,
    feasibilityRecords,
    departmentId,
    organizationId,
  ])
  const relatedSurveys = relationships.surveys
  const survey = relatedSurveys.find((record) => (
    String(record.databaseKey || record.id) === selectedSurveyId
  )) || relatedSurveys[0] || null
  const surveyLoadError = surveysError?.message || (typeof surveysError === 'string' ? surveysError : '')
  const assetLoadError = assetsError?.message || (typeof assetsError === 'string' ? assetsError : '')
  const projectLoadError = projectsError?.message || (typeof projectsError === 'string' ? projectsError : '')
  const feasibilityLoading = Boolean(departmentId && organizationId) && (
    feasibilityState.scope !== feasibilityScope || feasibilityState.loading
  )
  const feasibilityError = !departmentId || !organizationId
    ? 'An authenticated organization and department are required to load Engineer assessments.'
    : feasibilityState.scope === feasibilityScope
      ? feasibilityState.error
      : ''

  useEffect(() => {
    if (!departmentId || !organizationId) return undefined

    const scope = feasibilityScope
    return subscribeFeasibility(
      (records) => setFeasibilityState({ scope, records, loading: false, error: '' }),
      (error) => setFeasibilityState({
        scope,
        records: [],
        loading: false,
        error: error.message || 'Unable to load Engineer assessments.',
      }),
      { departmentId },
    )
  }, [departmentId, feasibilityScope, organizationId])

  const relatedAssessments = selectAssessmentsForSurvey(
    relationships.assessments,
    survey,
    relationships.assignments,
  )
  const selectedAssessment = relatedAssessments.find((assessment) => (
    String(assessment.databaseKey || assessment.id) === selectedAssessmentId
  ))
    || relatedAssessments.find((assessment) => ['submitted', 'approved'].includes(String(assessment.status || '').toLowerCase()))
    || relatedAssessments[0]
    || null
  const isEngineerVerified = isCurrentSubmittedTechnicalAssessment(selectedAssessment, survey)
  const assessmentStatus = String(selectedAssessment?.status || '').trim().toLowerCase()
  const sourceSurveyUpdatedAt = Number(survey?.updatedAt || survey?.submittedAt || 0)
  const sourceAssessmentUpdatedAt = Number(selectedAssessment?.updatedAt || 0)
  const road = { ...(survey?.roadDetails || {}), ...(survey?.streetDetails || {}) }
  const ground = survey?.soilFloodAssessment || {}
  const selectedProject = relationships.selectedProject
  const selectedAsset = relationships.selectedAsset
  const relatedSiteIds = relationships.relatedSiteIds
  const relatedSoilFloodAssessments = selectRelatedFieldAssessments(fieldAssessments.soilFloodAssessments, relatedSiteIds)
  const relatedUtilityAssessments = selectRelatedFieldAssessments(fieldAssessments.utilityAssessments, relatedSiteIds)
  const estimateOptions = isEngineerVerified && Array.isArray(selectedAssessment?.alternatives)
    ? selectedAssessment.alternatives.map((alternative) => ({
        alternative,
        calculation: calculateAlternativeEstimate(
          alternative,
          costing.approvedRates,
          selectedAssessment.validatedQuantities || [],
          costing.taxConfig,
        ),
      }))
    : []
  const savedEstimates = costing.estimates.filter((estimate) => (
    (selectedAssessment && estimate.assessmentId === (selectedAssessment.id || selectedAssessment.databaseKey))
    || (survey && estimate.surveyId === (survey.id || survey.databaseKey))
  ))

  const saveEstimate = async (option, status) => {
    if (!user || !departmentId || !organizationId || !option?.calculation?.lines?.length) return
    const optionId = option.alternative.id
    setSavingEstimate(`${optionId}:${status}`)
    setEstimateError('')
    setEstimateNotice('')
    try {
      const saved = await saveCostEstimate(user, {
        departmentId,
        organizationId,
        status,
        projectId: selectedProject?.projectId || selectedProject?.id || '',
        assetId: selectedAsset?.assetId || selectedAsset?.id || survey?.assetId || '',
        surveyId: survey?.id || survey?.databaseKey || '',
        assignmentId: survey?.assignmentId || '',
        assessmentId: selectedAssessment?.id || selectedAssessment?.databaseKey || '',
        alternativeId: option.alternative.id,
        sourceSurveyUpdatedAt,
        sourceAssessmentUpdatedAt,
        calculation: option.calculation,
        taxConfig: costing.taxConfig,
      })
      setEstimateNotice(`${status} estimate ${saved.id} saved with a snapshot of its approved rates and validated quantities.`)
    } catch (error) {
      setEstimateError(error?.message || 'Unable to save the cost estimate.')
    } finally {
      setSavingEstimate('')
    }
  }
  const routeLength = firstRecordedValue(
    survey?.routeLengthKm,
    survey?.measurements?.routeLengthKm,
    road.routeLengthKm,
    road.lengthKm,
  )

  return (
    <div className="dashboard-stack">
      <section className="panel" style={{ padding: '24px' }}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">LIVE SURVEY INPUTS</div>
            <h2>Engineering Cost & BOQ Estimator</h2>
            <p>Recorded quantities and technical inputs are joined by project, asset, survey, and assessment IDs.</p>
          </div>
        </div>
        {(assetsLoading || projectsLoading) && <p role="status">Loading organization-scoped projects and assets…</p>}
        {!assetsLoading && !projectsLoading && (assetLoadError || projectLoadError) && (
          <p role="alert" style={{ color: '#b91c1c' }}>{assetLoadError || projectLoadError}</p>
        )}
        {!assetsLoading && !projectsLoading && !assetLoadError && !projectLoadError && entityOptions.length === 0 && (
          <p role="status">No project or infrastructure asset is available for this department.</p>
        )}
        {entityOptions.length > 0 && (
          <label className="form-field" style={{ display: 'block', maxWidth: '650px', marginTop: '16px' }}>
            <span>Select project or infrastructure asset</span>
            <select value={selectedEntity?.key || ''} onChange={(event) => {
              setSelectedEntityKey(event.target.value)
              setSelectedSurveyId('')
              setSelectedAssessmentId('')
            }}>
              {entityOptions.map((option) => <option key={option.key} value={option.key}>{option.kind} · {option.label}</option>)}
            </select>
          </label>
        )}

        {surveysLoading && <p role="status">Loading organization-scoped submitted survey findings…</p>}
        {!surveysLoading && surveyLoadError && <p role="alert" style={{ color: '#b91c1c' }}>{surveyLoadError}</p>}
        {!surveysLoading && !surveyLoadError && !organizationId && (
          <p role="alert" style={{ color: '#b91c1c' }}>The authenticated organization could not be resolved.</p>
        )}
        {!surveysLoading && !surveyLoadError && selectedEntity && relatedSurveys.length === 0 && assignmentsLoading && (
          <p role="status">Loading assignment relationships to resolve submitted surveys…</p>
        )}
        {!surveysLoading && !surveyLoadError && selectedEntity && relatedSurveys.length === 0 && !assignmentsLoading && assignmentsError && (
          <p role="alert" style={{ color: '#b91c1c' }}>
            Unable to verify project, asset, and survey relationships: {assignmentsError.message || String(assignmentsError)}
          </p>
        )}
        {!surveysLoading && !surveyLoadError && selectedEntity && relatedSurveys.length === 0 && !assignmentsLoading && !assignmentsError && (
          <p role="status">No submitted survey is linked to the selected {selectedEntity.kind.toLowerCase()} through its saved project, asset, or assignment IDs.</p>
        )}

        {relatedSurveys.length > 0 && (
          <label className="form-field" style={{ display: 'block', maxWidth: '650px', marginTop: '16px' }}>
            <span>Submitted survey / asset</span>
            <select value={survey?.databaseKey || survey?.id || ''} onChange={(event) => {
              setSelectedSurveyId(event.target.value)
              setSelectedAssessmentId('')
            }}>
              {relatedSurveys.map((record) => (
              <option key={record.databaseKey || record.id} value={record.databaseKey || record.id}>
                  {record.id} · {record.assetId || 'Asset not recorded'} · {record.area || record.location || 'Location not recorded'}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>

      {selectedEntity && (
        <section className="panel" style={{ padding: '22px' }}>
          <h3 style={{ marginTop: 0 }}>Saved technical and site inputs</h3>
          {fieldAssessments.loading && <p role="status">Loading department-scoped site assessments…</p>}
          {!fieldAssessments.loading && fieldAssessments.error && <p role="alert" style={{ color: '#b91c1c' }}>{fieldAssessments.error}</p>}
          {!fieldAssessments.loading && !fieldAssessments.error && !relatedSoilFloodAssessments.length && !relatedUtilityAssessments.length && (
            <p role="status">No separately saved soil/flood or underground utility assessment is linked to this project or asset.</p>
          )}
          <div className="form-grid">
            {relatedSoilFloodAssessments.map((record) => (
              <div key={`soil-${record.id}`}>
                <b>{record.id} · Soil &amp; Flood Assessment</b>
                <CostInput label="Soil type" value={record.soilType} />
                <CostInput label="Bearing capacity" value={record.bearingCapacity} />
                <CostInput label="Soil resistivity" value={getVerifiedField(record, 'soilResistivity')} />
                <CostInput label="Flood risk" value={getVerifiedField(record, 'floodRiskLevel')} />
                <CostInput label="Drainage adequacy" value={getVerifiedField(record, 'drainageAdequacy')} />
                <CostInput label="Foundation advice" value={getVerifiedField(record, 'poleFoundationAdvice')} />
              </div>
            ))}
            {relatedUtilityAssessments.map((record) => (
              <div key={`utility-${record.id}`}>
                <b>{record.id} · Underground Utility Assessment</b>
                <CostInput label="Conflict risk" value={getVerifiedField(record, 'overallConflictRisk')} />
                <CostInput label="Trial pit survey" value={getVerifiedField(record, 'trialPitSurveyDone')} />
                <CostInput label="GPR completed" value={getVerifiedField(record, 'gprRadarCompleted')} />
                <CostInput label="Engineer recommendation" value={getVerifiedField(record, 'recommendation')} />
              </div>
            ))}
          </div>
        </section>
      )}

      {survey && (
        <div className="cost-estimator-layout">
          <section className="panel" style={{ padding: '24px' }}>
            <h3 style={{ marginTop: 0 }}>Estimation Inputs</h3>
            <div className="form-grid">
              <CostInput label="Project ID" value={selectedProject?.projectId || selectedProject?.id} />
              <CostInput label="Project name" value={selectedProject?.name || selectedProject?.projectName} />
              <CostInput label="Infrastructure asset name" value={selectedAsset?.name} />
              <CostInput label="Survey ID" value={survey.id} />
              <CostInput label="Asset ID" value={survey.assetId} />
              <CostInput label="Survey route length (km)" value={routeLength} />
              <CostInput label="Surveyed road width" value={road.width || road.roadWidth} />
              <CostInput label="Road classification" value={getVerifiedField(road, 'roadType') || road.roadClassification} />
              <CostInput label="Road / surface condition" value={getVerifiedField(road, 'roadCondition') || getVerifiedField(road, 'surfaceCondition')} />
              <CostInput label="Underground utility conflict" value={getVerifiedField(survey.undergroundUtilities, 'overallConflictRisk')} />
              <CostInput label="Surveyed soil type" value={ground.soilType} />
            </div>

            <div style={{ borderTop: '1px solid var(--border-line)', marginTop: '20px', paddingTop: '16px' }}>
              <h3 style={{ marginTop: 0 }}>Engineer Technical Requirements</h3>
              {feasibilityLoading && <p role="status">Loading Engineer assessments…</p>}
              {!feasibilityLoading && feasibilityError && <p role="alert" style={{ color: '#b91c1c' }}>{feasibilityError}</p>}
              {!feasibilityLoading && !feasibilityError && relatedAssessments.length === 0 && (
                <p role="status" style={{ color: '#92400e' }}>
                  <AlertTriangle size={15} style={{ verticalAlign: 'text-bottom' }} /> Pending verification: no matching Engineer assessment is recorded for this asset.
                </p>
              )}
              {relatedAssessments.length > 0 && (
                <>
                  {relatedAssessments.length > 1 && (
                    <label className="form-field" style={{ display: 'block', marginBottom: '14px' }}>
                      <span>Select Engineer assessment</span>
                      <select value={selectedAssessment?.databaseKey || selectedAssessment?.id || ''} onChange={(event) => setSelectedAssessmentId(event.target.value)}>
                        {relatedAssessments.map((assessment) => (
                          <option key={assessment.databaseKey || assessment.id} value={assessment.databaseKey || assessment.id}>
                            {assessment.id} · {assessment.status || 'Status not recorded'} · {assessment.proposedSolution || 'Solution not recorded'}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span className={`status-pill ${isEngineerVerified ? 'green' : 'amber'}`}>
                    <i /> {assessmentStatus === 'submitted'
                      ? 'Technical Assessment Submitted · Engineer-verified requirements'
                      : assessmentStatus === 'approved'
                        ? 'Engineer-verified requirements'
                        : assessmentStatus === 'draft'
                          ? 'Draft · Not used as verified requirements'
                          : 'Technical Assessment Pending'}
                  </span>
                  <div className="form-grid" style={{ marginTop: '14px' }}>
                    <CostInput label="Recommended solution" value={selectedAssessment.recommendedSolution || selectedAssessment.proposedSolution} />
                    <CostInput label="Technically suitable alternatives" value={selectedAssessment.technicallySuitableAlternatives || selectedAssessment.suitableAlternatives} />
                    <CostInput label="Recommendation justification" value={selectedAssessment.recommendationReason} />
                    <CostInput label="Safety and installation considerations" value={selectedAssessment.safetyInstallationConsiderations} />
                    <CostInput label="Feasibility verdict" value={selectedAssessment.verdict} />
                    <CostInput label="Right of Way availability" value={selectedAssessment.rowAvailability} />
                    <CostInput label="Engineer feeder length (km)" value={selectedAssessment.feederLength} />
                    <CostInput label="Right of Way available (m)" value={selectedAssessment.rowAvailable} />
                    <CostInput label="Right of Way required (m)" value={selectedAssessment.rowRequired} />
                    <CostInput label="Soil bearing capacity" value={selectedAssessment.soilBearingCapacity} />
                    <CostInput label="Voltage drop assessment" value={selectedAssessment.voltageDropAssessment || selectedAssessment.voltageDropEst} />
                    <CostInput label="Underground utility conflicts" value={selectedAssessment.undergroundUtilityConflicts} />
                    <CostInput label="Installation feasibility" value={selectedAssessment.installationFeasibility} />
                    <CostInput label="Technical limitations" value={selectedAssessment.technicalLimitations} />
                    <CostInput label="Utility congestion" value={selectedAssessment.utilityCongestionIndex} />
                    <CostInput label="Technical remarks" value={selectedAssessment.technicalRemarks || selectedAssessment.mitigationNotes || selectedAssessment.notes} />
                  </div>
                </>
              )}
            </div>
          </section>

          <aside className="cost-summary-card">
            <span className="eyebrow">ESTIMATE STATUS</span>
            <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '20px', margin: '4px 0 14px', color: 'var(--text-heading)' }}>
              {estimateOptions.length ? 'Alternative BOQ estimates' : 'Cost calculation unavailable'}
            </h2>
            <p style={{ fontSize: '14px', lineHeight: 1.55, color: 'var(--text-muted)' }}>
              Estimates use Engineer-validated quantities and currently effective approved Department rates only. Missing rates or measurements remain unresolved; estimates are not final quotations.
            </p>
            {!isEngineerVerified && (
              <p role="status" style={{ color: '#92400e', fontSize: '13px' }}>
                Engineer verification is pending. Verified technical requirements are not yet available for costing.
              </p>
            )}
            {costing.loading && <p role="status">Loading approved rate catalogue, tax configuration, and saved estimates…</p>}
            {!costing.loading && costing.error && <p role="alert" style={{ color: '#b91c1c' }}>{costing.error}</p>}
            {!costing.loading && !costing.error && costing.approvedRates.length === 0 && (
              <p role="status">No effective approved Department catalogue rates are available. Estimates will identify missing rate codes without substituting prices.</p>
            )}
            {estimateError && <p role="alert" style={{ color: '#b91c1c' }}>{estimateError}</p>}
            {estimateNotice && <p role="status">{estimateNotice}</p>}
            <div className="detail-note" style={{ marginTop: '16px' }}>
              Rates are selected by catalogue item code and snapshot with their version IDs. Totals remain unavailable until each line and the existing tax configuration are complete.
            </div>
          </aside>
        </div>
      )}
      {survey && isEngineerVerified && (
        <section className="panel" style={{ padding: '22px' }}>
          <h3 style={{ marginTop: 0 }}>Rate-backed alternative estimates</h3>
          {estimateOptions.length === 0 && (
            <p role="status">The submitted assessment has no structured alternative BOQ requirements. No quantity or rate has been inferred.</p>
          )}
          {estimateOptions.map(({ alternative, calculation }) => (
            <article key={alternative.id} style={{ borderTop: '1px solid var(--border-line)', padding: '16px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                <div>
                  <h4 style={{ margin: 0 }}>{alternative.name || 'Unnamed alternative'}{alternative.id === selectedAssessment.recommendedAlternativeId ? ' · Engineer recommendation' : ''}</h4>
                  <p style={{ margin: '5px 0', color: 'var(--text-muted)' }}>{alternative.justification || 'Option-specific justification not provided.'}</p>
                </div>
                <div>
                  <b>{calculation.finalTotal === null ? 'Total unavailable' : `${calculation.currency} ${calculation.finalTotal.toFixed(2)}`}</b>
                  <small style={{ display: 'block' }}>{calculation.isComplete ? 'Estimated total including configured tax' : 'Incomplete estimate · not a quotation'}</small>
                  <small style={{ display: 'block' }}>
                    Material: {calculation.lines.some((line) => line.rateType === 'Material') ? `${calculation.currency || ''} ${calculation.materialSubtotal.toFixed(2)}` : 'No line recorded'} · Labour: {calculation.lines.some((line) => line.rateType === 'Labour') ? `${calculation.currency || ''} ${calculation.labourSubtotal.toFixed(2)}` : 'No line recorded'} · Other: {calculation.lines.some((line) => line.rateType === 'Other') ? `${calculation.currency || ''} ${calculation.otherChargesSubtotal.toFixed(2)}` : 'No line recorded'}
                  </small>
                  <small style={{ display: 'block' }}>
                    Pre-tax: {calculation.preTaxSubtotal === null ? 'Incomplete' : `${calculation.currency} ${calculation.preTaxSubtotal.toFixed(2)}`} · Tax: {calculation.taxRateBps === null ? 'Not configured' : `${(calculation.taxRateBps / 100).toFixed(2)}%`} · Tax amount: {calculation.taxAmount === null ? 'Unavailable' : `${calculation.currency} ${calculation.taxAmount.toFixed(2)}`}
                  </small>
                </div>
              </div>
              {calculation.lines.length === 0 ? (
                <p role="status">No material, labour, or other quantity lines were recorded for this alternative.</p>
              ) : (
                <div className="table-scroll" style={{ marginTop: '10px' }}>
                  <table>
                    <thead><tr><th>Catalogue item</th><th>Type</th><th>Quantity</th><th>Approved rate</th><th>Subtotal</th><th>Source / status</th></tr></thead>
                    <tbody>{calculation.lines.map((line, index) => (
                      <tr key={`${line.itemCode}-${line.quantityId}-${index}`}>
                        <td>{line.description}<br /><small>{line.itemCode}</small></td>
                        <td>{line.rateType}</td>
                        <td>{line.quantity === null ? 'Not validated' : `${line.quantity} ${line.unit}`}</td>
                        <td>{line.unitRate === null ? 'Not available' : `${line.currency} ${line.unitRate} / ${line.unit}`}</td>
                        <td>{line.amount === null ? 'Not calculated' : `${line.currency} ${line.amount.toFixed(2)}`}</td>
                        <td>{line.issue || `Approved catalogue · version ${line.rateVersionId || 'unrecorded'}; survey ${line.quantitySourceId}, ${line.quantitySourcePath}`}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
                <button type="button" className="secondary-button" disabled={savingEstimate !== '' || costing.loading || !calculation.lines.length} onClick={() => saveEstimate({ alternative, calculation }, 'Draft')}>
                  {savingEstimate === `${alternative.id}:Draft` ? 'Saving…' : 'Save estimate draft'}
                </button>
                <button type="button" className="primary-button" disabled={savingEstimate !== '' || costing.loading || !calculation.canFinalize} onClick={() => saveEstimate({ alternative, calculation }, 'Finalized')}>
                  {savingEstimate === `${alternative.id}:Finalized` ? 'Finalizing…' : 'Finalize estimate'}
                </button>
              </div>
            </article>
          ))}
          <h4>Saved estimate snapshots</h4>
          {costing.loading && <p role="status">Loading previously saved estimates…</p>}
          {!costing.loading && !costing.error && savedEstimates.length === 0 && <p role="status">No saved estimate is linked to this assessment or survey.</p>}
          {savedEstimates.map((estimate) => (
            <p key={estimate.id}>
              {estimate.id} · {estimate.status}
              {Number(estimate.sourceSurveyUpdatedAt) !== sourceSurveyUpdatedAt
                || Number(estimate.sourceAssessmentUpdatedAt) !== sourceAssessmentUpdatedAt
                ? ' · Outdated — reassessment required'
                : ''}
              {' · '}{estimate.generatedAt ? new Date(estimate.generatedAt).toLocaleString() : 'Date not recorded'}
              {' · '}{estimate.totals?.finalTotal == null ? 'Total incomplete' : `${estimate.currency} ${estimate.totals.finalTotal}`}
            </p>
          ))}
        </section>
      )}
      {!survey && selectedEntity && (
        <section className="panel" style={{ padding: '24px' }}>
          <h3 style={{ marginTop: 0 }}>Recorded cost inputs</h3>
          {(surveysLoading || assignmentsLoading) && (
            <p role="status">Loading survey and assignment relationships; missing survey data cannot yet be confirmed.</p>
          )}
          {!surveysLoading && !assignmentsLoading && (surveyLoadError || assignmentsError) && (
            <p role="alert" style={{ color: '#b91c1c' }}>
              Unable to verify the survey relationship: {surveyLoadError || assignmentsError.message || String(assignmentsError)}
            </p>
          )}
          {!surveysLoading && !assignmentsLoading && !surveyLoadError && !assignmentsError && relatedAssessments.length > 0 && (
            <p role="status">A related Engineer assessment is available, but no submitted survey is linked to this selection; survey quantities are unavailable.</p>
          )}
          {!surveysLoading && !assignmentsLoading && !surveyLoadError && !assignmentsError && relatedAssessments.length === 0 && (
            <p role="status">No submitted survey is linked to this selection, so no project quantities are available to review.</p>
          )}
          {feasibilityLoading && <p role="status">Loading related Engineer assessments…</p>}
          {!feasibilityLoading && feasibilityError && <p role="alert" style={{ color: '#b91c1c' }}>{feasibilityError}</p>}
          <div className="form-grid">
            <CostInput label="Project ID" value={selectedProject?.projectId || selectedProject?.id || relationships.selectedProjectId} />
            <CostInput label="Project name" value={selectedProject?.name || selectedProject?.projectName} />
            <CostInput label="Infrastructure asset ID" value={selectedAsset?.assetId || selectedAsset?.id || relationships.selectedAssetId} />
            <CostInput label="Infrastructure asset name" value={selectedAsset?.name} />
          </div>
          {selectedAssessment && (
            <>
              <h4>Engineer technical assessment · {selectedAssessment.id || selectedAssessment.databaseKey}</h4>
              <div className="form-grid">
                <CostInput label="Assessment status" value={selectedAssessment.status} />
                <CostInput label="Technical verdict" value={selectedAssessment.verdict} />
                <CostInput label="Recommended solution" value={selectedAssessment.recommendedSolution || selectedAssessment.proposedSolution} />
                <CostInput label="Suitable alternatives" value={selectedAssessment.technicallySuitableAlternatives || selectedAssessment.suitableAlternatives || selectedAssessment.alternatives} />
                <CostInput label="Recommendation justification" value={selectedAssessment.recommendationReason} />
                <CostInput label="Safety and installation considerations" value={selectedAssessment.safetyInstallationConsiderations} />
                <CostInput label="Right of Way availability" value={selectedAssessment.rowAvailability} />
                <CostInput label="Engineer feeder length (km)" value={selectedAssessment.feederLength} />
                <CostInput label="Right of Way available (m)" value={selectedAssessment.rowAvailable} />
                <CostInput label="Right of Way required (m)" value={selectedAssessment.rowRequired} />
                <CostInput label="Soil bearing capacity" value={selectedAssessment.soilBearingCapacity} />
                <CostInput label="Voltage drop assessment" value={selectedAssessment.voltageDropAssessment || selectedAssessment.voltageDropEst} />
                <CostInput label="Underground utility conflicts" value={selectedAssessment.undergroundUtilityConflicts} />
                <CostInput label="Installation feasibility" value={selectedAssessment.installationFeasibility} />
                <CostInput label="Technical limitations" value={selectedAssessment.technicalLimitations} />
                <CostInput label="Utility congestion" value={selectedAssessment.utilityCongestionIndex} />
                <CostInput label="Technical remarks" value={selectedAssessment.technicalRemarks || selectedAssessment.mitigationNotes || selectedAssessment.notes} />
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
