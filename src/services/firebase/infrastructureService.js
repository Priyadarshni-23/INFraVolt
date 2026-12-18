import {
  child,
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  update,
} from 'firebase/database'
import { auth, database } from './firebaseConfig.js'
import { classifyDatabaseError } from './profileService.js'
import {
  createAuditLog,
  multiPathUpdate,
  snapshotToArray,
} from './dbService.js'
import { requireAuthenticatedUid } from './workflowService.js'
import { createNotification } from './notificationService.js'
import { assertOperationalSubscriptionAccess } from './subscriptionService.js'
import { getVerifiedUserDepartmentId } from './ownershipService.js'

/**
 * In-flight operation lock to prevent duplicate asset creations from rapid repeated clicks or concurrent requests.
 */
const pendingAssetCreations = new Set()

export function isAssetCreationPending(assetId) {
  return pendingAssetCreations.has((assetId || '').trim())
}

export function resetPendingAssetCreations() {
  pendingAssetCreations.clear()
}

/**
 * Standard Pune Urban geographic bounding box for GIS coordinate projection.
 */
export const DEFAULT_PUNE_BOUNDS = {
  minLat: 18.44,
  maxLat: 18.64,
  minLng: 73.72,
  maxLng: 73.96,
}

/**
 * Known baseline SVG canvas coordinates for canonical infrastructure assets.
 */
export const PRESET_PIN_POSITIONS = {
  'MH-P-10482': { x: 340, y: 190, area: 'Shivaji Nagar' },
  'MH-T-2081': { x: 520, y: 310, area: 'Camp Area' },
  'MH-L-0376': { x: 210, y: 340, area: 'Kothrud' },
  'MH-P-10391': { x: 280, y: 120, area: 'Aundh Road' },
  'MH-C-0982': { x: 380, y: 280, area: 'Deccan' },
  'MH-T-2190': { x: 150, y: 90, area: 'Baner' },
  'MH-P-10519': { x: 670, y: 320, area: 'Hadapsar' },
  'MH-L-0412': { x: 620, y: 110, area: 'Viman Nagar' },
}

/**
 * Safely parses coordinate strings or objects into numeric latitude/longitude.
 * Never throws an exception on malformed inputs; returns null instead.
 *
 * @param {string|{lat?: number, lng?: number, latitude?: number, longitude?: number}|null} coordInput
 * @returns {{lat: number, lng: number}|null}
 */
export function parseCoordinates(coordInput) {
  if (!coordInput) return null

  if (typeof coordInput === 'object') {
    const lat = Number(coordInput.lat ?? coordInput.latitude)
    const lng = Number(coordInput.lng ?? coordInput.longitude ?? coordInput.lon)
    if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng }
    }
    return null
  }

  if (typeof coordInput === 'string') {
    const trimmed = coordInput.trim()
    const parts = trimmed.split(/[\s,]+/).filter(Boolean)
    if (parts.length >= 2) {
      const lat = parseFloat(parts[0])
      const lng = parseFloat(parts[1])
      if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat, lng }
      }
    }
  }

  return null
}

/**
 * Translates geographic coordinates (lat/lng) into 2D SVG canvas coordinates (x, y).
 * Falls back to preset pin positions or deterministic canvas hashing to prevent UI crashes.
 *
 * @param {string|Object} coordInput - Coordinate value.
 * @param {string} [assetId] - Optional asset identifier for preset or fallback resolution.
 * @param {typeof DEFAULT_PUNE_BOUNDS} [bounds] - Geographic bounding box.
 * @returns {{x: number, y: number}}
 */
export function projectCoordinatesToSvg(coordInput, assetId = null, bounds = DEFAULT_PUNE_BOUNDS) {
  if (assetId && PRESET_PIN_POSITIONS[assetId]) {
    return { ...PRESET_PIN_POSITIONS[assetId] }
  }

  const coords = parseCoordinates(coordInput)
  if (!coords) {
    if (assetId) {
      let hash = 0
      for (let i = 0; i < assetId.length; i++) hash = (hash << 5) - hash + assetId.charCodeAt(i)
      const x = 120 + Math.abs(hash % 560)
      const y = 90 + Math.abs((hash >> 3) % 270)
      return { x, y }
    }
    return { x: 400, y: 225 }
  }

  const width = 800
  const height = 450
  const paddingX = 70
  const paddingY = 55

  const latSpan = bounds.maxLat - bounds.minLat || 0.2
  const lngSpan = bounds.maxLng - bounds.minLng || 0.24

  const latNorm = (coords.lat - bounds.minLat) / latSpan
  const lngNorm = (coords.lng - bounds.minLng) / lngSpan

  const clampedLat = Math.max(0, Math.min(1, latNorm))
  const clampedLng = Math.max(0, Math.min(1, lngNorm))

  const x = Math.round(paddingX + clampedLng * (width - 2 * paddingX))
  const y = Math.round(height - paddingY - clampedLat * (height - 2 * paddingY))

  return { x, y }
}

/**
 * Subscribes to the real-time infrastructure asset registry at `/infrastructure`.
 *
 * @param {(assets: Array<Object>) => void} onData - Callback receiving parsed assets.
 * @param {(err: Error) => void} [onError] - Error callback.
 * @returns {() => void} Teardown unsubscribe function.
 */
export function subscribeInfrastructure(onData, onError, options = {}) {
  if (!database) {
    console.warn('[infrastructureService] Firebase Realtime Database is not configured.')
    return () => {}
  }

  const infraRef = child(ref(database), 'infrastructure')
  let infraQuery = infraRef
  if (!options.isSuperAdmin) {
    if (!options.departmentId) {
      const error = new Error('A verified department ID is required to load infrastructure.')
      error.code = 'permission-denied'
      if (onError) onError(error)
      return () => {}
    }
    infraQuery = query(infraRef, orderByChild('departmentId'), equalTo(options.departmentId))
  }
  const unsubscribe = onValue(
    infraQuery,
    (snapshot) => {
      onData(snapshotToArray(snapshot))
    },
    (err) => {
      const classified = classifyDatabaseError(err)
      if (onError) onError(classified)
      else console.error('[infrastructureService] subscribeInfrastructure error:', classified)
    },
  )

  return () => {
    if (typeof unsubscribe === 'function') unsubscribe()
  }
}

/**
 * Retrieves a single infrastructure asset by ID from `/infrastructure/{assetId}`.
 *
 * @param {string} assetId - Target asset ID.
 * @returns {Promise<Object|null>}
 */
export async function getInfrastructure(assetId) {
  if (!assetId || typeof assetId !== 'string' || !assetId.trim()) {
    throw new Error('Valid Asset ID is required.')
  }
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    const targetRef = child(ref(database), `infrastructure/${assetId.trim()}`)
    const snap = await get(targetRef)
    if (!snap.exists()) return null
    return { id: snap.key, ...snap.val() }
  } catch (error) {
    throw classifyDatabaseError(error)
  }
}

/**
 * Creates and persists a new infrastructure asset record under `/infrastructure/{assetId}`.
 * Enforces authentication, required schema fields, and strict duplicate prevention.
 *
 * @param {Object} assetData - Asset attributes.
 * @param {string} assetData.assetId - Unique Asset ID (e.g., 'MH-P-10520').
 * @param {string} assetData.name - Specification/Title.
 * @param {string} assetData.area - Geographic area/feeder.
 * @param {string} assetData.type - Asset type ('Pole', 'Transformer', 'Electrical line', 'Underground cable').
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>} Created asset record.
 */
export async function createInfrastructureAsset(assetData, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Infrastructure asset creation')
  }
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Authorized User'
  const actorRole = currentUser?.role || 'engineer'

  const assetId = (assetData.assetId || assetData.id || '').trim()
  if (!assetId) {
    throw new Error('Asset ID is required (e.g. MH-P-10520).')
  }
  if (!assetData.name || !assetData.name.trim()) {
    throw new Error('Infrastructure Specification / Name is required.')
  }
  if (!assetData.area || !assetData.area.trim()) {
    throw new Error('Area / Location is required.')
  }
  if (!assetData.type || !assetData.type.trim()) {
    throw new Error('Infrastructure Type (Pole, Transformer, Line, Cable) is required.')
  }

  // Guard against rapid duplicate submission / in-flight concurrency
  if (pendingAssetCreations.has(assetId)) {
    throw new Error(`Creation of asset '${assetId}' is already in progress. Duplicate operation prevented.`)
  }
  pendingAssetCreations.add(assetId)

  if (!database) {
    pendingAssetCreations.delete(assetId)
    throw new Error('Firebase Realtime Database is not configured.')
  }

  try {
    const departmentId = await getVerifiedUserDepartmentId(currentUser, {
      requestedDepartmentId: assetData.departmentId || null,
    })

    // Use the department-scoped query allowed by RTDB rules; direct reads of missing asset keys are denied.
    const existingAssetsQuery = query(
      ref(database, 'infrastructure'),
      orderByChild('departmentId'),
      equalTo(departmentId),
    )
    const existingAssetsSnap = await get(existingAssetsQuery)
    if (snapshotToArray(existingAssetsSnap).some((asset) => (asset.assetId || asset.id) === assetId)) {
      throw new Error(`Asset ID '${assetId}' already exists in Infrastructure Registry. Duplicates are not allowed.`)
    }

    const targetRef = child(ref(database), `infrastructure/${assetId}`)
    const now = Date.now()
    const payload = {
      id: assetId,
      assetId: assetId,
      name: assetData.name.trim(),
      area: assetData.area.trim(),
      type: assetData.type.trim(),
      capacity: assetData.capacity?.trim() || '11 kV',
      condition: assetData.condition?.trim() || 'Fair',
      risk: assetData.risk?.trim() || 'Medium',
      status: assetData.status?.trim() || 'Active',
      age: assetData.age?.trim() || '5 years',
      coordinates: assetData.coordinates?.trim() || '18.5308, 73.8475',
      feeder: assetData.feeder?.trim() || `${assetData.area.trim()} Feeder 1`,
      detail: assetData.detail?.trim() || assetData.maintenance?.trim() || 'Standard infrastructure asset entry.',
      maintenance: assetData.maintenance?.trim() || 'Routine inspection pending',
      assessed: assetData.assessed?.trim() || 'Today',
      priorityScore: Number(assetData.priorityScore) || 50,
      createdAt: now,
      updatedAt: now,
      createdByUid: actorUid,
      createdByName: actorName,
      departmentId,
      departmentOwnershipVerifiedBy: actorUid,
      departmentOwnershipVerifiedAt: now,
    }

    await update(targetRef, payload)

    // Write audit log
    createAuditLog({
      action: 'INFRASTRUCTURE_ASSET_CREATED',
      targetId: assetId,
      targetType: 'infrastructure',
      details: `Added new ${payload.type} asset ${payload.assetId} in ${payload.area}`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[infrastructureService] Audit log write skipped:', e?.message))

    return payload
  } catch (error) {
    // Preserve domain, validation, ownership, and profile errors without blanket re-classification
    if (
      error?.code?.startsWith('profile/')
      || error?.code?.startsWith('department/')
      || error?.code?.startsWith('auth/')
      || error?.code === 'permission-denied'
      || error?.message?.includes('already exists')
      || error?.message?.includes('is required')
      || error?.message?.includes('Subscription')
      || error?.message?.includes('department')
      || error?.message?.includes('profile')
    ) {
      throw error
    }
    const code = String(error?.code || error?.message || '')
    if (code.includes('PERMISSION_DENIED') || code === 'permission-denied') {
      const permErr = new Error(`Firebase Realtime Database denied permission to register infrastructure asset '${assetId}'. Check database security rules and account authorization.`)
      permErr.code = 'database/permission-denied'
      throw permErr
    }
    if (
      code.includes('DISCONNECTED')
      || code.includes('NETWORK_ERROR')
      || code.includes('CLIENT_OFFLINE')
      || ['unavailable', 'deadline-exceeded', 'cancelled', 'database/network-failed'].includes(code)
    ) {
      const netErr = new Error(`Infrastructure asset '${assetId}' could not be registered due to a database network connection failure. Check your connection and retry.`)
      netErr.code = 'database/network-failed'
      throw netErr
    }
    throw error
  } finally {
    pendingAssetCreations.delete(assetId)
  }
}

/**
 * Updates an existing infrastructure asset at `/infrastructure/{assetId}`.
 *
 * @param {string} assetId - Target asset ID.
 * @param {Object} updates - Fields to update.
 * @param {Object} [currentUser] - Authenticated caller identity.
 * @returns {Promise<Object>}
 */
export async function updateInfrastructureAsset(assetId, updates, currentUser = null) {
  const actorUid = requireAuthenticatedUid(currentUser)
  if (currentUser?.subscription) {
    assertOperationalSubscriptionAccess(currentUser.subscription, currentUser.role, 'Infrastructure asset update')
  }
  const actorName = currentUser?.displayName || currentUser?.name || auth?.currentUser?.displayName || 'Authorized User'
  const actorRole = currentUser?.role || 'engineer'

  if (!assetId || typeof assetId !== 'string' || !assetId.trim()) {
    throw new Error('Valid Asset ID is required.')
  }
  if (!database) {
    throw new Error('Firebase Realtime Database is not configured.')
  }

  const cleanAssetId = assetId.trim()
  const now = Date.now()
  const pathUpdates = {}

  const updatesDepartment = Object.prototype.hasOwnProperty.call(updates || {}, 'departmentId')
  let departmentId = updates?.departmentId
  if (updatesDepartment) {
    if ((currentUser?.role || currentUser?.rawRole || '').toLowerCase().replace(/-/g, '_') !== 'super_admin') {
      const error = new Error('Only Super Admin may update asset department ownership.')
      error.code = 'permission-denied'
      throw error
    }
    departmentId = await getVerifiedUserDepartmentId(currentUser, { requestedDepartmentId: departmentId })
    pathUpdates[`infrastructure/${cleanAssetId}/departmentOwnershipVerifiedBy`] = actorUid
    pathUpdates[`infrastructure/${cleanAssetId}/departmentOwnershipVerifiedAt`] = now
  }

  Object.entries({ ...updates, ...(updatesDepartment ? { departmentId } : {}) }).forEach(([key, val]) => {
    if (key !== 'id' && key !== 'assetId' && key !== 'createdAt') {
      pathUpdates[`infrastructure/${cleanAssetId}/${key}`] = val
    }
  })
  pathUpdates[`infrastructure/${cleanAssetId}/updatedAt`] = now

  try {
    await multiPathUpdate(pathUpdates)

    createAuditLog({
      action: 'INFRASTRUCTURE_ASSET_UPDATED',
      targetId: cleanAssetId,
      targetType: 'infrastructure',
      details: `Updated attributes for ${cleanAssetId}: ${Object.keys(updates).join(', ')}`,
      actorUid,
      actorName,
      actorRole,
      status: 'Completed',
    }).catch((e) => console.warn('[infrastructureService] Audit log write skipped:', e?.message))

    // Notify responsible engineer/assignee if asset status is Critical or Needs Maintenance
    const recipientUid = updates?.assignedToUid || updates?.engineerUid || updates?.responsibleEngineerUid
    const isCritical = updates.condition === 'Critical' || updates.status === 'Needs Maintenance' || updates.risk === 'High'
    if (recipientUid && isCritical) {
      createNotification(
        {
          recipientUid,
          title: 'Infrastructure Maintenance Alert',
          message: `Asset ${cleanAssetId} requires urgent attention: ${updates.condition || updates.status || updates.risk} flagged.`,
          type: 'asset_alert',
          relatedEntityType: 'infrastructure',
          relatedEntityId: cleanAssetId,
        },
        currentUser,
      ).catch((e) => console.warn('[infrastructureService] Notification dispatch skipped:', e?.message))
    }

    return { assetId: cleanAssetId, ...updates, updatedAt: now }
  } catch (error) {
    if (
      error?.code?.startsWith('profile/')
      || error?.code?.startsWith('department/')
      || error?.code?.startsWith('auth/')
      || error?.code === 'permission-denied'
      || error?.message?.includes('is required')
      || error?.message?.includes('Subscription')
    ) {
      throw error
    }
    const code = String(error?.code || error?.message || '')
    if (code.includes('PERMISSION_DENIED') || code === 'permission-denied') {
      const permErr = new Error(`Firebase Realtime Database denied permission to update infrastructure asset '${cleanAssetId}'.`)
      permErr.code = 'database/permission-denied'
      throw permErr
    }
    if (
      code.includes('DISCONNECTED')
      || code.includes('NETWORK_ERROR')
      || code.includes('CLIENT_OFFLINE')
      || ['unavailable', 'deadline-exceeded', 'cancelled', 'database/network-failed'].includes(code)
    ) {
      const netErr = new Error(`Infrastructure asset '${cleanAssetId}' could not be updated due to a database network connection failure.`)
      netErr.code = 'database/network-failed'
      throw netErr
    }
    throw error
  }
}

/**
 * Validates whether coordinates are valid geographic latitude and longitude.
 *
 * @param {string|Object} coordInput
 * @returns {{isValid: boolean, lat: number|null, lng: number|null, error?: string}}
 */
export function validateCoordinates(coordInput) {
  const parsed = parseCoordinates(coordInput)
  if (!parsed) {
    return { isValid: false, lat: null, lng: null, error: 'Invalid or missing geographic coordinates.' }
  }
  return { isValid: true, lat: parsed.lat, lng: parsed.lng }
}

/**
 * Calculates geographic summaries and spatial intelligence metrics from real asset records.
 *
 * @param {Array<Object>} assets - Raw assets list.
 * @param {Array<Object>} [projects] - Optional projects list for cross-referencing.
 * @param {Array<Object>} [surveys] - Optional surveys list for cross-referencing.
 * @returns {Object} Spatial insights object.
 */
export function calculateSpatialInsights(assets = [], projects = [], surveys = []) {
  const assetList = Array.isArray(assets) ? assets : []
  const projectList = Array.isArray(projects) ? projects : []
  const surveyList = Array.isArray(surveys) ? surveys : []

  const linkedProjectAssetIds = new Set(
    projectList.map((p) => p.assetId).filter(Boolean)
  )
  const linkedSurveyAssetIds = new Set(
    surveyList.map((s) => s.assetId).filter(Boolean)
  )

  const byArea = {}
  let totalWithCoordinates = 0
  const criticalLocations = []
  const maintenanceLocations = []
  const projectLocations = []

  for (const asset of assetList) {
    if (!asset) continue
    const coords = parseCoordinates(asset.coordinates)
    if (coords) totalWithCoordinates += 1

    const area = asset.area || 'Unassigned'
    if (!byArea[area]) {
      byArea[area] = { count: 0, critical: 0, maintenance: 0, assets: [] }
    }
    byArea[area].count += 1
    byArea[area].assets.push(asset.id || asset.assetId)

    const isCritical = asset.risk === 'Critical' || asset.condition === 'Critical' || (Number(asset.priorityScore) || 0) >= 90
    if (isCritical) {
      byArea[area].critical += 1
      criticalLocations.push(asset)
    }

    const needsMaintenance =
      asset.condition === 'Critical' ||
      asset.condition === 'Poor' ||
      isCritical ||
      Boolean(asset.maintenance && String(asset.maintenance).trim().length > 0)

    if (needsMaintenance) {
      byArea[area].maintenance += 1
      maintenanceLocations.push(asset)
    }

    const assetKey = asset.assetId || asset.id
    if (linkedProjectAssetIds.has(assetKey)) {
      projectLocations.push(asset)
    }
  }

  const surveysWithCoordinates = surveyList.filter((s) => s && parseCoordinates(s.coordinates))

  return {
    totalAssets: assetList.length,
    totalWithCoordinates,
    byArea,
    criticalLocations,
    maintenanceLocations,
    projectLocations,
    surveysWithCoordinates,
    linkedProjectCount: projectLocations.length,
    linkedSurveyCount: linkedSurveyAssetIds.size,
  }
}

/**
 * Parses electrical line route geometry into an array of numeric [lat, lng] pairs.
 * Returns null if the asset only has a single coordinate or non-geometrical description.
 *
 * @param {string|Array<any>|null} geometryInput
 * @returns {Array<[number, number]>|null}
 */
export function parseLineGeometry(geometryInput) {
  if (!geometryInput) return null

  if (Array.isArray(geometryInput)) {
    const points = geometryInput
      .map(parseCoordinates)
      .filter(Boolean)
      .map((c) => [c.lat, c.lng])
    return points.length >= 2 ? points : null
  }

  if (typeof geometryInput === 'string') {
    if (geometryInput.includes(';') || geometryInput.includes('|')) {
      const parts = geometryInput.split(/[;|]+/).map((s) => s.trim()).filter(Boolean)
      const points = parts
        .map(parseCoordinates)
        .filter(Boolean)
        .map((c) => [c.lat, c.lng])
      return points.length >= 2 ? points : null
    }
  }

  return null
}

/**
 * Filters a list of infrastructure assets according to search, area, type, risk, condition, and flags.
 *
 * @param {Array<Object>} assets - Raw assets list.
 * @param {Object} filters
 * @param {string} [filters.area] - Area filter ('All' or specific).
 * @param {string} [filters.state] - State filter ('All' or specific).
 * @param {string} [filters.district] - District filter ('All' or specific).
 * @param {string} [filters.city] - City filter ('All' or specific).
 * @param {string} [filters.type] - Type filter ('All' or specific).
 * @param {string} [filters.risk] - Risk filter ('All' or specific).
 * @param {string} [filters.condition] - Condition filter ('All' or specific).
 * @param {boolean} [filters.maintenanceOnly] - Filter for maintenance-required only.
 * @param {Array<string>} [filters.linkedAssetIds] - Filter for specific linked assets.
 * @param {string} [filters.search] - Search text.
 * @returns {Array<Object>} Filtered assets list.
 */
export function filterInfrastructure(assets, {
  area = 'All',
  state = 'All',
  district = 'All',
  city = 'All',
  type = 'All',
  risk = 'All',
  condition = 'All',
  maintenanceOnly = false,
  linkedAssetIds = null,
  search = '',
} = {}) {
  if (!Array.isArray(assets)) return []

  const linkedSet = linkedAssetIds && Array.isArray(linkedAssetIds) ? new Set(linkedAssetIds) : null

  return assets.filter((asset) => {
    if (!asset) return false

    const matchesArea = area === 'All' || (asset.area && asset.area.toLowerCase().includes(area.toLowerCase()))
    const matchesState = state === 'All' || (asset.state && asset.state.toLowerCase() === state.toLowerCase())
    const matchesDistrict = district === 'All' || (asset.district && asset.district.toLowerCase() === district.toLowerCase())
    const matchesCity = city === 'All' || (asset.city && asset.city.toLowerCase() === city.toLowerCase())
    const matchesType = type === 'All' || asset.type === type
    const matchesRisk = risk === 'All' || (asset.risk && asset.risk.toLowerCase() === risk.toLowerCase())
    const matchesCondition = condition === 'All' || (asset.condition && asset.condition.toLowerCase() === condition.toLowerCase())

    const isMaintenanceNeeded =
      asset.condition === 'Critical' ||
      asset.condition === 'Poor' ||
      asset.risk === 'Critical' ||
      Boolean(asset.maintenance && String(asset.maintenance).trim().length > 0) ||
      (Number(asset.priorityScore) || 0) >= 80

    const matchesMaintenance = !maintenanceOnly || isMaintenanceNeeded

    const assetKey = asset.assetId || asset.id
    const matchesLinked = !linkedSet || linkedSet.has(assetKey)

    const q = search.trim().toLowerCase()
    const matchesSearch = !q ||
      (asset.name && asset.name.toLowerCase().includes(q)) ||
      (asset.id && asset.id.toLowerCase().includes(q)) ||
      (asset.assetId && asset.assetId.toLowerCase().includes(q)) ||
      (asset.area && asset.area.toLowerCase().includes(q)) ||
      (asset.feeder && asset.feeder.toLowerCase().includes(q))

    return matchesArea && matchesState && matchesDistrict && matchesCity && matchesType && matchesRisk && matchesCondition && matchesMaintenance && matchesLinked && matchesSearch
  })
}
