import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
} from 'lucide-react'
import { subscribeFeasibility } from '../../services/firebase/feasibilityService.js'
import { summarizeSurveyReport } from '../../utils/surveyReportUtils.js'
import {
  buildDepartmentWorkflowEntityOptions,
  isCurrentSubmittedTechnicalAssessment,
} from '../../utils/departmentWorkflowUtils.js'
import {
  resolveDepartmentWorkflowRelationships,
  selectAssessmentsForSurvey,
} from '../../utils/departmentWorkflowRelationshipUtils.js'
import { getAssessmentSolutionComparisons } from '../../utils/technicalComparisonUtils.js'
import { calculateAlternativeEstimate } from '../../utils/rateCatalogueUtils.js'
import { getVerifiedField, selectRelatedFieldAssessments } from '../../utils/departmentFieldAssessmentUtils.js'
import useDepartmentFieldAssessments from './useDepartmentFieldAssessments.js'
import useDepartmentCostingData from './useDepartmentCostingData.js'

function displayRecordValue(value) {
  if (value === undefined || value === null || value === '') return 'Not recorded'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.length ? value.map(displayRecordValue).join(', ') : 'Not recorded'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function DepartmentDataComparator({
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
  const costing = useDepartmentCostingData({ departmentId, organizationId })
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
  const selectedSurvey = relatedSurveys.find((survey) => (
    String(survey.databaseKey || survey.id) === selectedSurveyId
  )) || relatedSurveys[0] || null
  const relatedAssessments = selectAssessmentsForSurvey(
    relationships.assessments,
    selectedSurvey,
    relationships.assignments,
  )
  const selectedAssessment = relatedAssessments.find((assessment) => (
    String(assessment.databaseKey || assessment.id) === selectedAssessmentId
  )) || relatedAssessments[0] || null
  const assessmentSubmitted = isCurrentSubmittedTechnicalAssessment(selectedAssessment, selectedSurvey)
  const solutionComparisons = assessmentSubmitted ? getAssessmentSolutionComparisons(selectedAssessment) : []
  const comparisonEstimates = assessmentSubmitted && Array.isArray(selectedAssessment?.alternatives)
    ? selectedAssessment.alternatives.map((alternative) => ({
        alternativeId: alternative.id,
        calculation: calculateAlternativeEstimate(
          alternative,
          costing.approvedRates,
          selectedAssessment.validatedQuantities || [],
          costing.taxConfig,
        ),
      }))
    : []
  const selectedProject = relationships.selectedProject
  const selectedAsset = relationships.selectedAsset
  const relatedSiteIds = relationships.relatedSiteIds
  const relatedSoilFloodAssessments = selectRelatedFieldAssessments(fieldAssessments.soilFloodAssessments, relatedSiteIds)
  const relatedUtilityAssessments = selectRelatedFieldAssessments(fieldAssessments.utilityAssessments, relatedSiteIds)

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

  const surveySummary = selectedSurvey ? summarizeSurveyReport(selectedSurvey) : null
  const surveyError = !organizationId
    ? 'The authenticated organization could not be resolved.'
    : surveyLoadError

  return (
    <div className="dashboard-stack">
      <section className="panel" style={{ padding: '24px' }}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">DEPARTMENT FINDINGS & ENGINEERING REVIEW</div>
            <h2>Project and Asset Solution Comparison</h2>
            <p>Compare only options recorded in the Engineer’s assessment; missing option data stays unavailable.</p>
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
          <label className="form-field" style={{ display: 'block', maxWidth: '650px', margin: '18px 0' }}>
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
        {selectedEntity && (
          <div className="form-grid" style={{ marginBottom: '18px' }}>
            <div><small>Asset</small><b style={{ display: 'block' }}>{selectedAsset?.assetId || selectedAsset?.id || relationships.selectedAssetId || (selectedEntity.kind === 'Asset' ? selectedEntity.id : 'Not linked')}</b><span>{selectedAsset?.name || 'Not recorded'}</span></div>
            <div><small>Project</small><b style={{ display: 'block' }}>{selectedProject?.projectId || selectedProject?.id || relationships.selectedProjectId || (selectedEntity.kind === 'Project' ? selectedEntity.id : 'Not linked')}</b><span>{selectedProject?.name || selectedProject?.projectName || 'Not recorded'}</span></div>
          </div>
        )}
        {surveysLoading && <p role="status">Loading organization-scoped submitted survey findings…</p>}
        {!surveysLoading && surveyError && <p role="alert" style={{ color: '#b91c1c' }}>{surveyError}</p>}
        {!surveysLoading && !surveyError && selectedEntity && relatedSurveys.length === 0 && assignmentsLoading && (
          <p role="status">Loading assignment relationships to resolve submitted surveys…</p>
        )}
        {!surveysLoading && !surveyError && selectedEntity && relatedSurveys.length === 0 && !assignmentsLoading && assignmentsError && (
          <p role="alert" style={{ color: '#b91c1c' }}>
            Unable to verify project, asset, and survey relationships: {assignmentsError.message || String(assignmentsError)}
          </p>
        )}
        {!surveysLoading && !surveyError && selectedEntity && relatedSurveys.length === 0 && !assignmentsLoading && !assignmentsError && (
          <p role="status">No submitted survey is linked to the selected {selectedEntity.kind.toLowerCase()} through its saved project, asset, or assignment IDs.</p>
        )}
        {relatedSurveys.length > 0 && (
          <>
            <label className="form-field" style={{ display: 'block', maxWidth: '600px', margin: '18px 0' }}>
              <span>Select linked submitted survey</span>
              <select value={selectedSurvey?.databaseKey || selectedSurvey?.id || ''} onChange={(event) => {
                setSelectedSurveyId(event.target.value)
                setSelectedAssessmentId('')
              }}>
                {relatedSurveys.map((survey) => (
                  <option key={survey.databaseKey || survey.id} value={survey.databaseKey || survey.id}>
                    {survey.id} · {survey.assetId || 'Asset not recorded'} · {survey.status || 'Status not recorded'}
                  </option>
                ))}
              </select>
            </label>

            {selectedSurvey && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
                <section style={{ border: '1px solid var(--border-line)', borderRadius: '10px', padding: '18px' }}>
                  <div className="eyebrow">FIELD SURVEYOR FINDINGS · {selectedSurvey.id}</div>
                  <div style={{ display: 'grid', gap: '12px', marginTop: '14px' }}>
                    {[
                      ['Survey status', selectedSurvey.status],
                      ['GPS coordinates', selectedSurvey.coordinates],
                      ['GPS accuracy', selectedSurvey.gpsAccuracy],
                      ['Road and street', surveySummary.roadDetails],
                      ['Underground utilities', surveySummary.undergroundUtilities],
                      ['Soil, flood, and tree observations', surveySummary.groundFloodTree],
                      ['Surveyor remarks', surveySummary.surveyorRemarks],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <small style={{ display: 'block', color: 'var(--text-muted)' }}>{label}</small>
                        <b style={{ fontSize: '13px', overflowWrap: 'anywhere' }}>{displayRecordValue(value)}</b>
                      </div>
                    ))}
                  </div>
                </section>

                <section style={{ border: '1px solid var(--border-line)', borderRadius: '10px', padding: '18px' }}>
                  <div className="eyebrow">ENGINEER TECHNICAL ASSESSMENT</div>
                  {feasibilityLoading && <p role="status">Loading Engineer assessments…</p>}
                  {!feasibilityLoading && feasibilityError && <p role="alert" style={{ color: '#b91c1c' }}>{feasibilityError}</p>}
                  {!feasibilityLoading && !feasibilityError && relatedAssessments.length === 0 && (
                    <p role="status" style={{ color: '#92400e' }}>
                      <AlertTriangle size={15} style={{ verticalAlign: 'text-bottom' }} /> Insufficient data: no matching Engineer assessment is recorded.
                    </p>
                  )}
                  {relatedAssessments.length > 1 && (
                    <label className="form-field" style={{ display: 'block', marginTop: '14px' }}>
                      <span>Select saved assessment</span>
                      <select value={selectedAssessment?.databaseKey || selectedAssessment?.id || ''} onChange={(event) => setSelectedAssessmentId(event.target.value)}>
                        {relatedAssessments.map((assessment) => (
                          <option key={assessment.databaseKey || assessment.id} value={assessment.databaseKey || assessment.id}>{assessment.id || assessment.databaseKey} · {assessment.status || 'Status not recorded'}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {selectedAssessment && (
                    <div style={{ display: 'grid', gap: '10px', marginTop: '14px' }}>
                      {[
                        ['Assessment status', selectedAssessment.status],
                        ['Overall technical verdict', selectedAssessment.verdict],
                        ['Recommendation', selectedAssessment.recommendedSolution || selectedAssessment.proposedSolution],
                        ['Recommendation justification', selectedAssessment.recommendationReason],
                        ['Safety and installation findings', selectedAssessment.safetyInstallationConsiderations],
                        ['Assessment date', selectedAssessment.submittedAt || selectedAssessment.updatedAt],
                      ].map(([label, value]) => <div key={label}><small>{label}</small><b style={{ display: 'block', fontSize: '13px', overflowWrap: 'anywhere' }}>{displayRecordValue(value)}</b></div>)}
                    </div>
                  )}
                  {!feasibilityLoading && !feasibilityError && relatedAssessments.length > 0 && (
                    <p style={{ color: 'var(--text-muted)', fontSize: '12px', marginBottom: 0 }}>
                      Records are matched by saved survey, project, or asset references; identifiers are not treated as interchangeable.
                    </p>
                  )}
                </section>
              </div>
            )}
          </>
        )}
        {!selectedSurvey && selectedEntity && (
          <section style={{ borderTop: '1px solid var(--border-line)', marginTop: '18px', paddingTop: '18px' }}>
            <div className="eyebrow">ENGINEER TECHNICAL ASSESSMENT</div>
            {feasibilityLoading && <p role="status">Loading Engineer assessments…</p>}
            {!feasibilityLoading && feasibilityError && <p role="alert" style={{ color: '#b91c1c' }}>{feasibilityError}</p>}
            {costing.loading && <p role="status">Loading effective approved Department rates and tax configuration…</p>}
            {!costing.loading && costing.error && <p role="alert" style={{ color: '#b91c1c' }}>{costing.error}</p>}
            {!feasibilityLoading && !feasibilityError && !relatedAssessments.length && (
              <p role="status">No matching Engineer assessment is recorded for this project or asset.</p>
            )}
            {relatedAssessments.length > 1 && (
              <label className="form-field" style={{ display: 'block', marginTop: '14px' }}>
                <span>Select saved assessment</span>
                <select value={selectedAssessment?.databaseKey || selectedAssessment?.id || ''} onChange={(event) => setSelectedAssessmentId(event.target.value)}>
                  {relatedAssessments.map((assessment) => (
                    <option key={assessment.databaseKey || assessment.id} value={assessment.databaseKey || assessment.id}>
                      {assessment.id || assessment.databaseKey} · {assessment.status || 'Status not recorded'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selectedAssessment && (
              <div className="form-grid" style={{ marginTop: '14px' }}>
                {[
                  ['Assessment status', selectedAssessment.status],
                  ['Overall technical verdict', selectedAssessment.verdict],
                  ['Recommendation', selectedAssessment.recommendedSolution || selectedAssessment.proposedSolution],
                  ['Recommendation justification', selectedAssessment.recommendationReason],
                  ['Safety and installation findings', selectedAssessment.safetyInstallationConsiderations],
                  ['Assessment date', selectedAssessment.submittedAt || selectedAssessment.updatedAt],
                ].map(([label, value]) => (
                  <div key={label}><small>{label}</small><b style={{ display: 'block', fontSize: '13px', overflowWrap: 'anywhere' }}>{displayRecordValue(value)}</b></div>
                ))}
              </div>
            )}
          </section>
        )}
      </section>
      {selectedEntity && (
        <section className="panel" style={{ padding: '24px' }}>
          <div className="panel-heading">
            <div>
              <div className="eyebrow">SAVED SITE ASSESSMENTS</div>
              <h2>Soil, Flood &amp; Underground Utility Findings</h2>
            </div>
          </div>
          {fieldAssessments.loading && <p role="status">Loading department-scoped site assessments…</p>}
          {!fieldAssessments.loading && fieldAssessments.error && <p role="alert" style={{ color: '#b91c1c' }}>{fieldAssessments.error}</p>}
          {!fieldAssessments.loading && !fieldAssessments.error && !relatedSoilFloodAssessments.length && !relatedUtilityAssessments.length && (
            <p role="status">No separately saved soil/flood or underground utility assessment is linked to this project or asset.</p>
          )}
          <div className="form-grid">
            {relatedSoilFloodAssessments.map((record) => (
              <div key={`soil-${record.id}`}>
                <b>{record.id} · Soil &amp; Flood Assessment</b>
                <span style={{ display: 'block' }}>Asset: {record.assetId || 'Not recorded'} · Project: {record.projectId || 'Not linked'}</span>
                <span style={{ display: 'block' }}>Soil: {displayRecordValue(record.soilType)} · Bearing capacity: {displayRecordValue(record.bearingCapacity)}</span>
                <span style={{ display: 'block' }}>Resistivity: {displayRecordValue(getVerifiedField(record, 'soilResistivity'))} · Flood risk: {displayRecordValue(getVerifiedField(record, 'floodRiskLevel'))}</span>
                <span style={{ display: 'block' }}>Drainage: {displayRecordValue(getVerifiedField(record, 'drainageAdequacy'))} · Foundation advice: {displayRecordValue(getVerifiedField(record, 'poleFoundationAdvice'))}</span>
              </div>
            ))}
            {relatedUtilityAssessments.map((record) => (
              <div key={`utility-${record.id}`}>
                <b>{record.id} · Underground Utility Assessment</b>
                <span style={{ display: 'block' }}>Asset: {record.assetId || 'Not recorded'} · Project: {record.projectId || 'Not linked'}</span>
                <span style={{ display: 'block' }}>Conflict risk: {displayRecordValue(getVerifiedField(record, 'overallConflictRisk'))}</span>
                <span style={{ display: 'block' }}>Trial pit: {displayRecordValue(getVerifiedField(record, 'trialPitSurveyDone'))} · GPR: {displayRecordValue(getVerifiedField(record, 'gprRadarCompleted'))}</span>
                <span style={{ display: 'block' }}>Recommendation: {displayRecordValue(getVerifiedField(record, 'recommendation'))}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {selectedEntity && (
        <section className="panel" style={{ padding: '24px' }}>
          <div className="panel-heading">
            <div>
              <div className="eyebrow">RECORDED ALTERNATIVES ONLY</div>
              <h2>Engineering Comparison</h2>
              <p>Verdict and justification are assessment-level fields; option-specific measurements and cost are shown only when saved.</p>
            </div>
          </div>
          {feasibilityLoading && <p role="status">Loading department-scoped assessment data…</p>}
          {!feasibilityLoading && feasibilityError && <p role="alert" style={{ color: '#b91c1c' }}>{feasibilityError}</p>}
          {!feasibilityLoading && !feasibilityError && relatedAssessments.length === 0 && (
            <p role="status"><AlertTriangle size={15} style={{ verticalAlign: 'text-bottom' }} /> No related Engineer assessment is available for this project or asset.</p>
          )}
          {!feasibilityLoading && !feasibilityError && relatedAssessments.length > 0 && solutionComparisons.length === 0 && (
            <p role="status"><AlertTriangle size={15} style={{ verticalAlign: 'text-bottom' }} /> The related Engineer assessment has no saved recommendation or alternatives to compare.</p>
          )}
          {selectedAssessment && !assessmentSubmitted && (
            <p role="status" style={{ color: '#92400e' }}>
              {['submitted', 'approved'].includes(String(selectedAssessment.status || '').trim().toLowerCase())
                ? 'This assessment no longer matches the current approved survey. Engineer reassessment is required.'
                : 'Comparison is unavailable until an Engineer submits the technical assessment for the approved survey.'}
            </p>
          )}
          {solutionComparisons.length > 0 && (
            <div className="table-scroll">
              <table className="comparison-table">
                <thead><tr>{[
                  'Recorded option',
                  'Engineer designation',
                  'Option-specific verdict',
                  'Technical specifications',
                  'Conductor / cable',
                  'Voltage / capacity',
                  'Installation method',
                  'Configuration',
                  'Safety considerations',
                  'Material requirements',
                  'Installation complexity',
                  'Maintenance',
                  'Advantages',
                  'Limitations',
                  'Recorded cost',
                  'Recorded justification',
                  'BOQ and approved-rate status',
                  'Calculated estimate',
                ].map((label) => <th key={label}>{label}</th>)}</tr></thead>
                <tbody>{solutionComparisons.map((option) => {
                  const estimate = comparisonEstimates.find((entry) => entry.alternativeId === option.id)
                    || comparisonEstimates.find((entry) => selectedAssessment?.alternatives?.some((alternative) => (
                      alternative.id === entry.alternativeId
                      && alternative.name?.toLowerCase() === option.name?.toLowerCase()
                    )))
                  const calculation = estimate?.calculation
                  return (
                    <tr key={option.id || option.name}>
                    <td>{displayRecordValue(option.name)}</td>
                    <td>{displayRecordValue(option.designation)}</td>
                    <td>{displayRecordValue(option.optionSpecificVerdict)}</td>
                    <td>{displayRecordValue(option.technicalSpecifications)}</td>
                    <td>{displayRecordValue(option.conductorOrCable)}</td>
                    <td>{displayRecordValue(option.voltageOrCapacity)}</td>
                    <td>{displayRecordValue(option.installationMethod)}</td>
                    <td>{displayRecordValue(option.configuration)}</td>
                    <td>{displayRecordValue(option.safetyConsiderations)}</td>
                    <td>{displayRecordValue(option.materialRequirements)}</td>
                    <td>{displayRecordValue(option.installationComplexity)}</td>
                    <td>{displayRecordValue(option.maintenance)}</td>
                    <td>{displayRecordValue(option.advantages)}</td>
                    <td>{displayRecordValue(option.limitations)}</td>
                    <td>{displayRecordValue(option.cost)}</td>
                    <td>{displayRecordValue(option.justification)}</td>
                    <td>{!assessmentSubmitted
                      ? 'Assessment not submitted'
                      : !calculation
                        ? 'No Engineer-validated BOQ recorded'
                        : calculation.lines.length === 0
                          ? 'No material, labour, or charge lines recorded'
                          : calculation.lines.filter((line) => line.issue).map((line) => `${line.itemCode || 'BOQ line'}: ${line.issue}`).join('; ') || 'All lines use current approved rate versions'}</td>
                    <td>{calculation?.finalTotal == null
                      ? 'Estimate unavailable'
                      : `${calculation.currency} ${calculation.finalTotal.toFixed(2)} (includes configured tax)`}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
              {solutionComparisons.length === 1 && solutionComparisons[0].designation === 'Engineer-recommended' && (
                <p role="status">A recommendation is saved, but no alternatives were recorded; a complete side-by-side comparison is unavailable.</p>
              )}
              <p className="detail-note">Recorded technical observations and calculated estimates are distinct. A total appears only when all linked Engineer-validated quantities, approved rate versions, units, and configured tax are available. No option is selected automatically.</p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export default function OptionComparatorModule(props) {
  if (props.role === 'department') return <DepartmentDataComparator {...props} />
  return (
    <section className="panel" style={{ padding: '24px' }}>
      <h2>Project-linked comparison is available in the Electricity Department portal.</h2>
      <p>Engineer recommendations must be recorded against an approved survey and submitted technical assessment. No sample cable or cost data is shown here.</p>
    </section>
  )
}
