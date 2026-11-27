import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function records(value) {
  if (Array.isArray(value)) return value.map((record, index) => [String(record?.id || index), record || {}])
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).map(([id, record]) => [id, record || {}])
}

function departmentIsApproved(department) {
  if (!department || typeof department !== 'object') return false
  const verificationStatus = String(department.verificationStatus || '').toUpperCase()
  const status = String(department.status || '').toLowerCase()
  return verificationStatus !== 'SUSPENDED'
    && status !== 'suspended'
    && status !== 'inactive'
    && (verificationStatus === 'APPROVED' || status === 'active')
}

function memberDepartment(profile) {
  if (!profile || typeof profile !== 'object') return ''
  const departmentId = profile.departmentId || ''
  const organizationId = profile.organizationId || ''
  if (departmentId && organizationId && departmentId !== organizationId) return null
  return departmentId || organizationId
}

function analyze(exportData) {
  const departments = Object.fromEntries(records(exportData.departments))
  const users = Object.fromEntries(records(exportData.users))
  const assets = Object.fromEntries(records(exportData.infrastructure))
  const projects = Object.fromEntries(records(exportData.projects))

  const assetResults = records(exportData.infrastructure).map(([id, asset]) => {
    const departmentId = asset.departmentId || ''
    if (!departmentId) return { id, status: 'unassigned', reason: 'No departmentId is recorded.' }
    if (!departmentIsApproved(departments[departmentId])) {
      return { id, status: 'requires-super-admin-review', reason: 'Recorded department is missing, inactive, suspended, or unapproved.' }
    }
    if (!asset.departmentOwnershipVerifiedBy || !asset.departmentOwnershipVerifiedAt) {
      return { id, status: 'requires-super-admin-review', reason: 'Ownership lacks verification actor or timestamp metadata.' }
    }
    return { id, status: 'verified-evidence', departmentId }
  })

  const feasibilityResults = records(exportData.feasibility).map(([id, assessment]) => {
    const asset = assets[assessment.assetId]
    const departmentId = assessment.departmentId || ''
    const engineer = users[assessment.engineerUid]
    const engineerDepartmentId = memberDepartment(engineer)

    if (!departmentId) {
      if (
        asset?.departmentId
        && asset.departmentOwnershipVerifiedBy
        && asset.departmentOwnershipVerifiedAt
        && engineerDepartmentId
        && asset.departmentId === engineerDepartmentId
      ) {
        return {
          id,
          status: 'candidate-for-manual-verification',
          reason: 'Asset and engineer memberships agree, but this assessment has no recorded departmentId.',
          candidateDepartmentId: asset.departmentId,
        }
      }
      return { id, status: 'unassigned', reason: 'No assessment departmentId and no matching asset-plus-engineer evidence.' }
    }

    if (!asset || asset.departmentId !== departmentId) {
      return { id, status: 'conflicting-evidence', reason: 'Assessment departmentId does not match its asset ownership.' }
    }
    if (!asset.departmentOwnershipVerifiedBy || !asset.departmentOwnershipVerifiedAt) {
      return { id, status: 'requires-super-admin-review', reason: 'Linked asset ownership lacks verification actor or timestamp metadata.' }
    }
    if (!departmentIsApproved(departments[departmentId])) {
      return { id, status: 'requires-super-admin-review', reason: 'Assessment department is missing, inactive, suspended, or unapproved.' }
    }
    if (!engineer || engineerDepartmentId !== departmentId) {
      return { id, status: 'conflicting-evidence', reason: 'Engineer membership is missing, conflicting, or does not match the assessment department.' }
    }
    if (assessment.projectId) {
      const project = projects[assessment.projectId]
      if (!project || project.assetId !== assessment.assetId || project.departmentId !== departmentId) {
        return { id, status: 'conflicting-evidence', reason: 'Linked project does not match the assessment asset and department.' }
      }
    }
    return { id, status: 'verified-evidence', departmentId }
  })

  const summarize = (items) => items.reduce((counts, item) => {
    counts[item.status] = (counts[item.status] || 0) + 1
    return counts
  }, {})

  return {
    mode: 'dry-run-only',
    generatedAt: new Date().toISOString(),
    totals: {
      assets: assetResults.length,
      feasibilityAssessments: feasibilityResults.length,
    },
    assetCounts: summarize(assetResults),
    feasibilityCounts: summarize(feasibilityResults),
    assets: assetResults,
    feasibilityAssessments: feasibilityResults,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputPath = process.argv[2]
  if (!inputPath) {
    console.error('Usage: node scripts/dryRunDepartmentOwnership.mjs <local-realtime-database-export.json>')
    process.exitCode = 1
  } else {
    try {
      const resolvedPath = path.resolve(inputPath)
      const exportData = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'))
      process.stdout.write(`${JSON.stringify(analyze(exportData), null, 2)}\n`)
    } catch (error) {
      console.error(`Unable to analyze local Firebase export: ${error.message}`)
      process.exitCode = 1
    }
  }
}

export { analyze as analyzeDepartmentOwnershipExport }
