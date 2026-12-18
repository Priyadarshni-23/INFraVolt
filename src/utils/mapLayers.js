export const MAP_LAYER_MODES = Object.freeze({
  MAP: 'map',
  SATELLITE: 'satellite',
})

export const DEFAULT_STREET_MAP_LAYER = Object.freeze({
  id: MAP_LAYER_MODES.MAP,
  label: 'Map',
  provider: 'OpenStreetMap',
  url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap contributors · INFraVolt',
  configured: true,
})

export const DEFAULT_SATELLITE_LAYER = Object.freeze({
  id: MAP_LAYER_MODES.SATELLITE,
  label: 'Satellite',
  provider: 'NASA EOSDIS GIBS',
  url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg',
  maxZoom: 19,
  maxNativeZoom: 8,
  attribution: '&copy; NASA EOSDIS GIBS — VIIRS Suomi-NPP Corrected Reflectance True Color',
  configured: true,
})

export function getSatelliteMapLayer(env = import.meta?.env || {}) {
  const customUrl = typeof env?.VITE_SATELLITE_TILE_URL === 'string'
    ? env.VITE_SATELLITE_TILE_URL.trim()
    : ''
  const customAttribution = typeof env?.VITE_SATELLITE_TILE_ATTRIBUTION === 'string'
    ? env.VITE_SATELLITE_TILE_ATTRIBUTION.trim()
    : ''

  if (/^https:\/\//i.test(customUrl) && customAttribution) {
    return Object.freeze({
      id: MAP_LAYER_MODES.SATELLITE,
      label: 'Satellite',
      provider: 'Configured Satellite Provider',
      url: customUrl,
      maxZoom: 19,
      attribution: customAttribution,
      configured: true,
    })
  }

  return DEFAULT_SATELLITE_LAYER
}

export function getMapLayerConfig(mode, env = import.meta?.env || {}) {
  return mode === MAP_LAYER_MODES.SATELLITE
    ? getSatelliteMapLayer(env)
    : DEFAULT_STREET_MAP_LAYER
}
