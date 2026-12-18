function normalizeStatus(value) {
  return String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
}

function scopedRecords(records, departmentId, organizationId) {
  const department = String(departmentId || '').trim()
  const organization = String(organizationId || '').trim()
  if (!department || !organization || !Array.isArray(records)) return []
  return records.filter((record) => (
    String(record?.departmentId || '').trim() === department
    && (!record.organizationId || String(record.organizationId).trim() === organization)
  ))
}

function recordId(record, primary, fallback) {
  return String(record?.[primary] || record?.databaseKey || record?.[fallback] || '').trim()
}

function latest(records) {
  return [...records].sort((left, right) => (
    Number(right.updatedAt || right.createdAt || 0) - Number(left.updatedAt || left.createdAt || 0)
  ))[0] || null
}

function stage(label, status, detail) {
  return { label, status, detail }
}

export function buildDepartmentWorkflowEntityOptions(assets, projects, departmentId, organizationId) {
  const scopedAssets = scopedRecords(assets, departmentId, organizationId)
  const scopedProjects = scopedRecords(projects, departmentId, organizationId)
  return [
    ...scopedProjects.map((project) => {
      const id = recordId(project, 'projectId', 'id')
      return id ? {
        key: `project:${id}`,
        kind: 'Project',
        id,
        label: `${id} · ${project.name || project.projectName || id}`,
        record: project,
      } : null
    }),
    ...scopedAssets.map((asset) => {
      const id = recordId(asset, 'assetId', 'id')
      return id ? {
        key: `asset:${id}`,
        kind: 'Asset',
        id,
        label: `${id} · ${asset.name || id}`,
        record: asset,
      } : null
    }),
  ].filter(Boolean)
}

export function isCurrentSubmittedTechnicalAssessment(assessment, survey) {
  const assessmentStatus = String(assessment?.status || '').trim().toLowerCase()
  const surveyUpdatedAt = Number(survey?.updatedAt || survey?.submittedAt || 0)
  return Boolean(
    assessment?.assessmentType === 'technical_assessment'
    && ['submitted', 'approved'].includes(assessmentStatus)
    && Number(assessment.sourceSurveyUpdatedAt) === surveyUpdatedAt
    && surveyUpdatedAt > 0,
  )
}

export function buildProjectWorkflowStages(project, {
  surveyRequests = [],
  assignments = [],
  surveys = [],
  assessments = [],
  departmentId = '',
  organizationId = '',
} = {}) {
  const projectId = recordId(project, 'projectId', 'id')
  if (!projectId) return []

  const requests = scopedRecords(surveyRequests, departmentId, organizationId)
    .filter((record) => String(record.projectId || '').trim() === projectId)
  const requestIds = new Set(requests.map((record) => recordId(record, 'id', 'requestId')).filter(Boolean))
  const assignmentIdsFromRequests = new Set(requests.map((record) => String(record.assignmentId || '').trim()).filter(Boolean))
  const linkedAssignments = scopedRecords(assignments, departmentId, organizationId)
    .filter((record) => (
      String(record.projectId || '').trim() === projectId
      || requestIds.has(String(record.surveyRequestId || '').trim())
      || assignmentIdsFromRequests.has(recordId(record, 'assignmentId', 'id'))
    ))
  const assignmentIds = new Set([
    ...assignmentIdsFromRequests,
    ...linkedAssignments.map((record) => recordId(record, 'assignmentId', 'id')),
  ].filter(Boolean))
  const linkedSurveys = scopedRecords(surveys, departmentId, organizationId)
    .filter((record) => (
      String(record.projectId || '').trim() === projectId
      || assignmentIds.has(String(record.assignmentId || '').trim())
      || requestIds.has(String(record.surveyRequestId || '').trim())
    ))
  const surveyIds = new Set(linkedSurveys.map((record) => recordId(record, 'surveyId', 'id')).filter(Boolean))
  const linkedAssessments = scopedRecords(assessments, departmentId, organizationId)
    .filter((record) => (
      String(record.projectId || '').trim() === projectId
      || surveyIds.has(String(record.surveyId || '').trim())
      || assignmentIds.has(String(record.assignmentId || '').trim())
    ))

  const currentRequest = latest(requests)
  const currentSurvey = latest(linkedSurveys)
  const currentAssessment = latest(linkedAssessments)
  const requestStatus = String(currentRequest?.status || '').toUpperCase()
  const surveyStatus = normalizeStatus(currentSurvey?.status)
  const assignmentStatuses = linkedAssignments.map((record) => normalizeStatus(record.status))
  const assessmentStatus = normalizeStatus(currentAssessment?.status)
  const surveySubmitted = [
    'submitted',
    'under review',
    'approved',
    'revision requested',
    'rejected',
  ].includes(surveyStatus) || [
    'SUBMITTED',
    'UNDER_REVIEW',
    'APPROVED',
    'REQUIRES_CHANGES',
    'REJECTED',
  ].includes(requestStatus)
  const surveyInProgress = !surveySubmitted && (
    requestStatus === 'IN_PROGRESS'
    || assignmentStatuses.includes('in progress')
    || surveyStatus === 'in progress'
  )
  const reviewComplete = ['approved', 'revision requested', 'rejected'].includes(surveyStatus)
    || ['APPROVED', 'REQUIRES_CHANGES', 'REJECTED'].includes(requestStatus)
  const assessmentComplete = ['submitted', 'approved'].includes(assessmentStatus)

  return [
    stage('Project created', 'complete', `Project record ${projectId} exists.`),
    stage(
      'Survey request submitted',
      requests.length ? 'complete' : 'not-started',
      requests.length ? `Request ${recordId(currentRequest, 'id', 'requestId')} · ${currentRequest.status || 'Status not recorded'}` : 'No linked survey request is recorded.',
    ),
    stage(
      'Survey assignment created',
      linkedAssignments.length || assignmentIdsFromRequests.size ? 'complete' : requests.length ? 'pending' : 'not-started',
      linkedAssignments.length
        ? `Assignment ${recordId(latest(linkedAssignments), 'assignmentId', 'id')}`
        : assignmentIdsFromRequests.size
          ? `Assignment ${Array.from(assignmentIdsFromRequests)[0]} is referenced by the request.`
          : requests.length ? 'The request has no linked assignment yet.' : 'No linked assignment is recorded.',
    ),
    stage(
      'Survey in progress',
      surveyInProgress ? 'active' : surveySubmitted ? 'complete' : linkedAssignments.length ? 'pending' : 'not-started',
      surveyInProgress
        ? `Current workflow status: ${currentRequest?.status || currentSurvey?.status || 'In progress'}`
        : surveySubmitted ? 'A linked survey has been submitted.' : 'No in-progress survey is recorded.',
    ),
    stage(
      'Survey submitted',
      surveySubmitted ? 'complete' : linkedAssignments.length ? 'pending' : 'not-started',
      surveySubmitted       ? `Survey ${recordId(currentSurvey, 'surveyId', 'id') || 'ID not recorded'} · ${currentSurvey?.status || currentRequest?.status}` : 'No submitted survey is recorded.',
    ),
    stage(
      'Engineer review',
      reviewComplete ? 'complete' : surveySubmitted ? 'pending' : 'not-started',
      reviewComplete
        ? `Review outcome: ${currentSurvey?.reviewStatus || currentSurvey?.status || currentRequest?.status}`
        : surveySubmitted ? 'Pending Engineer review or decision.' : 'Review starts after survey submission.',
    ),
    stage(
      'Technical assessment',
      assessmentComplete ? 'complete' : currentAssessment || surveySubmitted ? 'pending' : 'not-started',
      assessmentComplete
        ? `Assessment ${recordId(currentAssessment, 'id', 'assessmentId')} · ${currentAssessment.status}`
        : currentAssessment
          ? `Saved assessment status: ${currentAssessment.status || 'not recorded'}`
          : surveySubmitted ? 'No linked assessment is recorded yet.' : 'Assessment follows the submitted survey.',
    ),
    stage(
      'Cost estimation',
      assessmentComplete ? 'active' : 'pending',
      assessmentComplete
        ? 'Ready for project-linked costing. Only effective approved catalogue rates are used; missing rates are flagged.'
        : 'Available after the Engineer submits the technical assessment.',
    ),
    stage('Report generation', 'unavailable', 'Reports are generated for download and are not persisted as project-linked records.'),
  ]
}
