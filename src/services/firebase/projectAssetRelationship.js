function storedIdsMatch(record, fields, expectedId) {
  return fields.every((field) => {
    const storedId = String(record[field] || '').trim()
    return !storedId || storedId === expectedId
  })
}

export function isProjectAssetRelationshipValid({
  project,
  projectKey,
  asset,
  assetKey,
  departmentId,
  organizationId,
} = {}) {
  const cleanProjectKey = String(projectKey || '').trim()
  const cleanAssetKey = String(assetKey || '').trim()
  const cleanDepartmentId = String(departmentId || '').trim()
  const cleanOrganizationId = String(organizationId || '').trim()

  if (!project || !asset || !cleanProjectKey || !cleanAssetKey || !cleanDepartmentId) return false
  if (!storedIdsMatch(project, ['id', 'projectId'], cleanProjectKey)) return false
  if (!storedIdsMatch(asset, ['id', 'assetId'], cleanAssetKey)) return false
  if (String(project.departmentId || '').trim() !== cleanDepartmentId) return false
  if (String(asset.departmentId || '').trim() !== cleanDepartmentId) return false

  for (const record of [project, asset]) {
    const recordOrganizationId = String(record.organizationId || '').trim()
    if (recordOrganizationId && recordOrganizationId !== cleanOrganizationId) return false
  }

  const linkedAssetId = String(project.assetId || '').trim()
  return !linkedAssetId || linkedAssetId === cleanAssetKey
}
