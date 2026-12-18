const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse'
const NOMINATIM_CONTACT_EMAIL = 'helloinfravolt@gmail.com'
const NOMINATIM_REQUEST_INTERVAL = 1000

let nominatimRequestQueue = Promise.resolve()
let nextNominatimRequestAt = 0

function scheduleNominatimRequest(request) {
  const scheduledRequest = nominatimRequestQueue.then(async () => {
    const wait = Math.max(0, nextNominatimRequestAt - Date.now())
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
    nextNominatimRequestAt = Date.now() + NOMINATIM_REQUEST_INTERVAL
    return request()
  })

  nominatimRequestQueue = scheduledRequest.then(
    () => undefined,
    () => undefined,
  )
  return scheduledRequest
}

function pickAddressPart(address, fields) {
  for (const field of fields) {
    const value = address?.[field]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

/**
 * Reverse geocodes coordinates via OpenStreetMap Nominatim without inventing missing fields.
 *
 * @param {{ lat: number|string, lng: number|string }} coordinates
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ houseNumber: string, street: string, area: string, city: string, district: string, state: string, postalCode: string } | null>}
 */
export async function reverseGeocodeCoordinates(coordinates, fetchImpl = globalThis.fetch) {
  const lat = Number(coordinates?.lat)
  const lng = Number(coordinates?.lng)
  if (
    !Number.isFinite(lat)
    || !Number.isFinite(lng)
    || lat < -90
    || lat > 90
    || lng < -180
    || lng > 180
  ) {
    throw new Error('The coordinates are invalid. Try again or enter the address manually.')
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Address lookup is unavailable in this environment. Enter the address manually.')
  }

  const parameters = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: 'jsonv2',
    addressdetails: '1',
    zoom: '18',
    email: NOMINATIM_CONTACT_EMAIL,
  })

  let response
  try {
    response = await scheduleNominatimRequest(() => fetchImpl(`${NOMINATIM_REVERSE_URL}?${parameters}`, {
      headers: { Accept: 'application/json' },
    }))
  } catch {
    throw new Error('Could not reach OpenStreetMap address lookup. You can enter the address fields manually.')
  }

  if (!response?.ok) {
    throw new Error('OpenStreetMap address lookup is currently unavailable. Complete the address fields manually.')
  }

  let result
  try {
    result = await response.json()
  } catch {
    throw new Error('OpenStreetMap returned an unreadable address response. Complete the address fields manually.')
  }

  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('OpenStreetMap returned an invalid address response. Complete the address fields manually.')
  }
  if (!result.address || typeof result.address !== 'object' || Array.isArray(result.address)) {
    return null
  }

  const address = result.address
  const resolved = {
    houseNumber: pickAddressPart(address, ['house_number']),
    street: pickAddressPart(address, ['road', 'pedestrian', 'residential', 'footway', 'path', 'street']),
    area: pickAddressPart(address, ['suburb', 'neighbourhood', 'city_district', 'quarter', 'hamlet', 'locality']),
    city: pickAddressPart(address, ['city', 'town', 'village', 'municipality']),
    district: pickAddressPart(address, ['state_district', 'district', 'county']),
    state: pickAddressPart(address, ['state']),
    postalCode: pickAddressPart(address, ['postcode']),
  }

  return Object.values(resolved).some(Boolean) ? resolved : null
}
