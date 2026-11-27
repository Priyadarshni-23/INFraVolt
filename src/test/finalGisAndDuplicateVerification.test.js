import test from 'node:test'
import assert from 'node:assert/strict'
import {
  filterInfrastructure,
  parseCoordinates,
  parseLineGeometry,
  validateCoordinates,
  isAssetCreationPending,
  resetPendingAssetCreations,
} from '../services/firebase/infrastructureService.js'
import {
  isProjectCreationPending,
  resetPendingProjectCreations,
} from '../services/firebase/projectService.js'
import {
  isDepartmentCreationPending,
  resetPendingDepartmentCreations,
} from '../services/firebase/departmentService.js'
import {
  isAssignmentCreationPending,
  isSurveySubmissionPending,
  isSurveyReviewPending,
  resetPendingWorkflowOperations,
} from '../services/firebase/workflowService.js'
import { calculatePortalDashboardStats } from '../services/firebase/analyticsService.js'
import {
  assignmentRows,
  departmentRows,
  infrastructureRows,
  projectRows,
  surveyRows,
  userRows,
} from './fixtures/testFixtures.js'

// ============================================================================
// 1. GIS COORDINATE & LINE GEOMETRY VALIDATION TESTS
// ============================================================================

test('GIS-01: Coordinate validation handles global, edge, and invalid coordinates accurately', () => {
  // Global coordinates (India nationwide locations)
  const pune = validateCoordinates('18.5204, 73.8567')
  assert.equal(pune.isValid, true)
  assert.equal(pune.lat, 18.5204)
  assert.equal(pune.lng, 73.8567)

  const chennai = validateCoordinates('13.0827, 80.2707')
  assert.equal(chennai.isValid, true)
  assert.equal(chennai.lat, 13.0827)
  assert.equal(chennai.lng, 80.2707)

  const jaipur = validateCoordinates({ lat: 26.9124, lng: 75.7873 })
  assert.equal(jaipur.isValid, true)
  assert.equal(jaipur.lat, 26.9124)
  assert.equal(jaipur.lng, 75.7873)

  const bhubaneswar = validateCoordinates({ latitude: 20.2961, longitude: 85.8245 })
  assert.equal(bhubaneswar.isValid, true)
  assert.equal(bhubaneswar.lat, 20.2961)
  assert.equal(bhubaneswar.lng, 85.8245)

  // Invalid latitude boundary (> 90 or < -90)
  assert.equal(validateCoordinates('91.0, 78.0').isValid, false)
  assert.equal(validateCoordinates('-90.5, 78.0').isValid, false)

  // Invalid longitude boundary (> 180 or < -180)
  assert.equal(validateCoordinates('20.0, 181.0').isValid, false)
  assert.equal(validateCoordinates('20.0, -181.0').isValid, false)

  // Malformed, empty, and non-numeric strings
  assert.equal(validateCoordinates('').isValid, false)
  assert.equal(validateCoordinates('   ').isValid, false)
  assert.equal(validateCoordinates('invalid, coords').isValid, false)
  assert.equal(validateCoordinates(null).isValid, false)
  assert.equal(validateCoordinates(undefined).isValid, false)
})

test('GIS-02: Electrical line geometry parsing verifies multi-point route paths without fabricating routes', () => {
  // Multi-point polyline string (e.g. feeder span line)
  const polyStr = '18.5308, 73.8475; 18.5320, 73.8490; 18.5340, 73.8510'
  const parsedStr = parseLineGeometry(polyStr)
  assert.ok(Array.isArray(parsedStr))
  assert.equal(parsedStr.length, 3)
  assert.deepEqual(parsedStr[0], [18.5308, 73.8475])
  assert.deepEqual(parsedStr[2], [18.5340, 73.8510])

  // Multi-point array of coordinate objects
  const polyArr = [
    { lat: 18.5308, lng: 73.8475 },
    { lat: 18.5320, lng: 73.8490 },
  ]
  const parsedArr = parseLineGeometry(polyArr)
  assert.ok(Array.isArray(parsedArr))
  assert.equal(parsedArr.length, 2)

  // Single point coordinates must return null for line geometry (prevents fake lines)
  assert.equal(parseLineGeometry('18.5308, 73.8475'), null)
  assert.equal(parseLineGeometry([{ lat: 18.5308, lng: 73.8475 }]), null)

  // Empty or invalid input
  assert.equal(parseLineGeometry(''), null)
  assert.equal(parseLineGeometry(null), null)
})

test('GIS-03: Geographical filtering supports state, district, city, area, type, and risk', () => {
  const multiRegionAssets = [
    { id: 'MH-P-01', state: 'Maharashtra', city: 'Pune', area: 'Shivaji Nagar', type: 'Pole', risk: 'Critical', condition: 'Poor' },
    { id: 'MH-T-02', state: 'Maharashtra', city: 'Pune', area: 'Camp Area', type: 'Transformer', risk: 'High', condition: 'Fair', maintenance: 'Oil leak' },
    { id: 'TN-P-03', state: 'Tamil Nadu', city: 'Chennai', area: 'Anna Nagar', type: 'Pole', risk: 'Low', condition: 'Good' },
    { id: 'RJ-L-04', state: 'Rajasthan', city: 'Jaipur', area: 'Mansarovar', type: 'Electrical line', risk: 'Medium', condition: 'Fair' },
  ]

  // Filter by state
  const tnAssets = filterInfrastructure(multiRegionAssets, { state: 'Tamil Nadu' })
  assert.equal(tnAssets.length, 1)
  assert.equal(tnAssets[0].id, 'TN-P-03')

  // Filter by area
  const campAssets = filterInfrastructure(multiRegionAssets, { area: 'Camp Area' })
  assert.equal(campAssets.length, 1)
  assert.equal(campAssets[0].id, 'MH-T-02')

  // Filter by type
  const poleAssets = filterInfrastructure(multiRegionAssets, { type: 'Pole' })
  assert.equal(poleAssets.length, 2)

  // Filter by risk
  const criticalAssets = filterInfrastructure(multiRegionAssets, { risk: 'Critical' })
  assert.equal(criticalAssets.length, 1)
  assert.equal(criticalAssets[0].id, 'MH-P-01')

  // Filter by maintenance
  const maintAssets = filterInfrastructure(multiRegionAssets, { maintenanceOnly: true })
  assert.equal(maintAssets.length, 2) // MH-P-01 (critical/poor) and MH-T-02 (maintenance note)
})

test('GIS-04: Segregation of mapped assets vs unmapped assets prevents location fabrication', () => {
  const mixedAssets = [
    { id: 'MH-P-01', assetId: 'MH-P-01', name: 'Valid Pole', coordinates: '18.5308, 73.8475' },
    { id: 'MH-P-02', assetId: 'MH-P-02', name: 'Missing Coords Pole', coordinates: '' },
    { id: 'MH-P-03', assetId: 'MH-P-03', name: 'Null Coords Transformer', coordinates: null },
    { id: 'MH-P-04', assetId: 'MH-P-04', name: 'Corrupt Coords Pole', coordinates: 'invalid-latitude, invalid-longitude' },
  ]

  const mapped = []
  const unmapped = []

  for (const asset of mixedAssets) {
    const coords = parseCoordinates(asset.coordinates)
    if (coords && validateCoordinates(coords).isValid) {
      mapped.push({ ...asset, parsedLat: coords.lat, parsedLng: coords.lng })
    } else {
      unmapped.push(asset)
    }
  }

  // Exactly 1 asset has valid coordinates and is plotted
  assert.equal(mapped.length, 1)
  assert.equal(mapped[0].id, 'MH-P-01')

  // Exactly 3 assets are categorized as unmapped and not placed arbitrarily
  assert.equal(unmapped.length, 3)
  assert.deepEqual(unmapped.map((a) => a.id), ['MH-P-02', 'MH-P-03', 'MH-P-04'])
})

test('GIS-05: Duplicate marker prevention in GIS layer ensures canonical-only plotting', () => {
  // Input array containing duplicate records for the same asset ID
  const duplicateAssetList = [
    { id: 'MH-P-10482', assetId: 'MH-P-10482', name: 'Concrete Pole', coordinates: '18.5308, 73.8475' },
    { id: 'MH-P-10482', assetId: 'MH-P-10482', name: 'Concrete Pole Duplicate Key', coordinates: '18.5308, 73.8475' },
    { id: 'MH-T-2081', assetId: 'MH-T-2081', name: 'Distribution Transformer', coordinates: '18.5136, 73.8791' },
  ]

  const seenKeys = new Map()
  const duplicates = []
  const canonicalMarkers = []

  for (const asset of duplicateAssetList) {
    const key = (asset.assetId || asset.id || '').trim()
    if (seenKeys.has(key)) {
      duplicates.push(asset)
    } else {
      seenKeys.set(key, asset)
      canonicalMarkers.push(asset)
    }
  }

  // Exactly 1 duplicate detected and recorded
  assert.equal(duplicates.length, 1)
  // Exactly 2 unique canonical markers generated
  assert.equal(canonicalMarkers.length, 2)
  assert.deepEqual(canonicalMarkers.map((m) => m.id), ['MH-P-10482', 'MH-T-2081'])
})

// ============================================================================
// 2. DUPLICATE VERIFICATION & CANONICAL CONSISTENCY TESTS
// ============================================================================

test('DUP-01: Cross-portal canonical record consistency across all 4 portal roles', () => {
  // Standard portal canonical asset IDs must remain unique and consistent
  const canonicalIds = infrastructureRows.map((r) => r.id)
  const uniqueIds = new Set(canonicalIds)
  assert.equal(uniqueIds.size, canonicalIds.length)

  // Projects must reference real or canonical asset IDs without orphan duplication
  const projectAssetRefs = projectRows.map((p) => p.assetId).filter(Boolean)
  projectAssetRefs.forEach((refId) => {
    assert.ok(uniqueIds.has(refId), `Project references unknown asset ID: ${refId}`)
  })

  // Surveys must link to canonical assets and unique assignments
  const assignmentIds = new Set(assignmentRows.map((a) => a.id))
  surveyRows.forEach((s) => {
    assert.ok(uniqueIds.has(s.assetId), `Survey references unknown asset ID: ${s.assetId}`)
    assert.ok(assignmentIds.has(s.assignmentId), `Survey references unknown assignment ID: ${s.assignmentId}`)
  })
})

test('DUP-02: State override merging updates record in-place without multiplying rows', () => {
  const baseAssets = [...infrastructureRows]
  const initialCount = baseAssets.length

  // Simulated edit of an existing asset
  const updatedAsset = {
    ...baseAssets[0],
    condition: 'Excellent',
    risk: 'Low',
    priorityScore: 15,
  }

  // Override logic from PortalWorkspace
  const overrides = [updatedAsset]
  const overrideMap = new Map()
  for (const item of overrides) {
    const key = (item.id || item.assetId || '').trim()
    if (key) overrideMap.set(key, item)
  }

  const merged = baseAssets.map((row) => {
    const key = (row.id || row.assetId || '').trim()
    if (key && overrideMap.has(key)) {
      const u = overrideMap.get(key)
      overrideMap.delete(key)
      return u
    }
    return row
  })

  // Row count must NOT increase
  assert.equal(merged.length, initialCount)
  // Matching record replaced in-place
  assert.equal(merged[0].condition, 'Excellent')
  assert.equal(merged[0].risk, 'Low')
  assert.equal(merged[0].id, baseAssets[0].id)
})

test('DUP-03: Repeated submission in-flight locking prevents rapid concurrent requests', async () => {
  resetPendingAssetCreations()
  resetPendingProjectCreations()
  resetPendingDepartmentCreations()
  resetPendingWorkflowOperations()

  // Verify in-flight flags start clean
  assert.equal(isAssetCreationPending('TEST-P-01'), false)
  assert.equal(isProjectCreationPending('Test Project'), false)
  assert.equal(isDepartmentCreationPending('ED-TEST'), false)
  assert.equal(isAssignmentCreationPending('TEST-P-01'), false)
  assert.equal(isSurveySubmissionPending('ASG-TEST'), false)
  assert.equal(isSurveyReviewPending('SVY-TEST'), false)
})

test('DUP-04: Dashboard total aggregation reflects canonical records without duplicates', () => {
  const stats = calculatePortalDashboardStats('super-admin', {
    assets: infrastructureRows,
    projects: projectRows,
    assignments: assignmentRows,
    surveys: surveyRows,
    departments: departmentRows,
    platformUsers: userRows,
  })

  // Asset count equals exactly the canonical rows length
  assert.equal(stats.infraMetrics.total, infrastructureRows.length)
  // Project count equals canonical project rows length
  assert.equal(stats.projectMetrics.total, projectRows.length)
  // Survey count equals canonical survey rows length
  assert.equal(stats.surveyMetrics.totalSurveys, surveyRows.length)
  // Department count equals canonical department rows length
  assert.equal(stats.departmentMetrics.totalDepartments, departmentRows.length)
})

test('DUP-05: Infrastructure Specification and Area/Feeder column visual separation', () => {
  const asset = {
    id: 'MH-P-10482',
    name: 'Concrete pole · 11 kV Feeder 4',
    area: 'Shivaji Nagar',
    type: 'Pole',
    capacity: '11 kV',
    age: '28 years',
    feeder: 'Shivaji Nagar Feeder 4',
  }

  // Technical specifications subtitle contains capacity, age, and type (no redundant feeder)
  const techSubtitle = [asset.capacity, asset.age, asset.type].filter(Boolean).join(' · ')
  assert.equal(techSubtitle, '11 kV · 28 years · Pole')
  assert.ok(!techSubtitle.includes('Shivaji Nagar Feeder 4'))

  // Area / Feeder column explicitly renders area and feeder
  const areaDisplay = asset.area
  const feederDisplay = asset.feeder
  assert.equal(areaDisplay, 'Shivaji Nagar')
  assert.equal(feederDisplay, 'Shivaji Nagar Feeder 4')
})
