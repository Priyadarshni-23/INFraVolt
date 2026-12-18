function normalizedId(value) {
  return String(value || '').trim()
}

function idSet(value) {
  const values = Array.isArray(value) ? value : [value]
  return new Set(values.map(normalizedId).filter(Boolean))
}

function fieldIdSet(record, field) {
  const value = record?.[field]
  const values = Array.isArray(value) ? value : [value]
  return new Set(values.map(normalizedId).filter(Boolean))
}

function intersects(left, right) {
  for (const id of left) {
    if (right.has(id)) return true
  }
  return false
}

export function selectRelatedFieldAssessments(records = [], {
  assetId = '',
  assetIds = [],
  projectId = '',
  projectIds = [],
  surveyId = '',
  surveyIds = [],
  assignmentId = '',
  assignmentIds = [],
  scopeKind = '',
} = {}) {
  const assetKeys = idSet(assetIds.length ? assetIds : assetId)
  const projectKeys = idSet(projectIds.length ? projectIds : projectId)
  const surveyKeys = idSet(surveyIds.length ? surveyIds : surveyId)
  const assignmentKeys = idSet(assignmentIds.length ? assignmentIds : assignmentId)
  if (!assetKeys.size && !projectKeys.size && !surveyKeys.size && !assignmentKeys.size) return []

  const unique = new Map()
  for (const record of records) {
    const recordAssets = fieldIdSet(record, 'assetId')
    const recordProjects = fieldIdSet(record, 'projectId')
    const assetMatch = intersects(recordAssets, assetKeys)
    const projectMatch = intersects(recordProjects, projectKeys)
    if (recordAssets.size && assetKeys.size && !assetMatch) continue
    if (scopeKind === 'Project' && recordProjects.size && projectKeys.size && !projectMatch) continue

    const matches = (
      intersects(fieldIdSet(record, 'surveyId'), surveyKeys)
      || assetMatch
      || projectMatch
      || intersects(fieldIdSet(record, 'assignmentId'), assignmentKeys)
    )
    if (!matches) continue

    const identity = normalizedId(record.databaseKey) || normalizedId(record.id)
    if (!unique.has(identity || record)) unique.set(identity || record, record)
  }
  return [...unique.values()]
}

export function summarizeFieldAssessment(record, fields) {
  return fields
    .map(([label, key]) => {
      const value = record?.[key]
      if (value === undefined || value === null || value === '') return ''
      if (typeof value === 'boolean') return `${label}: ${value ? 'Yes' : 'No'}`
      return `${label}: ${Array.isArray(value) ? value.join(', ') : String(value)}`
    })
    .filter(Boolean)
    .join('; ')
}

export function getVerifiedField(record, field) {
  const sourceKey = field === 'floodRiskLevel' ? 'floodRiskSource' : `${field}Source`
  const source = record?.fieldSources?.[field] || record?.[sourceKey]
  return ['engineer-entered', 'surveyor-entered'].includes(source)
    ? record?.[field]
    : undefined
}
