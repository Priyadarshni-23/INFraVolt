import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { reverseGeocodeCoordinates } from '../services/addressGeocoding.js'
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  computeTrackingLookupKeys,
  generateComplaintReferenceNumber,
  normalizeContactPhone,
  rejectCitizenComplaint,
  sanitizePublicTrackingRecord,
  submitCitizenComplaint,
  updateDepartmentComplaintProgress,
  validateCitizenComplaintInput,
} from '../services/firebase/citizenComplaintService.js'
import {
  COMPLAINT_REFERENCE_IMAGES,
  FALLBACK_REFERENCE_IMAGE,
  REFERENCE_IMAGE_DISCLAIMER,
  getComplaintReferenceImage,
  getReferenceImageIdForCategory,
} from '../utils/complaintReferenceImages.js'
import {
  DEFAULT_SATELLITE_LAYER,
  DEFAULT_STREET_MAP_LAYER,
  MAP_LAYER_MODES,
  getMapLayerConfig,
  getSatelliteMapLayer,
} from '../utils/mapLayers.js'

const read = (relPath) => fs.readFileSync(path.resolve(relPath), 'utf8')

test('Citizen Portal routes are public and completely separated from LandingPage and AuthBoundary', () => {
  const routes = read('src/routes/AppRoutes.jsx')
  const landing = read('src/pages/Landing/LandingPage.jsx')
  const layout = read('src/pages/CitizenPortal/CitizenLayout.jsx')

  for (const routePath of ['/citizen', '/citizen/about', '/citizen/help', '/citizen/report', '/citizen/track']) {
    assert.match(routes, new RegExp(`path="${routePath}"`))
  }

  // Ensure /citizen routes sit before <AuthBoundary />
  const citizenIdx = routes.indexOf('path="/citizen"')
  const authBoundaryIdx = routes.indexOf('<Route element={<AuthBoundary />}>')
  assert.ok(citizenIdx !== -1 && authBoundaryIdx !== -1 && citizenIdx < authBoundaryIdx)

  // Original landing page must not contain citizen portal or complaint links
  assert.doesNotMatch(landing, /\/citizen|Citizen Portal|Report a Complaint|Track Complaint/i)

  // Citizen header must include Home, About, Help Us, Report a Complaint and exclude Login/Register/Sign Up
  assert.match(layout, /Home/)
  assert.match(layout, /About/)
  assert.match(layout, /Help Us/)
  assert.match(layout, /Report a Complaint/)
  assert.doesNotMatch(layout, />\s*(Login|Sign Up|Register|Create Account)\s*</i)
})

test('Help Us page includes genuine contact details and does not invent an office address', () => {
  const helpPage = read('src/pages/CitizenPortal/CitizenHelpPage.jsx')
  assert.match(helpPage, /helloinfravolt@gmail\.com/)
  assert.match(helpPage, /\+91 7539514865/)
  assert.match(helpPage, /Information to be provided/i)
})

test('validateCitizenComplaintInput enforces required fields, categories, coordinates, and spam honeypot', () => {
  const validPayload = {
    citizenName: 'Asha Kulkarni',
    citizenPhone: '+91 9876543210',
    citizenEmail: 'asha@example.com',
    title: 'Tilted distribution pole near market square',
    category: COMPLAINT_CATEGORIES[0],
    description: 'Concrete electric pole is tilting towards the footpath after heavy wind.',
    noticedAt: '2026-12-16T09:30',
    address: {
      houseNumber: '14B',
      street: 'MG Road',
      area: 'Shivaji Nagar',
      city: 'Pune',
      district: 'Pune',
      state: 'Maharashtra',
      postalCode: '411005',
    },
    coordinates: {
      latitude: 18.5204,
      longitude: 73.8567,
    },
  }

  const okResult = validateCitizenComplaintInput(validPayload)
  assert.deepEqual(okResult.errors, {})
  assert.equal(okResult.sanitized.citizenEmail, 'asha@example.com')
  assert.equal(okResult.sanitized.coordinates.latitude, 18.5204)

  // Reject invalid category & missing street
  const badResult = validateCitizenComplaintInput({
    ...validPayload,
    category: 'Unknown Issue',
    address: { ...validPayload.address, street: '' },
  })
  assert.ok(badResult.errors.category)
  assert.ok(badResult.errors.street)
  assert.equal(badResult.sanitized, null)

  // Reject out-of-range coordinates
  const badCoordResult = validateCitizenComplaintInput({
    ...validPayload,
    coordinates: { latitude: 120, longitude: 200 },
  })
  assert.ok(badCoordResult.errors.latitude)
  assert.ok(badCoordResult.errors.longitude)

  // Reject filled honeypot
  const botResult = validateCitizenComplaintInput({ ...validPayload, honeypot: 'http://spam.example' })
  assert.ok(botResult.errors.form)
})

test('Complaint categories automatically map to verified local reference images and fallback', () => {
  for (const category of COMPLAINT_CATEGORIES) {
    const refImg = getComplaintReferenceImage(category)
    assert.ok(refImg && refImg.id)
    assert.ok(refImg.src.startsWith('/complaint-references/'))
    assert.ok(refImg.fallbackSrc.startsWith('/complaint-references/'))
    assert.equal(refImg.disclaimer, REFERENCE_IMAGE_DISCLAIMER)
    assert.match(refImg.disclaimer, /Illustrative Reference Image – This is not an actual photograph of the reported location\./)
    assert.equal(getReferenceImageIdForCategory(category), refImg.id)
    assert.equal(getComplaintReferenceImage(refImg.id).category, category)

    // Verify local SVG file exists and contains valid SVG markup
    const assetPath = path.resolve('public', refImg.src.replace(/^\//, ''))
    assert.equal(fs.existsSync(assetPath), true)
    assert.match(fs.readFileSync(assetPath, 'utf8'), /<svg[\s\S]*viewBox=/)
  }

  // Distinct key categories resolve to dedicated reference image IDs
  assert.equal(getReferenceImageIdForCategory('Damaged electric pole'), 'damaged-pole')
  assert.equal(getReferenceImageIdForCategory('Fallen electric pole'), 'fallen-pole')
  assert.equal(getReferenceImageIdForCategory('Transformer problem'), 'transformer-problem')
  assert.equal(getReferenceImageIdForCategory('Exposed electrical wires'), 'exposed-wires')
  assert.equal(getReferenceImageIdForCategory('Damaged distribution box'), 'distribution-box')
  assert.equal(getReferenceImageIdForCategory('Underground cable problem'), 'underground-cable')
  assert.equal(getReferenceImageIdForCategory('Other electricity infrastructure issues'), 'other-infrastructure')

  // Unknown category or broken image falls back cleanly to local fallback illustration
  const unknownRef = getComplaintReferenceImage('Nonexistent category')
  assert.equal(unknownRef.id, FALLBACK_REFERENCE_IMAGE.id)
  assert.equal(unknownRef.src, FALLBACK_REFERENCE_IMAGE.src)
  assert.equal(Object.keys(COMPLAINT_REFERENCE_IMAGES).length, COMPLAINT_CATEGORIES.length)
})

test('Leaflet map keeps OSM default and provides NASA Satellite tiles with required attribution', () => {
  assert.equal(DEFAULT_STREET_MAP_LAYER.id, MAP_LAYER_MODES.MAP)
  assert.match(DEFAULT_STREET_MAP_LAYER.url, /tile\.openstreetmap\.org/)

  const defaultSat = getSatelliteMapLayer({})
  assert.equal(defaultSat.id, MAP_LAYER_MODES.SATELLITE)
  assert.equal(defaultSat.configured, true)
  assert.equal(defaultSat, DEFAULT_SATELLITE_LAYER)
  assert.equal(defaultSat.provider, 'NASA EOSDIS GIBS')
  assert.match(defaultSat.url, /gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/VIIRS_SNPP_CorrectedReflectance_TrueColor/)
  assert.match(defaultSat.attribution, /NASA EOSDIS GIBS/)
  assert.equal(defaultSat.maxNativeZoom, 8)

  const customSat = getMapLayerConfig(MAP_LAYER_MODES.SATELLITE, {
    VITE_SATELLITE_TILE_URL: 'https://tiles.example.com/{z}/{y}/{x}.jpg',
    VITE_SATELLITE_TILE_ATTRIBUTION: 'Custom Geo Imagery',
  })
  assert.equal(customSat.configured, true)
  assert.equal(customSat.url, 'https://tiles.example.com/{z}/{y}/{x}.jpg')
  assert.equal(customSat.attribution, 'Custom Geo Imagery')

  assert.equal(getSatelliteMapLayer({
    VITE_SATELLITE_TILE_URL: 'http://tiles.example.com/{z}/{y}/{x}.jpg',
    VITE_SATELLITE_TILE_ATTRIBUTION: 'Custom Geo Imagery',
  }).url, DEFAULT_SATELLITE_LAYER.url)
  assert.equal(getSatelliteMapLayer({
    VITE_SATELLITE_TILE_URL: 'https://tiles.example.com/{z}/{y}/{x}.jpg',
  }).url, DEFAULT_SATELLITE_LAYER.url)

  const mapCode = read('src/pages/CitizenPortal/ComplaintLocationMap.jsx')
  assert.match(mapCode, /Map/)
  assert.match(mapCode, /Satellite/)
  assert.match(mapCode, /maxNativeZoom: SATELLITE_MAP_LAYER\.maxNativeZoom/)
  assert.match(mapCode, /removeLayer/)
  assert.match(mapCode, /addTo\(map\)/)
  // Ensure layer switching useEffect does not reset marker or call setView
  const swapSection = mapCode.slice(mapCode.indexOf('// Swap tile layers'), mapCode.indexOf('}, [layerMode])'))
  assert.match(swapSection, /removeLayer/)
  assert.match(swapSection, /nextLayer\.addTo\(map\)/)
  assert.doesNotMatch(swapSection, /setView|markerRef\.current\.remove/)
})

test('Reference number generation and dual-factor SHA-256 tracking keys behave securely', async () => {
  const ref1 = generateComplaintReferenceNumber(new Date('2026-12-16T00:00:00Z'))
  const ref2 = generateComplaintReferenceNumber(new Date('2026-12-16T00:00:00Z'))
  assert.match(ref1, /^IVC-2026-[23456789A-HJ-NP-Z]{6}$/)
  assert.match(ref2, /^IVC-2026-[23456789A-HJ-NP-Z]{6}$/)
  assert.notEqual(ref1, ref2)

  assert.equal(normalizeContactPhone('+91 98765-43210'), '9876543210')

  const k1 = await computeTrackingLookupKeys(ref1, { phone: '+91 9876543210', email: 'USER@Example.com' })
  const k2 = await computeTrackingLookupKeys(ref1.toLowerCase(), { phone: '9876543210', email: 'user@example.com' })
  assert.match(k1.phoneKey, /^[0-9a-f]{64}$/)
  assert.match(k1.emailKey, /^[0-9a-f]{64}$/)
  assert.equal(k1.phoneKey, k2.phoneKey)
  assert.equal(k1.emailKey, k2.emailKey)

  const kWrongPhone = await computeTrackingLookupKeys(ref1, { phone: '9999999999' })
  assert.notEqual(k1.phoneKey, kWrongPhone.phoneKey)
})

test('sanitizePublicTrackingRecord strips private data and exposes rejectionReason only when Rejected', () => {
  const safeApproved = sanitizePublicTrackingRecord({
    referenceNumber: 'IVC-2026-ABCD23',
    category: 'Transformer problem',
    status: COMPLAINT_STATUSES.APPROVED,
    publicRemarks: 'Verified by Super Admin.',
    adminPrivateRemarks: 'SECRET ADMIN NOTE',
    citizenPhone: '9876543210',
    rejectionReason: 'Old draft reason',
    submittedAt: 1700000000000,
    updatedAt: 1700000100000,
  })
  assert.equal(safeApproved.adminPrivateRemarks, undefined)
  assert.equal(safeApproved.citizenPhone, undefined)
  assert.equal(safeApproved.rejectionReason, '')

  const safeRejected = sanitizePublicTrackingRecord({
    referenceNumber: 'IVC-2026-ABCD23',
    category: 'Transformer problem',
    status: COMPLAINT_STATUSES.REJECTED,
    rejectionReason: 'Duplicate report for the same feeder',
    submittedAt: 1700000000000,
    updatedAt: 1700000100000,
  })
  assert.equal(safeRejected.rejectionReason, 'Duplicate report for the same feeder')
})

test('reverseGeocodeCoordinates maps OpenStreetMap fields without inventing missing fields', async () => {
  const result = await reverseGeocodeCoordinates(
    { lat: 18.5204, lng: 73.8567 },
    async () => ({
      ok: true,
      async json() {
        return {
          address: {
            road: 'Jangli Maharaj Road',
            suburb: 'Shivajinagar',
            city: 'Pune',
            state: 'Maharashtra',
            postcode: '411004',
          },
        }
      },
    }),
  )

  assert.deepEqual(result, {
    houseNumber: '',
    street: 'Jangli Maharaj Road',
    area: 'Shivajinagar',
    city: 'Pune',
    district: '',
    state: 'Maharashtra',
    postalCode: '411004',
  })

  await assert.rejects(
    () => reverseGeocodeCoordinates({ lat: 18.5204, lng: 73.8567 }, async () => ({ ok: false })),
    /unavailable/i,
  )
})

test('Staff complaint workflow helpers reject missing rejection reason and unauthorized department updates', async () => {
  await assert.rejects(
    () => rejectCitizenComplaint(
      { id: 'CMP-123' },
      { uid: 'admin-1', role: 'super_admin', accountStatus: 'active' },
      { rejectionReason: 'no' },
      { db: {} },
    ),
    /rejection reason/i,
  )

  await assert.rejects(
    () => updateDepartmentComplaintProgress(
      { id: 'CMP-123', assignedDepartmentId: 'ED-A', assignedOrganizationId: 'ED-A' },
      { uid: 'dept-b', role: 'department', accountStatus: 'active', departmentId: 'ED-B', organizationId: 'ED-B' },
      { nextStatus: COMPLAINT_STATUSES.IN_PROGRESS, departmentRemarks: 'Crew dispatched' },
      { db: {} },
    ),
    /assigned to another department/i,
  )
})

test('Citizen Portal, Super Admin, and Department modules contain zero photo upload code and preserve GPS, manual pin, reference previews, and reviews', () => {
  const serviceCode = read('src/services/firebase/citizenComplaintService.js')
  const sharedCode = read('src/portals/components/CitizenComplaintShared.jsx')
  const reportCode = read('src/pages/CitizenPortal/CitizenReportPage.jsx')
  const adminCode = read('src/portals/components/SuperAdminComplaintsModule.jsx')
  const deptCode = read('src/portals/components/DepartmentComplaintsModule.jsx')
  const rulesText = read('storage.rules')

  for (const snippet of [
    /uploadBytesResumable/,
    /getDownloadURL/,
    /citizen_complaint_photos/,
    /complaintPhotoCompression/,
    /uploadComplaintPhotos/,
    /deleteUploadedComplaintPhotos/,
    /signInAnonymously/,
    /dataUrl/,
  ]) {
    assert.doesNotMatch(serviceCode, snippet)
    assert.doesNotMatch(sharedCode, snippet)
    assert.doesNotMatch(reportCode, snippet)
    assert.doesNotMatch(adminCode, snippet)
    assert.doesNotMatch(deptCode, snippet)
  }

  // Storage rules preserve staff document rules and exclude citizen_complaints uploads
  assert.match(rulesText, /match \/documents\/\{entityType\}\/\{entityId\}\/\{documentId\}\/\{filename\}/)
  assert.match(rulesText, /match \/verification_documents\//)
  assert.doesNotMatch(rulesText, /citizen_complaints/)

  // Report page retains GPS geolocation guard, manual map selection fallback, and category reference preview
  assert.match(reportCode, /navigator\?\.geolocation/)
  assert.match(reportCode, /lastGpsCoordsRef/)
  assert.match(reportCode, /handleMapSelect/)
  assert.match(reportCode, /ComplaintReferencePreview/)

  // Super Admin & Department render reference image preview (using REFERENCE_IMAGE_DISCLAIMER) and map preview
  assert.match(sharedCode, /REFERENCE_IMAGE_DISCLAIMER/)
  assert.match(sharedCode, /onError=/)
  assert.match(adminCode, /ComplaintReferencePreview/)
  assert.match(adminCode, /ComplaintLocationPreview/)
  assert.match(deptCode, /ComplaintReferencePreview/)
  assert.match(deptCode, /ComplaintLocationPreview/)
})

test('Floating Citizen AI assistant is mounted in CitizenLayout and absent from original LandingPage', () => {
  const layout = read('src/pages/CitizenPortal/CitizenLayout.jsx')
  const assistant = read('src/pages/CitizenPortal/CitizenAssistant.jsx')
  const landing = read('src/pages/Landing/LandingPage.jsx')

  assert.match(layout, /import CitizenAssistant from '\.\/CitizenAssistant\.jsx'/)
  assert.match(layout, /<CitizenAssistant \/>/)
  assert.match(assistant, /sendPublicChatMessage/)
  assert.match(assistant, /Sparkles/)
  assert.doesNotMatch(landing, /CitizenAssistant|LandingAssistant|infravolt-chat/)
})

test('submitCitizenComplaint succeeds without photos, stores referenceImageId only (no Base64/Storage URLs), and retry prevents duplicates', async () => {
  const complaintPayload = {
    citizenName: 'Meera Joshi',
    citizenPhone: '+91 9876543211',
    citizenEmail: 'meera@example.com',
    title: 'Tilted pole near substation lane',
    category: COMPLAINT_CATEGORIES[2], // Transformer problem
    description: 'Distribution transformer oil leak and heavy humming sound near residential lane.',
    noticedAt: '2026-12-16T08:30',
    address: {
      houseNumber: '8',
      street: 'FC Road',
      area: 'Deccan',
      city: 'Pune',
      district: 'Pune',
      state: 'Maharashtra',
      postalCode: '411004',
    },
    coordinates: { latitude: 18.5204, longitude: 73.8567 },
  }

  const mockDb = { _mock: true }

  // 1. Network failure surfaces error clearly so user can retry safely
  await assert.rejects(
    () => submitCitizenComplaint(complaintPayload, {
      complaintId: 'CMP-TEST-NOPHOTO-01',
      referenceNumber: 'IVC-2026-NOPH01',
      db: mockDb,
      refFn: (d) => ({ _db: d }),
      updateFn: async () => {
        const err = new Error('network error')
        err.code = 'NETWORK_ERROR'
        throw err
      },
    }),
    (err) => err.code === 'NETWORK_ERROR' || err.code === 'database/network-failed',
  )

  // 2. Retry with same draft ID creates single clean complaint with referenceImageId and ZERO photo fields
  const writtenComplaintIds = []
  const result = await submitCitizenComplaint(complaintPayload, {
    complaintId: 'CMP-TEST-NOPHOTO-01',
    referenceNumber: 'IVC-2026-NOPH01',
    db: mockDb,
    refFn: (d) => ({ _db: d }),
    updateFn: async (_ref, updates) => {
      const complaintEntry = Object.entries(updates).find(([k]) => k.startsWith('citizen_complaints/'))
      assert.ok(complaintEntry)
      const record = complaintEntry[1]
      writtenComplaintIds.push(record.id)

      assert.equal(Object.keys(updates).some((k) => k.startsWith('citizen_complaint_photos/')), false)
      assert.equal(record.referenceImageId, 'transformer-problem')
      assert.equal(record.photos, undefined)
      assert.equal(record.photoCount, undefined)
      assert.equal(record.dataUrl, undefined)
      assert.equal(record.storagePath, undefined)
      assert.equal(record.downloadURL, undefined)
    },
  })

  assert.deepEqual(writtenComplaintIds, ['CMP-TEST-NOPHOTO-01'])
  assert.equal(result.complaintId, 'CMP-TEST-NOPHOTO-01')
  assert.equal(result.referenceNumber, 'IVC-2026-NOPH01')
  assert.equal(result.referenceImageId, 'transformer-problem')
})
