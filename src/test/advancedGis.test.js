import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateSpatialInsights,
  DEFAULT_PUNE_BOUNDS,
  filterInfrastructure,
  PRESET_PIN_POSITIONS,
  projectCoordinatesToSvg,
  validateCoordinates,
} from '../services/firebase/infrastructureService.js'

test('1. GIS Coordinate Validation: verifies coordinate validity and extracts numbers', () => {
  // Valid string
  const v1 = validateCoordinates('18.5308, 73.8475')
  assert.equal(v1.isValid, true)
  assert.equal(v1.lat, 18.5308)
  assert.equal(v1.lng, 73.8475)

  // Valid object
  const v2 = validateCoordinates({ lat: 18.5136, lng: 73.8791 })
  assert.equal(v2.isValid, true)
  assert.equal(v2.lat, 18.5136)
  assert.equal(v2.lng, 73.8791)

  // Invalid out of bounds
  const v3 = validateCoordinates('92.0, 73.8475')
  assert.equal(v3.isValid, false)
  assert.equal(v3.lat, null)

  // Missing or malformed
  const v4 = validateCoordinates('')
  assert.equal(v4.isValid, false)
  const v5 = validateCoordinates(null)
  assert.equal(v5.isValid, false)
})

test('2. GIS Spatial Insights: calculates regional clustering and critical hotspot counts', () => {
  const assets = [
    { id: 'MH-P-10482', assetId: 'MH-P-10482', area: 'Shivaji Nagar', risk: 'Critical', condition: 'Poor', priorityScore: 94, coordinates: '18.5308, 73.8475' },
    { id: 'MH-T-2081', assetId: 'MH-T-2081', area: 'Camp Area', risk: 'High', condition: 'Fair', priorityScore: 86, coordinates: '18.5136, 73.8791', maintenance: 'Oil leak' },
    { id: 'MH-L-0376', assetId: 'MH-L-0376', area: 'Kothrud', risk: 'Medium', condition: 'Good', priorityScore: 40, coordinates: '18.5074, 73.8077' },
    { id: 'MH-P-10519', assetId: 'MH-P-10519', area: 'Shivaji Nagar', risk: 'Low', condition: 'Good', priorityScore: 30, coordinates: '18.5310, 73.8480' },
  ]
  const projects = [
    { id: 'PRJ-2401', assetId: 'MH-P-10482', status: 'Ongoing' },
  ]
  const surveys = [
    { id: 'SVY-4108', assetId: 'MH-P-10482', coordinates: '18.5308, 73.8475' },
  ]

  const insights = calculateSpatialInsights(assets, projects, surveys)
  assert.equal(insights.totalAssets, 4)
  assert.equal(insights.totalWithCoordinates, 4)

  // Area clustering
  assert.equal(insights.byArea['Shivaji Nagar'].count, 2)
  assert.equal(insights.byArea['Shivaji Nagar'].critical, 1)
  assert.equal(insights.byArea['Camp Area'].count, 1)
  assert.equal(insights.byArea['Camp Area'].maintenance, 1)

  // Hotspots
  assert.equal(insights.criticalLocations.length, 1)
  assert.equal(insights.criticalLocations[0].id, 'MH-P-10482')

  assert.equal(insights.maintenanceLocations.length, 2) // MH-P-10482 (poor/critical) and MH-T-2081 (high/maintenance)

  // Cross-entity links
  assert.equal(insights.linkedProjectCount, 1)
  assert.equal(insights.surveysWithCoordinates.length, 1)
})

test('3. Advanced GIS Filtering: filters by asset condition and maintenance requirements', () => {
  const assets = [
    { id: 'A1', area: 'Shivaji Nagar', type: 'Pole', risk: 'Critical', condition: 'Poor', priorityScore: 94 },
    { id: 'A2', area: 'Camp Area', type: 'Transformer', risk: 'High', condition: 'Fair', priorityScore: 86, maintenance: 'Oil change needed' },
    { id: 'A3', area: 'Kothrud', type: 'Pole', risk: 'Low', condition: 'Good', priorityScore: 30 },
  ]

  // Filter by condition
  const poorAssets = filterInfrastructure(assets, { condition: 'Poor' })
  assert.equal(poorAssets.length, 1)
  assert.equal(poorAssets[0].id, 'A1')

  // Filter by maintenance required only
  const maintenanceAssets = filterInfrastructure(assets, { maintenanceOnly: true })
  assert.equal(maintenanceAssets.length, 2) // A1 (score 94) and A2 (maintenance note)

  // Filter by linked project assets only
  const linkedAssets = filterInfrastructure(assets, { linkedAssetIds: ['A1'] })
  assert.equal(linkedAssets.length, 1)
  assert.equal(linkedAssets[0].id, 'A1')
})

test('4. GIS SVG Projection: ensures all Pune urban coordinates project reliably onto canvas', () => {
  // Test boundary corners
  const nwCorner = projectCoordinatesToSvg(`${DEFAULT_PUNE_BOUNDS.maxLat}, ${DEFAULT_PUNE_BOUNDS.minLng}`)
  assert.ok(nwCorner.x >= 70 && nwCorner.x <= 100)
  assert.ok(nwCorner.y >= 55 && nwCorner.y <= 90)

  const seCorner = projectCoordinatesToSvg(`${DEFAULT_PUNE_BOUNDS.minLat}, ${DEFAULT_PUNE_BOUNDS.maxLng}`)
  assert.ok(seCorner.x >= 700 && seCorner.x <= 750)
  assert.ok(seCorner.y >= 380 && seCorner.y <= 420)

  // Preset pins remain intact
  assert.deepEqual(
    projectCoordinatesToSvg('18.5308, 73.8475', 'MH-P-10482'),
    PRESET_PIN_POSITIONS['MH-P-10482']
  )
})
