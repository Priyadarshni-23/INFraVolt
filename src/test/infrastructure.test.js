import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  parseCoordinates,
  projectCoordinatesToSvg,
  filterInfrastructure,
  createInfrastructureAsset,
  updateInfrastructureAsset,
  getInfrastructure,
  PRESET_PIN_POSITIONS,
  DEFAULT_PUNE_BOUNDS,
} from '../services/firebase/infrastructureService.js'

test('1. Coordinate parsing: handles strings, objects, and edge cases safely without throwing', () => {
  // Comma-separated string
  const c1 = parseCoordinates('18.5308, 73.8475')
  assert.deepEqual(c1, { lat: 18.5308, lng: 73.8475 })

  // Whitespace separated string
  const c2 = parseCoordinates('18.5136 73.8791')
  assert.deepEqual(c2, { lat: 18.5136, lng: 73.8791 })

  // Object with lat/lng
  const c3 = parseCoordinates({ lat: 18.5074, lng: 73.8077 })
  assert.deepEqual(c3, { lat: 18.5074, lng: 73.8077 })

  // Object with latitude/longitude
  const c4 = parseCoordinates({ latitude: 18.5590, longitude: 73.8073 })
  assert.deepEqual(c4, { lat: 18.5590, lng: 73.8073 })

  // Out of bounds values return null
  assert.equal(parseCoordinates('95.0, 73.8475'), null)
  assert.equal(parseCoordinates('18.5308, 195.0'), null)

  // Malformed or empty inputs return null gracefully
  assert.equal(parseCoordinates(''), null)
  assert.equal(parseCoordinates('invalid-text'), null)
  assert.equal(parseCoordinates(null), null)
  assert.equal(parseCoordinates(undefined), null)
  assert.equal(parseCoordinates({}), null)
})

test('2. SVG projection: correctly projects GPS coordinates and falls back gracefully', () => {
  // Bounding box configuration integrity
  assert.ok(DEFAULT_PUNE_BOUNDS.minLat < DEFAULT_PUNE_BOUNDS.maxLat)
  assert.ok(DEFAULT_PUNE_BOUNDS.minLng < DEFAULT_PUNE_BOUNDS.maxLng)

  // Known preset asset ID returns canonical preset coordinates
  const presetPos = projectCoordinatesToSvg('18.5308, 73.8475', 'MH-P-10482')
  assert.deepEqual(presetPos, PRESET_PIN_POSITIONS['MH-P-10482'])

  // Arbitrary coordinate inside Pune bounds projects inside SVG canvas bounds (800x450)
  const arbitrary = projectCoordinatesToSvg('18.5200, 73.8500', 'CUSTOM-01')
  assert.ok(arbitrary.x >= 70 && arbitrary.x <= 730, `X coordinate ${arbitrary.x} must be within canvas bounds`)
  assert.ok(arbitrary.y >= 55 && arbitrary.y <= 395, `Y coordinate ${arbitrary.y} must be within canvas bounds`)

  // Missing or unparseable coordinates fall back to safe canvas location without crashing
  const fallback = projectCoordinatesToSvg('not-coords', 'UNKNOWN-99')
  assert.ok(!Number.isNaN(fallback.x))
  assert.ok(!Number.isNaN(fallback.y))
  assert.ok(fallback.x >= 0 && fallback.x <= 800)
  assert.ok(fallback.y >= 0 && fallback.y <= 450)
})

test('3. Infrastructure filtering: supports area, type, risk, and text search', () => {
  const sampleAssets = [
    { id: 'A1', assetId: 'A1', name: 'Pole 1', area: 'Shivaji Nagar', type: 'Pole', risk: 'Critical', feeder: 'Feeder 1' },
    { id: 'A2', assetId: 'A2', name: 'Transformer 1', area: 'Camp Area', type: 'Transformer', risk: 'High', feeder: 'Feeder 2' },
    { id: 'A3', assetId: 'A3', name: 'Line 1', area: 'Shivaji Nagar', type: 'Electrical line', risk: 'Low', feeder: 'Feeder 1' },
  ]

  // Filter by area
  const areaFiltered = filterInfrastructure(sampleAssets, { area: 'Shivaji Nagar' })
  assert.equal(areaFiltered.length, 2)
  assert.ok(areaFiltered.every((a) => a.area === 'Shivaji Nagar'))

  // Filter by type
  const typeFiltered = filterInfrastructure(sampleAssets, { type: 'Transformer' })
  assert.equal(typeFiltered.length, 1)
  assert.equal(typeFiltered[0].id, 'A2')

  // Filter by risk
  const riskFiltered = filterInfrastructure(sampleAssets, { risk: 'Critical' })
  assert.equal(riskFiltered.length, 1)
  assert.equal(riskFiltered[0].id, 'A1')

  // Search text by name or ID
  const searchFiltered = filterInfrastructure(sampleAssets, { search: 'Transformer' })
  assert.equal(searchFiltered.length, 1)
  assert.equal(searchFiltered[0].id, 'A2')
})

test('4. Asset creation validation: enforces required fields and authentication', async () => {
  const fakeAuth = { uid: 'ENG-9999', displayName: 'Lead Engineer', role: 'engineer' }

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'MH-P-9999', name: 'Test Pole', area: 'Baner', type: 'Pole' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects missing assetId
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: '', name: 'Test Pole', area: 'Baner', type: 'Pole' }, fakeAuth),
    /Asset ID is required/,
  )

  // Rejects missing name
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'MH-P-9999', name: '', area: 'Baner', type: 'Pole' }, fakeAuth),
    /Infrastructure Specification \/ Name is required/,
  )

  // Rejects missing area
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'MH-P-9999', name: 'Test Pole', area: '', type: 'Pole' }, fakeAuth),
    /Area \/ Location is required/,
  )

  // Rejects missing type
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'MH-P-9999', name: 'Test Pole', area: 'Baner', type: '' }, fakeAuth),
    /Infrastructure Type/,
  )

  // Without live DB, assertDatabase throws
  await assert.rejects(
    async () => createInfrastructureAsset({ assetId: 'MH-P-9999', name: 'Test Pole', area: 'Baner', type: 'Pole' }, fakeAuth),
    /Firebase Realtime Database is not configured/,
  )
})

test('5. Asset update & retrieval validation: asserts database and parameters', async () => {
  const fakeAuth = { uid: 'ENG-9999', displayName: 'Lead Engineer' }

  // Rejects missing asset ID on retrieval
  await assert.rejects(
    async () => getInfrastructure(''),
    /Valid Asset ID is required/,
  )

  // Rejects missing asset ID on update
  await assert.rejects(
    async () => updateInfrastructureAsset('', { condition: 'Good' }, fakeAuth),
    /Valid Asset ID is required/,
  )

  // Database unconfigured
  await assert.rejects(
    async () => getInfrastructure('MH-P-10482'),
    /Firebase Realtime Database is not configured/,
  )

  await assert.rejects(
    async () => updateInfrastructureAsset('MH-P-10482', { condition: 'Good' }, fakeAuth),
    /Firebase Realtime Database is not configured/,
  )
})

test('6. Shared single source of truth: GIS marker data matches Infrastructure Registry format', () => {
  const canonicalAsset = {
    id: 'MH-P-10482',
    assetId: 'MH-P-10482',
    name: 'Concrete pole · 11 kV Feeder 4',
    area: 'Shivaji Nagar',
    type: 'Pole',
    condition: 'Poor',
    risk: 'Critical',
    capacity: '11 kV',
    coordinates: '18.5308, 73.8475',
    feeder: 'Shivaji Nagar Feeder 4',
    priorityScore: 94,
    detail: 'Severe pole lean (14°) toward roadway.',
  }

  // GIS module expects id, name, area, type, risk, coordinates
  assert.ok(canonicalAsset.id)
  assert.ok(canonicalAsset.assetId)
  assert.ok(canonicalAsset.coordinates)
  assert.ok(canonicalAsset.risk)

  // Coordinates are parseable
  const parsed = parseCoordinates(canonicalAsset.coordinates)
  assert.ok(parsed)
  assert.equal(typeof parsed.lat, 'number')
  assert.equal(typeof parsed.lng, 'number')

  // SVG projection succeeds
  const svgPos = projectCoordinatesToSvg(canonicalAsset.coordinates, canonicalAsset.id)
  assert.ok(typeof svgPos.x === 'number' && typeof svgPos.y === 'number')
})

test('7. Database rules: static validation of /infrastructure security rules', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const infraRules = rulesJson.rules.infrastructure

  assert.ok(infraRules, 'infrastructure rule node exists')
  assert.ok(infraRules['.read'].includes("auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'"), 'All active users can read infrastructure')
  assert.ok(infraRules['.indexOn'].includes('status'))
  assert.ok(infraRules['.indexOn'].includes('area'))

  const assetRule = infraRules.$assetId
  assert.ok(assetRule, '$assetId child wildcard exists')
  assert.ok(assetRule['.write'].includes('super_admin') && assetRule['.write'].includes('engineer') && assetRule['.write'].includes('department'), 'Authorized operational roles can write')
  assert.ok(!assetRule['.write'].includes('field_surveyor'), 'Field surveyors cannot modify infrastructure registry directly')
  assert.ok(assetRule['.validate'].includes("newData.hasChildren(['id', 'assetId', 'name', 'type', 'status'])"), 'Validates required schema fields')
})
