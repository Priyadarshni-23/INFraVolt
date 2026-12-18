import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  DEFAULT_STREET_MAP_LAYER,
  MAP_LAYER_MODES,
  getSatelliteMapLayer,
} from '../../utils/mapLayers.js'

delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: '',
  iconUrl: '',
  shadowUrl: '',
})

const DEFAULT_CENTER = [20.5937, 78.9629]
const SATELLITE_MAP_LAYER = getSatelliteMapLayer()

function createPinIcon() {
  return L.divIcon({
    className: 'infravolt-complaint-pin',
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    html: `
      <div style="width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#29483b;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;">
        <div style="width:8px;height:8px;border-radius:50%;background:#ffffff;transform:rotate(45deg);"></div>
      </div>
    `,
  })
}

/**
 * Interactive or read-only Leaflet location map supporting OpenStreetMap street view
 * and optional imagery from an explicitly configured provider.
 * Switching layers preserves selected coordinates, zoom level, and marker state.
 */
export default function ComplaintLocationMap({
  latitude,
  longitude,
  interactive = true,
  height = '300px',
  onSelectLocation,
  label = 'Selected location',
}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const streetLayerRef = useRef(null)
  const satelliteLayerRef = useRef(null)
  const activeTileLayerRef = useRef(null)
  const onSelectRef = useRef(onSelectLocation)

  const [layerMode, setLayerMode] = useState(MAP_LAYER_MODES.MAP)
  const [satelliteUnavailable, setSatelliteUnavailable] = useState(false)

  useEffect(() => {
    onSelectRef.current = onSelectLocation
  }, [onSelectLocation])

  const hasValidCoords = Number.isFinite(Number(latitude))
    && Number.isFinite(Number(longitude))
    && String(latitude).trim() !== ''
    && String(longitude).trim() !== ''
    && Number(latitude) >= -90
    && Number(latitude) <= 90
    && Number(longitude) >= -180
    && Number(longitude) <= 180

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const initialLat = hasValidCoords ? Number(latitude) : DEFAULT_CENTER[0]
    const initialLng = hasValidCoords ? Number(longitude) : DEFAULT_CENTER[1]
    const initialZoom = hasValidCoords ? 16 : 5

    const map = L.map(containerRef.current, {
      center: [initialLat, initialLng],
      zoom: initialZoom,
    })

    const streetLayer = L.tileLayer(DEFAULT_STREET_MAP_LAYER.url, {
      maxZoom: DEFAULT_STREET_MAP_LAYER.maxZoom,
      attribution: DEFAULT_STREET_MAP_LAYER.attribution,
    })

    let satelliteLayer = null
    if (SATELLITE_MAP_LAYER.configured) {
      satelliteLayer = L.tileLayer(SATELLITE_MAP_LAYER.url, {
        maxZoom: SATELLITE_MAP_LAYER.maxZoom,
        maxNativeZoom: SATELLITE_MAP_LAYER.maxNativeZoom,
        attribution: SATELLITE_MAP_LAYER.attribution,
      })
      satelliteLayer.on('tileerror', () => {
        setSatelliteUnavailable(true)
      })
    }

    streetLayer.addTo(map)
    streetLayerRef.current = streetLayer
    satelliteLayerRef.current = satelliteLayer
    activeTileLayerRef.current = streetLayer

    if (interactive) {
      map.on('click', (event) => {
        const nextLat = Number(event.latlng.lat.toFixed(6))
        const nextLng = Number(event.latlng.lng.toFixed(6))
        onSelectRef.current?.({ lat: nextLat, lng: nextLng })
      })
    }

    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      markerRef.current = null
      streetLayerRef.current = null
      satelliteLayerRef.current = null
      activeTileLayerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Swap tile layers without modifying map center, zoom, or marker
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const nextLayer = layerMode === MAP_LAYER_MODES.SATELLITE && SATELLITE_MAP_LAYER.configured
      ? satelliteLayerRef.current
      : streetLayerRef.current
    if (!nextLayer || activeTileLayerRef.current === nextLayer) return

    if (activeTileLayerRef.current && map.hasLayer(activeTileLayerRef.current)) {
      map.removeLayer(activeTileLayerRef.current)
    }
    nextLayer.addTo(map)
    activeTileLayerRef.current = nextLayer
  }, [layerMode])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    if (!hasValidCoords) {
      if (markerRef.current) {
        markerRef.current.remove()
        markerRef.current = null
      }
      return
    }

    const lat = Number(latitude)
    const lng = Number(longitude)

    if (!markerRef.current) {
      const marker = L.marker([lat, lng], {
        icon: createPinIcon(),
        draggable: Boolean(interactive),
      }).addTo(map)

      if (interactive) {
        marker.on('dragend', () => {
          const pos = marker.getLatLng()
          onSelectRef.current?.({
            lat: Number(pos.lat.toFixed(6)),
            lng: Number(pos.lng.toFixed(6)),
          })
        })
      }
      markerRef.current = marker
    } else {
      markerRef.current.setLatLng([lat, lng])
    }

    if (label) {
      markerRef.current.bindPopup(`<div style="font-size:12.5px;"><strong>${label}</strong><br/>${lat.toFixed(6)}, ${lng.toFixed(6)}</div>`)
    }

    const targetZoom = Math.max(map.getZoom(), 15)
    map.setView([lat, lng], targetZoom, { animate: true })
  }, [hasValidCoords, interactive, label, latitude, longitude])

  const handleLayerSwitch = (nextMode) => {
    if (nextMode === MAP_LAYER_MODES.SATELLITE && !SATELLITE_MAP_LAYER.configured) return
    if (nextMode === MAP_LAYER_MODES.SATELLITE) {
      setSatelliteUnavailable(false)
    }
    setLayerMode(nextMode)
  }

  return (
    <div className="cp-map-wrapper" style={{ position: 'relative' }}>
      <div
        role="group"
        aria-label="Map imagery layer switch"
        style={{
          position: 'absolute',
          top: '10px',
          right: '10px',
          zIndex: 500,
          display: 'inline-flex',
          background: 'rgba(255, 255, 255, 0.96)',
          border: '1px solid #cfd6ce',
          borderRadius: '8px',
          padding: '2px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.14)',
        }}
      >
        <button
          type="button"
          aria-pressed={layerMode === MAP_LAYER_MODES.MAP}
          onClick={() => handleLayerSwitch(MAP_LAYER_MODES.MAP)}
          style={{
            border: 'none',
            borderRadius: '6px',
            padding: '5px 11px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: 'pointer',
            background: layerMode === MAP_LAYER_MODES.MAP ? '#29483b' : 'transparent',
            color: layerMode === MAP_LAYER_MODES.MAP ? '#ffffff' : '#242a27',
          }}
        >
          Map
        </button>
        <button
          type="button"
          disabled={!SATELLITE_MAP_LAYER.configured}
          aria-pressed={layerMode === MAP_LAYER_MODES.SATELLITE}
          aria-label={SATELLITE_MAP_LAYER.configured
            ? 'Switch to satellite imagery'
            : 'Satellite imagery is not configured'}
          title={SATELLITE_MAP_LAYER.configured
            ? 'Switch to satellite imagery'
            : 'Configure VITE_SATELLITE_TILE_URL and VITE_SATELLITE_TILE_ATTRIBUTION to enable'}
          onClick={() => handleLayerSwitch(MAP_LAYER_MODES.SATELLITE)}
          style={{
            border: 'none',
            borderRadius: '6px',
            padding: '5px 11px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: SATELLITE_MAP_LAYER.configured ? 'pointer' : 'not-allowed',
            opacity: SATELLITE_MAP_LAYER.configured ? 1 : 0.55,
            background: layerMode === MAP_LAYER_MODES.SATELLITE ? '#29483b' : 'transparent',
            color: layerMode === MAP_LAYER_MODES.SATELLITE ? '#ffffff' : '#242a27',
          }}
        >
          Satellite
        </button>
      </div>

      {!SATELLITE_MAP_LAYER.configured && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: '28px',
            left: '10px',
            right: '10px',
            zIndex: 500,
            background: 'rgba(255, 255, 255, 0.96)',
            color: '#374151',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            padding: '6px 10px',
            fontSize: '12px',
          }}
        >
          Satellite imagery provider is unavailable. Switch back to Map view or configure a valid authorized provider.
        </div>
      )}

      {satelliteUnavailable && layerMode === MAP_LAYER_MODES.SATELLITE && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: '28px',
            left: '10px',
            right: '10px',
            zIndex: 500,
            background: 'rgba(254, 242, 242, 0.96)',
            color: '#991b1b',
            border: '1px solid #fecaca',
            borderRadius: '8px',
            padding: '6px 10px',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span>Satellite tiles could not load cleanly right now. Switch back to standard Map view if imagery is unavailable.</span>
          <button
            type="button"
            onClick={() => handleLayerSwitch(MAP_LAYER_MODES.MAP)}
            style={{
              border: '1px solid #dc2626',
              background: '#ffffff',
              color: '#991b1b',
              borderRadius: '6px',
              padding: '3px 8px',
              fontSize: '11.5px',
              fontWeight: 600,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            Use Map
          </button>
        </div>
      )}

      <div
        ref={containerRef}
        className="cp-map-box"
        style={{ height }}
        aria-label={interactive ? 'Interactive complaint location map' : 'Complaint location map'}
      />
    </div>
  )
}
