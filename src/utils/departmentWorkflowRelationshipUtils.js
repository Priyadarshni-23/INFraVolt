const SUBMITTED_SURVEY_STATUSES = new Set([
  'submitted',
  'under review',
  'approved',
  'revision requested',
  'rejected',
])

function normalizedId(value) {
  return String(value || '').trim()
}

function valuesFrom(value) {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (item && typeof item === 'object') {
        return [item.id, item.assetId, item.projectId, item.value].map(normalizedId).filter(Boolean)
      }
      return [normalizedId(item)].filter(Boolean)
    })
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => [
      normalizedId(key),
      ...valuesFrom(item),
    ]).filter(Boolean)
  }
  return [normalizedId(value)].filter(Boolean)
}

function recordIds(record, fields = []) {
  return new Set([
    normalizedId(record?.databaseKey),
    normalizedId(record?.sourceId),
    normalizedId(record?.id),
    ...fields.flatMap((field) => valuesFrom(record?.[field])),
  ].filter(Boolean))
}

function fieldIds(record, fields = []) {
  return new Set(fields.flatMap((field) => valuesFrom(record?.[field])).filter(Boolean))
}

function overlaps(left, right) {
  for (const id of left) {
    if (right.has(id)) return true
  }
  return false
}

function inTenant(record, departmentId, organizationId) {
  return Boolean(
    record
    && normalizedId(record.departmentId) === departmentId
    && (!record.organizationId || normalizedId(record.organizationId) === organizationId),
  )
}

function deduplicate(records, identityFields = []) {
  const unique = new Map()
  for (const record of records) {
    const identity = recordIds(record, identityFields)
    const key = record.databaseKey || record.id || identity.values().next().value
    if (key && !unique.has(key)) unique.set(key, record)
  }
  return [...unique.values()]
}

function assetReferences(project) {
  return fieldIds(project, ['assetId', 'infrastructureAssetId', 'assetIds', 'infrastructureAssetIds'])
}

function statusIsSubmitted(survey) {
  return SUBMITTED_SURVEY_STATUSES.has(
    String(survey?.status || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' '),
  )
}

function surveyCanUseAssignment(survey, assignment) {
  const surveyAssets = fieldIds(survey, ['assetId'])
  const assignmentAssets = fieldIds(assignment, ['assetId'])
  const surveyProjects = fieldIds(survey, ['projectId'])
  const assignmentProjects = fieldIds(assignment, ['projectId'])
  return (
    (!surveyAssets.size || !assignmentAssets.size || overlaps(surveyAssets, assignmentAssets))
    && (!surveyProjects.size || !assignmentProjects.size || overlaps(surveyProjects, assignmentProjects))
  )
}

function latestFirst(records) {
  return [...records].sort((left, right) => (
    Number(right.updatedAt || right.submittedAt || right.createdAt || 0)
    - Number(left.updatedAt || left.submittedAt || left.createdAt || 0)
  ))
}

export function resolveDepartmentWorkflowRelationships({
  selectedEntity,
  assets = [],
  projects = [],
  assignments = [],
  surveys = [],
  assessments = [],
  departmentId = '',
  organizationId = '',
} = {}) {
  const department = normalizedId(departmentId)
  const organization = normalizedId(organizationId)
  if (!selectedEntity || !department || !organization) {
    return {
      selectedAsset: null,
      selectedProject: null,
      selectedAssetId: '',
      selectedProjectId: '',
      assignments: [],
      surveys: [],
      assessments: [],
      relatedSiteIds: { assetIds: [], projectIds: [], surveyIds: [], assignmentIds: [] },
    }
  }

  const scopedAssets = assets.filter((record) => inTenant(record, department, organization))
  const scopedProjects = projects.filter((record) => inTenant(record, department, organization))
  const scopedAssignments = assignments.filter((record) => inTenant(record, department, organization))
  const scopedAssessments = assessments.filter((record) => inTenant(record, department, organization))

  const isProject = selectedEntity.kind === 'Project'
  const selectedRecord = selectedEntity.record
  const selectedIds = new Set([
    normalizedId(selectedEntity.id),
    ...recordIds(selectedRecord, [isProject ? 'projectId' : 'assetId']),
  ].filter(Boolean))
  const selectedProject = isProject
    ? scopedProjects.find((record) => overlaps(recordIds(record, ['projectId']), selectedIds)) || selectedRecord
    : null
  const selectedAsset = !isProject
    ? scopedAssets.find((record) => overlaps(recordIds(record, ['assetId']), selectedIds)) || selectedRecord
    : null
  const projectIds = isProject ? new Set(selectedIds) : new Set()
  const assetIds = isProject ? assetReferences(selectedProject) : new Set(selectedIds)
  const directProjectAssets = isProject ? new Set(assetIds) : new Set()
  for (const assetId of [...directProjectAssets]) {
    const asset = scopedAssets.find((record) => overlaps(recordIds(record, ['assetId']), new Set([assetId])))
    if (asset) {
      for (const id of recordIds(asset, ['assetId'])) {
        assetIds.add(id)
        directProjectAssets.add(id)
      }
    }

  }

  const linkedAssignments = scopedAssignments.filter((assignment) => {
    const assignmentProjects = fieldIds(assignment, ['projectId'])
    const assignmentAssets = fieldIds(assignment, ['assetId'])
    if (isProject) {
      const projectMatch = overlaps(assignmentProjects, projectIds)
      const assetMatch = overlaps(assignmentAssets, directProjectAssets)
      if (projectMatch) {
        return !directProjectAssets.size || !assignmentAssets.size || assetMatch
      }
      return !assignmentProjects.size && assetMatch
    }
    if (!overlaps(assignmentAssets, assetIds)) return false
    const assignmentProject = scopedProjects.find((project) => (
      overlaps(recordIds(project, ['projectId']), assignmentProjects)
    ))
    const projectAssets = assetReferences(assignmentProject)
    return !projectAssets.size || overlaps(projectAssets, assetIds)
  })
  const assignmentIds = new Set(linkedAssignments.flatMap((record) => [
    ...recordIds(record, ['assignmentId']),
    ...recordIds(record, ['surveyRequestId']),
  ]))

  for (const assignment of linkedAssignments) {
    for (const id of fieldIds(assignment, ['assetId'])) {
      assetIds.add(id)
      const asset = scopedAssets.find((record) => overlaps(recordIds(record, ['assetId']), new Set([id])))
      if (asset) for (const alias of recordIds(asset, ['assetId'])) assetIds.add(alias)
    }
    for (const id of fieldIds(assignment, ['projectId'])) {
      projectIds.add(id)
      const project = scopedProjects.find((record) => overlaps(recordIds(record, ['projectId']), new Set([id])))
      if (project) for (const alias of recordIds(project, ['projectId'])) projectIds.add(alias)
    }
  }

  if (!isProject) {
    for (const project of scopedProjects) {
      if (overlaps(assetReferences(project), assetIds)) {
        for (const id of recordIds(project, ['projectId'])) projectIds.add(id)
      }
    }
  }

  const tenantAssignments = new Map()
  for (const assignment of scopedAssignments) {
    for (const id of recordIds(assignment, ['assignmentId'])) tenantAssignments.set(id, assignment)
  }
  const eligibleSurveys = surveys.filter((survey) => {
    if (!statusIsSubmitted(survey)) return false
    if (survey.departmentId && normalizedId(survey.departmentId) !== department) return false
    if (survey.organizationId && normalizedId(survey.organizationId) !== organization) return false
    if (normalizedId(survey.departmentId) !== department) {
      const hasScopedAssignment = [...fieldIds(survey, ['assignmentId'])]
        .some((id) => tenantAssignments.has(id))
      if (!hasScopedAssignment) return false
    }
    return fieldIds(survey, ['assignmentId']).size > 0
  })
  const linkedSurveys = eligibleSurveys.filter((survey) => {
    const surveyProjects = fieldIds(survey, ['projectId'])
    const surveyAssets = fieldIds(survey, ['assetId'])
    const surveyAssignmentIds = fieldIds(survey, ['assignmentId'])
    const linkedAssignment = scopedAssignments.find((assignment) => (
      overlaps(recordIds(assignment, ['assignmentId']), surveyAssignmentIds)
    ))
    if (linkedAssignment && !surveyCanUseAssignment(survey, linkedAssignment)) return false

    const assignmentMatch = Boolean(
      linkedAssignment && linkedAssignments.some((assignment) => (
        overlaps(recordIds(assignment, ['assignmentId']), recordIds(linkedAssignment, ['assignmentId']))
      )),
    )
    const projectMatch = isProject && overlaps(surveyProjects, projectIds)
    const assetMatch = overlaps(surveyAssets, assetIds)
    const matched = assignmentMatch || projectMatch || assetMatch
    if (!matched) return false
    if (isProject && surveyProjects.size && !projectMatch && !assignmentMatch) return false
    if (assetIds.size && surveyAssets.size && !assetMatch) return false
    if (projectIds.size && surveyProjects.size && !overlaps(surveyProjects, projectIds) && !assignmentMatch) return false
    return true
  })
  const uniqueSurveys = deduplicate(linkedSurveys, ['surveyId'])
  const surveyIds = new Set(uniqueSurveys.flatMap((record) => [...recordIds(record, ['surveyId'])]))
  for (const survey of uniqueSurveys) {
    for (const id of fieldIds(survey, ['assetId'])) {
      assetIds.add(id)
      const asset = scopedAssets.find((record) => overlaps(recordIds(record, ['assetId']), new Set([id])))
      if (asset) for (const alias of recordIds(asset, ['assetId'])) assetIds.add(alias)
    }
    for (const id of fieldIds(survey, ['projectId'])) {
      projectIds.add(id)
      const project = scopedProjects.find((record) => overlaps(recordIds(record, ['projectId']), new Set([id])))
      if (project) for (const alias of recordIds(project, ['projectId'])) projectIds.add(alias)
    }
  }

  const allTenantSurveyIds = new Set(eligibleSurveys.flatMap((record) => [...recordIds(record, ['surveyId'])]))
  const allTenantAssignmentIds = new Set(scopedAssignments.flatMap((record) => [
    ...recordIds(record, ['assignmentId']),
    ...recordIds(record, ['surveyRequestId']),
  ]))
  const linkedAssessments = scopedAssessments.filter((assessment) => {
    const assessmentProjects = fieldIds(assessment, ['projectId'])
    const assessmentAssets = fieldIds(assessment, ['assetId'])
    const assessmentSurveys = fieldIds(assessment, ['surveyId'])
    const assessmentAssignments = fieldIds(assessment, ['assignmentId', 'surveyRequestId'])
    const relationMatch = (
      overlaps(assessmentProjects, projectIds)
      || overlaps(assessmentAssets, assetIds)
      || overlaps(assessmentSurveys, surveyIds)
      || overlaps(assessmentAssignments, assignmentIds)
    )
    if (!relationMatch) return false
    if (assessmentProjects.size && projectIds.size && !overlaps(assessmentProjects, projectIds)) return false
    if (assessmentAssets.size && assetIds.size && !overlaps(assessmentAssets, assetIds)) return false
    if (assessmentSurveys.size && allTenantSurveyIds.size
      && overlaps(assessmentSurveys, allTenantSurveyIds)
      && !overlaps(assessmentSurveys, surveyIds)) return false
    if (assessmentAssignments.size && allTenantAssignmentIds.size
      && overlaps(assessmentAssignments, allTenantAssignmentIds)
      && !overlaps(assessmentAssignments, assignmentIds)) return false
    return true
  })

  const uniqueAssignments = deduplicate(linkedAssignments, ['assignmentId'])
  const uniqueAssessments = latestFirst(deduplicate(linkedAssessments, ['assessmentId']))
  const projectCandidates = [...projectIds]
  const assetCandidates = [...assetIds]
  const resolvedProject = selectedProject || scopedProjects.find((record) => (
    overlaps(recordIds(record, ['projectId']), new Set(projectCandidates))
  )) || null
  const resolvedAsset = selectedAsset || scopedAssets.find((record) => (
    overlaps(recordIds(record, ['assetId']), new Set(assetCandidates))
  )) || null

  return {
    selectedAsset: resolvedAsset,
    selectedProject: resolvedProject,
    selectedAssetId: assetCandidates[0] || '',
    selectedProjectId: projectCandidates[0] || '',
    assignments: uniqueAssignments,
    surveys: uniqueSurveys,
    assessments: uniqueAssessments,
    relatedSiteIds: {
      scopeKind: isProject ? 'Project' : 'Asset',
      assetIds: assetCandidates,
      projectIds: projectCandidates,
      surveyIds: [...surveyIds],
      assignmentIds: [...assignmentIds],
    },
  }
}

export function selectAssessmentsForSurvey(assessments = [], survey, assignments = []) {
  if (!survey) return assessments
  const surveyIds = recordIds(survey, ['surveyId'])
  const surveyAssignmentIds = fieldIds(survey, ['assignmentId'])
  const matchedAssignment = assignments.find((assignment) => (
    overlaps(recordIds(assignment, ['assignmentId']), surveyAssignmentIds)
  ))
  if (matchedAssignment) {
    for (const id of recordIds(matchedAssignment, ['assignmentId'])) surveyAssignmentIds.add(id)
  }

  return assessments.filter((assessment) => {
    const assessmentSurveyIds = fieldIds(assessment, ['surveyId'])
    const assessmentAssignmentIds = fieldIds(assessment, ['assignmentId'])
    if (assessmentSurveyIds.size) return overlaps(assessmentSurveyIds, surveyIds)
    if (assessmentAssignmentIds.size) return overlaps(assessmentAssignmentIds, surveyAssignmentIds)
    return true
  })
}
