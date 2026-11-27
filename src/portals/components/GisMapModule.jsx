import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  Activity,
  AlertTriangle,
  Cable,
  ClipboardCheck,
  FileText,
  FolderKanban,
  Globe,
  Layers,
  MapPin,
  RotateCcw,
  Search,
  Wrench,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  calculateSpatialInsights,
  filterInfrastructure,
  parseCoordinates,
  parseLineGeometry,
  validateCoordinates,
} from '../../services/firebase/infrastructureService.js'

// Fix default Leaflet icon paths in bundlers
delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: '',
  iconUrl: '',
  shadowUrl: '',
})

// Regional Geographic Presets for India Navigation
const REGIONAL_CENTERS = {
  'all-india': { name: 'All India Overview', center: [20.5937, 78.9629], zoom: 5 },
  western: { name: 'Western Region (Maharashtra)', center: [18.5204, 73.8567], zoom: 11 },
  southern: { name: 'Southern Region (Tamil Nadu)', center: [13.0827, 80.2707], zoom: 11 },
  northern: { name: 'Northern Region (Rajasthan)', center: [26.9124, 75.7873], zoom: 11 },
  eastern: { name: 'Eastern Region (Odisha)', center: [20.2961, 85.8245], zoom: 11 },
}

export default function GisMapModule({
  onSelectAsset,
  notify,
  assets = null,
  projects = null,
  surveys = null,
}) {
  const currentAssets = useMemo(() => assets || [], [assets])
  const currentProjects = useMemo(() => projects || [], [projects])
  const currentSurveys = useMemo(() => surveys || [], [surveys])

  // Filter States
  const [selectedArea, setSelectedArea] = useState('All')
  const [selectedType, setSelectedType] = useState('All')
  const [selectedRisk, setSelectedRisk] = useState('All')
  const [selectedCondition, setSelectedCondition] = useState('All')
  const [maintenanceOnly, setMaintenanceOnly] = useState(false)
  const [projectOnly, setProjectOnly] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedRegionPreset, setSelectedRegionPreset] = useState('auto')
  const [showUnmappedDrawer, setShowUnmappedDrawer] = useState(false)

  // Layer Toggles
  const [showInfraLayer, setShowInfraLayer] = useState(true)
  const [showProjectsLayer, setShowProjectsLayer] = useState(true)
  const [showSurveysLayer, setShowSurveysLayer] = useState(true)
  const [showLinesLayer, setShowLinesLayer] = useState(true)

  // Map DOM & Instance Refs
  const mapContainerRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const infraLayerGroupRef = useRef(null)
  const projectsLayerGroupRef = useRef(null)
  const surveysLayerGroupRef = useRef(null)
  const linesLayerGroupRef = useRef(null)

  // Available unique areas derived dynamically from real dataset
  const availableAreas = useMemo(() => {
    const areas = new Set()
    currentAssets.forEach((a) => {
      if (a && a.area && a.area.trim()) areas.add(a.area.trim())
    })
    return Array.from(areas).sort()
  }, [currentAssets])

  // Available infrastructure types derived dynamically
  const availableTypes = useMemo(() => {
    const types = new Set()
    currentAssets.forEach((a) => {
      if (a && a.type && a.type.trim()) types.add(a.type.trim())
    })
    return Array.from(types).sort()
  }, [currentAssets])

  // Spatial Insights
  const spatialInsights = useMemo(() => {
    return calculateSpatialInsights(currentAssets, currentProjects, currentSurveys)
  }, [currentAssets, currentProjects, currentSurveys])

  const projectAssetIds = useMemo(() => {
    return new Set(currentProjects.map((p) => (p.assetId || '').trim()).filter(Boolean))
  }, [currentProjects])

  // Filtered Assets based on active criteria
  const filteredAssets = useMemo(() => {
    return filterInfrastructure(currentAssets, {
      area: selectedArea,
      type: selectedType,
      risk: selectedRisk,
      condition: selectedCondition,
      maintenanceOnly,
      linkedAssetIds: projectOnly ? Array.from(projectAssetIds) : null,
      search: searchQuery,
    })
  }, [
    currentAssets,
    selectedArea,
    selectedType,
    selectedRisk,
    selectedCondition,
    maintenanceOnly,
    projectOnly,
    projectAssetIds,
    searchQuery,
  ])

  // Duplicate Asset Detection & Coordinate Segregation
  const {
    canonicalMappedAssets,
    unmappedAssets,
    duplicateAssetsDetected,
  } = useMemo(() => {
    const seen = new Map()
    const duplicates = []
    const mapped = []
    const unmapped = []

    for (const asset of filteredAssets) {
      if (!asset) continue
      const canonicalKey = (asset.assetId || asset.id || '').trim()
      if (!canonicalKey) continue

      if (seen.has(canonicalKey)) {
        duplicates.push(asset)
        continue
      }
      seen.set(canonicalKey, asset)

      const coords = parseCoordinates(asset.coordinates)
      if (coords && validateCoordinates(coords).isValid) {
        mapped.push({ ...asset, parsedLat: coords.lat, parsedLng: coords.lng })
      } else {
        unmapped.push(asset)
      }
    }

    return {
      canonicalMappedAssets: mapped,
      unmappedAssets: unmapped,
      duplicateAssetsDetected: duplicates,
    }
  }, [filteredAssets])

  // Active Pin Selection
  const [activePinId, setActivePinId] = useState(
    canonicalMappedAssets[0]?.id || canonicalMappedAssets[0]?.assetId || currentAssets[0]?.id || null,
  )

  const activePin = useMemo(() => {
    return (
      currentAssets.find((a) => a.id === activePinId || a.assetId === activePinId) ||
      canonicalMappedAssets[0] ||
      currentAssets[0] ||
      null
    )
  }, [currentAssets, canonicalMappedAssets, activePinId])

  // Linked Project for active pin
  const linkedProject = useMemo(() => {
    if (!activePin) return null
    const key = (activePin.assetId || activePin.id || '').trim()
    return currentProjects.find((p) => (p.assetId || '').trim() === key) || null
  }, [activePin, currentProjects])

  // Linked Survey for active pin
  const linkedSurvey = useMemo(() => {
    if (!activePin) return null
    const key = (activePin.assetId || activePin.id || '').trim()
    return currentSurveys.find((s) => (s.assetId || '').trim() === key) || null
  }, [activePin, currentSurveys])

  // Electrical line geometry status for active pin
  const activePinLineGeometry = useMemo(() => {
    if (!activePin) return null
    const isLineType = activePin.type === 'Electrical line' || activePin.type === 'Underground cable'
    if (!isLineType) return null
    const parsedPoly = parseLineGeometry(activePin.linePath || activePin.coordinates)
    return {
      isLine: true,
      hasMultiPointGeometry: Boolean(parsedPoly && parsedPoly.length >= 2),
      pointCount: parsedPoly ? parsedPoly.length : 1,
    }
  }, [activePin])

  const handleAreaClusterClick = useCallback((e) => {
    const areaName = e.currentTarget.dataset.area
    if (!areaName) return
    setSelectedArea(areaName)
    notify?.(`Filtered map to ${areaName}`)
    const areaAsset = canonicalMappedAssets.find((a) => a.area === areaName)
    const map = mapInstanceRef.current
    if (areaAsset && map) {
      map.setView([areaAsset.parsedLat, areaAsset.parsedLng], 14)
    }
  }, [canonicalMappedAssets, notify])

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current) return
    if (mapInstanceRef.current) return

    // Default center in India (Western / Pune default baseline if assets exist)
    const map = L.map(mapContainerRef.current, {
      center: [18.5204, 73.8567],
      zoom: 12,
      zoomControl: false,
    })

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors · INFraVolt GIS',
    }).addTo(map)

    L.control.zoom({ position: 'bottomright' }).addTo(map)

    // Layer groups for clean, non-duplicate layer toggling
    infraLayerGroupRef.current = L.layerGroup().addTo(map)
    projectsLayerGroupRef.current = L.layerGroup().addTo(map)
    surveysLayerGroupRef.current = L.layerGroup().addTo(map)
    linesLayerGroupRef.current = L.layerGroup().addTo(map)

    mapInstanceRef.current = map

    return () => {
      map.remove()
      mapInstanceRef.current = null
    }
  }, [])

  // Sync Markers and Geometry to Leaflet Map
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map) return

    // Clear previous layers to guarantee zero duplicate markers on update or filter change
    infraLayerGroupRef.current?.clearLayers()
    projectsLayerGroupRef.current?.clearLayers()
    surveysLayerGroupRef.current?.clearLayers()
    linesLayerGroupRef.current?.clearLayers()

    const boundsPoints = []

    // 1. Plot Infrastructure Assets Layer
    if (showInfraLayer && infraLayerGroupRef.current) {
      canonicalMappedAssets.forEach((asset) => {
        const isSelected = activePin?.id === (asset.id || asset.assetId) || activePin?.assetId === (asset.id || asset.assetId)
        const isLinkedToProject = projectAssetIds.has((asset.id || asset.assetId || '').trim())
        const isCritical = asset.risk === 'Critical' || asset.condition === 'Critical' || (Number(asset.priorityScore) || 0) >= 90
        const isHigh = asset.risk === 'High'
        const isMedium = asset.risk === 'Medium'
        const needsMaintenance = asset.condition === 'Critical' || asset.condition === 'Poor' || Boolean(asset.maintenance)

        const pinColor = isCritical ? '#dc2626' : isHigh ? '#ea580c' : isMedium ? '#2563eb' : '#16a34a'
        const pinSymbol =
          asset.type === 'Transformer' ? '⚡' :
          asset.type === 'Pole' ? '⚲' :
          asset.type === 'Electrical line' ? '〰' :
          asset.type === 'Underground cable' ? '⌁' : '◈'

        const size = isSelected ? 34 : 26
        const half = size / 2

        const iconHtml = `
          <div style="position: relative; width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; cursor: pointer;">
            ${isCritical ? `<div style="position: absolute; width: ${size + 14}px; height: ${size + 14}px; border-radius: 50%; background: rgba(220, 38, 38, 0.25); animation: infravoltPulse 2s infinite ease-out;"></div>` : ''}
            ${showProjectsLayer && isLinkedToProject ? `<div style="position: absolute; width: ${size + 8}px; height: ${size + 8}px; border-radius: 50%; border: 2px dashed #c77d5a;"></div>` : ''}
            <div style="width: ${size}px; height: ${size}px; border-radius: 50%; background: ${pinColor}; border: ${isSelected ? '3px solid #ffffff' : '2px solid #ffffff'}; box-shadow: 0 3px 8px rgba(0,0,0,0.35); display: flex; align-items: center; justify-content: center; color: #ffffff; font-weight: 700; font-size: ${isSelected ? '12px' : '10px'};">
              ${pinSymbol}
            </div>
            ${needsMaintenance ? `<div style="position: absolute; top: -2px; right: -2px; width: 9px; height: 9px; border-radius: 50%; background: #facc15; border: 1.5px solid #713f12;" title="Maintenance required"></div>` : ''}
          </div>
        `

        const customIcon = L.divIcon({
          html: iconHtml,
          className: 'infravolt-map-pin',
          iconSize: [size, size],
          iconAnchor: [half, half],
          popupAnchor: [0, -half],
        })

        const marker = L.marker([asset.parsedLat, asset.parsedLng], { icon: customIcon })

        // Interactive Popup
        marker.bindPopup(`
          <div style="font-family: system-ui, -apple-system, sans-serif; min-width: 180px; padding: 2px;">
            <div style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 600;">${asset.area} · ${asset.type}</div>
            <div style="font-size: 14px; font-weight: 700; color: #0f172a; margin: 3px 0 6px;">${asset.name}</div>
            <div style="display: flex; gap: 6px; font-size: 11px; margin-bottom: 6px;">
              <span style="background: ${pinColor}; color: white; padding: 2px 6px; border-radius: 4px; font-weight: 600;">${asset.risk} Risk</span>
              <span style="background: #e2e8f0; color: #334155; padding: 2px 6px; border-radius: 4px;">${asset.condition}</span>
            </div>
            <div style="font-size: 11px; color: #64748b;">ID: <b>${asset.id || asset.assetId}</b></div>
            <div style="font-size: 11px; color: #64748b;">GPS: <b>${asset.parsedLat.toFixed(4)}, ${asset.parsedLng.toFixed(4)}</b></div>
          </div>
        `)

        marker.on('click', () => {
          const key = asset.id || asset.assetId
          setActivePinId(key)
          notify?.(`Selected ${key} · ${asset.name}`)
        })

        infraLayerGroupRef.current.addLayer(marker)
        boundsPoints.push([asset.parsedLat, asset.parsedLng])
      })
    }

    // 2. Plot Field Surveys Layer
    if (showSurveysLayer && surveysLayerGroupRef.current) {
      currentSurveys.forEach((survey) => {
        const coords = parseCoordinates(survey.coordinates)
        if (coords && validateCoordinates(coords).isValid) {
          const size = 24
          const half = size / 2
          const surveyIcon = L.divIcon({
            html: `
              <div style="position: relative; width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; cursor: pointer;">
                <div style="width: ${size}px; height: ${size}px; border-radius: 50%; background: #7c3aed; border: 2px solid #ffffff; box-shadow: 0 2px 6px rgba(0,0,0,0.3); display: flex; align-items: center; justify-content: center; color: #ffffff; font-size: 10px; font-weight: bold;">
                  ✓
                </div>
              </div>
            `,
            className: 'infravolt-survey-pin',
            iconSize: [size, size],
            iconAnchor: [half, half],
            popupAnchor: [0, -half],
          })

          const sMarker = L.marker([coords.lat, coords.lng], { icon: surveyIcon })
          sMarker.bindPopup(`
            <div style="font-family: system-ui, -apple-system, sans-serif; min-width: 160px;">
              <div style="font-size: 11px; color: #7c3aed; font-weight: 600;">FIELD SURVEY</div>
              <div style="font-size: 13px; font-weight: 700; color: #0f172a;">${survey.id}</div>
              <div style="font-size: 11.5px; color: #475569; margin-top: 3px;">Surveyor: <b>${survey.assignee || 'Assigned'}</b></div>
              <div style="font-size: 11px; color: #64748b; margin-top: 2px;">Status: <b>${survey.status}</b></div>
            </div>
          `)
          sMarker.on('click', () => {
            notify?.(`Survey ${survey.id} · ${survey.name || survey.area}`)
          })
          surveysLayerGroupRef.current.addLayer(sMarker)
          boundsPoints.push([coords.lat, coords.lng])
        }
      })
    }

    // 3. Electrical Lines & Cables Geometry (Strictly rendered only when valid multi-point geometry is present)
    if (showLinesLayer && linesLayerGroupRef.current) {
      canonicalMappedAssets.forEach((asset) => {
        if (asset.type === 'Electrical line' || asset.type === 'Underground cable') {
          const polyPoints = parseLineGeometry(asset.linePath || asset.coordinates)
          if (polyPoints && polyPoints.length >= 2) {
            const lineColor = asset.type === 'Electrical line' ? '#2563eb' : '#059669'
            const poly = L.polyline(polyPoints, {
              color: lineColor,
              weight: 4,
              opacity: 0.85,
              dashArray: asset.type === 'Underground cable' ? '6, 6' : undefined,
            })
            poly.bindPopup(`
              <div style="font-family: system-ui, -apple-system, sans-serif;">
                <b>${asset.name}</b><br/>
                <span>${asset.type} Route Geometry (${polyPoints.length} points)</span>
              </div>
            `)
            linesLayerGroupRef.current.addLayer(poly)
            polyPoints.forEach((pt) => boundsPoints.push(pt))
          }
        }
      })
    }

    // Auto-fit bounds if preset is 'auto' and boundsPoints exist
    if (selectedRegionPreset === 'auto' && boundsPoints.length > 0) {
      try {
        const bounds = L.latLngBounds(boundsPoints)
        map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 })
      } catch (e) {
        console.warn('[GisMapModule] fitBounds non-fatal error:', e)
      }
    }
  }, [
    canonicalMappedAssets,
    currentSurveys,
    activePin,
    showInfraLayer,
    showProjectsLayer,
    showSurveysLayer,
    showLinesLayer,
    projectAssetIds,
    selectedRegionPreset,
    notify,
  ])

  // Handle Geographic Region Presets
  const handleSelectRegionPreset = (presetKey) => {
    setSelectedRegionPreset(presetKey)
    const map = mapInstanceRef.current
    if (!map) return

    if (presetKey === 'auto') {
      if (canonicalMappedAssets.length > 0) {
        const pts = canonicalMappedAssets.map((a) => [a.parsedLat, a.parsedLng])
        map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 16 })
        notify?.('Map auto-fitted to canonical infrastructure assets.')
      }
      return
    }

    const target = REGIONAL_CENTERS[presetKey]
    if (target) {
      map.setView(target.center, target.zoom)
      notify?.(`Navigated map to ${target.name}`)
    }
  }

  // Handle Search input and zoom to match
  const handleSearchChange = (query) => {
    setSearchQuery(query)
    const q = query.trim().toLowerCase()
    if (!q || !mapInstanceRef.current) return

    const match = canonicalMappedAssets.find(
      (a) =>
        (a.id && a.id.toLowerCase().includes(q)) ||
        (a.assetId && a.assetId.toLowerCase().includes(q)) ||
        (a.name && a.name.toLowerCase().includes(q)) ||
        (a.area && a.area.toLowerCase().includes(q)),
    )
    if (match) {
      setActivePinId(match.id || match.assetId)
      mapInstanceRef.current.setView([match.parsedLat, match.parsedLng], 15)
    }
  }

  return (
    <div className="dashboard-stack">
      {/* Top Spatial Stats Summary */}
      <section className="stats-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <article className="stat-card">
          <div className="stat-top">
            <span>Total Mapped Assets</span>
            <i><MapPin size={18} /></i>
          </div>
          <strong>{spatialInsights.totalWithCoordinates}</strong>
          <div className="stat-note">
            <span>Across {Object.keys(spatialInsights.byArea).length} areas ({unmappedAssets.length} unmapped)</span>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>Critical Interventions</span>
            <i><AlertTriangle size={18} color="#dc2626" /></i>
          </div>
          <strong style={{ color: '#dc2626' }}>{spatialInsights.criticalLocations.length}</strong>
          <div className="stat-note">
            <span>Urgent safety risks</span>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>Maintenance Backlog</span>
            <i><Wrench size={18} color="#ea580c" /></i>
          </div>
          <strong style={{ color: '#ea580c' }}>{spatialInsights.maintenanceLocations.length}</strong>
          <div className="stat-note">
            <span>Requires servicing</span>
          </div>
        </article>

        <article className="stat-card">
          <div className="stat-top">
            <span>Active Project Locations</span>
            <i><FolderKanban size={18} color="var(--forest)" /></i>
          </div>
          <strong style={{ color: 'var(--forest)' }}>{spatialInsights.linkedProjectCount}</strong>
          <div className="stat-note">
            <span>Modernization works</span>
          </div>
        </article>
      </section>

      {/* Duplicate Asset Detection Notice */}
      {duplicateAssetsDetected.length > 0 && (
        <div
          style={{
            background: 'rgba(234, 88, 12, 0.1)',
            border: '1px solid #ea580c',
            borderRadius: '8px',
            padding: '10px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '13px',
            color: '#c2410c',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={16} />
            <span>
              <b>Geospatial Integrity Alert:</b> {duplicateAssetsDetected.length} duplicate asset records detected in dataset. Displaying canonical records only.
            </span>
          </div>
          <span style={{ fontSize: '11.5px', opacity: 0.85 }}>Deduplication Enforced</span>
        </div>
      )}

      <div className="gis-map-dashboard">
        {/* Map Viewport */}
        <div className="map-viewport" style={{ position: 'relative' }}>
          {/* Main Controls Bar */}
          <div className="map-controls-bar" style={{ flexWrap: 'wrap', background: 'var(--surface)', padding: '10px 14px', borderRadius: '10px', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}>
            <div className="map-filter-group" style={{ minWidth: '150px', flex: '1 1 140px' }}>
              <Search size={14} style={{ color: 'var(--text-muted)' }} />
              <input
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search GPS / Asset…"
                style={{ border: 0, outline: 0, background: 'transparent', fontSize: '13px', width: '100%', color: 'var(--text-main)' }}
              />
            </div>

            {/* Geographic Coverage Preset Dropdown */}
            <div className="map-filter-group">
              <Globe size={14} style={{ color: 'var(--forest)' }} />
              <label htmlFor="gis-region-preset" className="sr-only">Geographic Region</label>
              <select
                id="gis-region-preset"
                value={selectedRegionPreset}
                onChange={(e) => handleSelectRegionPreset(e.target.value)}
                title="Pan/Zoom to Geographic Region"
              >
                <option value="auto">Auto-Fit Mapped Assets</option>
                <option value="all-india">All India Overview</option>
                <option value="western">Western (Maharashtra / Pune)</option>
                <option value="southern">Southern (Tamil Nadu)</option>
                <option value="northern">Northern (Rajasthan)</option>
                <option value="eastern">Eastern (Odisha)</option>
              </select>
            </div>

            {/* Dynamic Area Filter */}
            <div className="map-filter-group">
              <label htmlFor="gis-area-filter" className="sr-only">Filter by area</label>
              <select id="gis-area-filter" value={selectedArea} onChange={(e) => setSelectedArea(e.target.value)}>
                <option value="All">All Areas ({availableAreas.length})</option>
                {availableAreas.map((areaName) => (
                  <option key={areaName} value={areaName}>{areaName}</option>
                ))}
              </select>
            </div>

            {/* Dynamic Type Filter */}
            <div className="map-filter-group">
              <label htmlFor="gis-type-filter" className="sr-only">Filter by type</label>
              <select id="gis-type-filter" value={selectedType} onChange={(e) => setSelectedType(e.target.value)}>
                <option value="All">All Types</option>
                {availableTypes.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>

            {/* Risk Filter */}
            <div className="map-filter-group">
              <label htmlFor="gis-risk-filter" className="sr-only">Filter by risk</label>
              <select id="gis-risk-filter" value={selectedRisk} onChange={(e) => setSelectedRisk(e.target.value)}>
                <option value="All">All Risk</option>
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>

            {/* Condition Filter */}
            <div className="map-filter-group">
              <label htmlFor="gis-condition-filter" className="sr-only">Filter by condition</label>
              <select id="gis-condition-filter" value={selectedCondition} onChange={(e) => setSelectedCondition(e.target.value)}>
                <option value="All">All Conditions</option>
                <option value="Critical">Critical</option>
                <option value="Poor">Poor</option>
                <option value="Fair">Fair</option>
                <option value="Good">Good</option>
                <option value="Excellent">Excellent</option>
              </select>
            </div>

            <div className="map-zoom-buttons" style={{ flexDirection: 'row' }}>
              <button
                onClick={() => mapInstanceRef.current?.zoomIn()}
                title="Zoom In"
                aria-label="Zoom in"
              >
                <ZoomIn size={15} />
              </button>
              <button
                onClick={() => mapInstanceRef.current?.zoomOut()}
                title="Zoom Out"
                aria-label="Zoom out"
              >
                <ZoomOut size={15} />
              </button>
              <button
                onClick={() => handleSelectRegionPreset('auto')}
                title="Reset / Auto-Fit Assets"
                aria-label="Reset zoom"
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          {/* Sub-toolbar with layer toggles & missing coordinates indicator */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 16px',
              background: 'var(--surface-subtle)',
              borderBottom: '1px solid var(--border-line)',
              fontSize: '12.5px',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', gap: '14px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <Layers size={14} /> Layers:
              </span>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={showInfraLayer} onChange={(e) => setShowInfraLayer(e.target.checked)} />
                Assets ({canonicalMappedAssets.length})
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={showProjectsLayer} onChange={(e) => setShowProjectsLayer(e.target.checked)} />
                Projects ({currentProjects.length})
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={showSurveysLayer} onChange={(e) => setShowSurveysLayer(e.target.checked)} />
                Surveys ({spatialInsights.surveysWithCoordinates.length})
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={showLinesLayer} onChange={(e) => setShowLinesLayer(e.target.checked)} />
                Line Routes
              </label>
            </div>

            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={maintenanceOnly} onChange={(e) => setMaintenanceOnly(e.target.checked)} />
                <Wrench size={13} style={{ color: '#ea580c' }} /> Maintenance Only
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={projectOnly} onChange={(e) => setProjectOnly(e.target.checked)} />
                <FolderKanban size={13} style={{ color: 'var(--forest)' }} /> Projects Only
              </label>
              {unmappedAssets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnmappedDrawer((prev) => !prev)}
                  style={{
                    background: 'rgba(234, 88, 12, 0.12)',
                    border: '1px solid #ea580c',
                    color: '#c2410c',
                    padding: '3px 8px',
                    borderRadius: '6px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                  title="Click to view assets without GPS coordinates"
                >
                  <AlertTriangle size={12} /> {unmappedAssets.length} Unmapped (No GPS)
                </button>
              )}
            </div>
          </div>

          {/* Real Leaflet Map Container */}
          <div ref={mapContainerRef} className="gis-leaflet-container" />

          {/* Unmapped Assets Collapsible Panel */}
          {showUnmappedDrawer && (
            <div
              style={{
                position: 'absolute',
                bottom: '48px',
                left: '16px',
                right: '16px',
                zIndex: 1000,
                background: 'var(--surface)',
                border: '1px solid var(--border-line)',
                borderRadius: '10px',
                padding: '16px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
                maxHeight: '220px',
                overflowY: 'auto',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <b style={{ color: 'var(--text-main)', fontSize: '13.5px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={15} color="#ea580c" />
                  Assets Requiring GPS Coordinates ({unmappedAssets.length})
                </b>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShowUnmappedDrawer(false)}
                  style={{ width: '24px', height: '24px' }}
                >
                  ✕
                </button>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 10px' }}>
                These infrastructure assets are stored without valid GPS coordinates. INFraVolt adheres strictly to data integrity: no synthetic or random coordinates are fabricated. Select any asset below to view its records or complete location details.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '8px' }}>
                {unmappedAssets.map((uAsset) => (
                  <div
                    key={uAsset.id || uAsset.assetId}
                    style={{
                      background: 'var(--surface-subtle)',
                      border: '1px solid var(--border-line)',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      fontSize: '12.5px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <b>{uAsset.id || uAsset.assetId}</b>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{uAsset.name} · {uAsset.area}</div>
                    </div>
                    <button
                      type="button"
                      className="row-link"
                      style={{ fontSize: '11px' }}
                      onClick={() => {
                        setActivePinId(uAsset.id || uAsset.assetId)
                        onSelectAsset?.(uAsset)
                      }}
                    >
                      Inspect / Edit
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Map Status Bar */}
          <div
            style={{
              padding: '10px 18px',
              background: 'var(--surface)',
              borderTop: '1px solid var(--border-line)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '12.5px',
              color: 'var(--text-muted)',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span><i style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#dc2626', marginRight: '5px' }} />Critical ({spatialInsights.criticalLocations.length})</span>
              <span><i style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#ea580c', marginRight: '5px' }} />High ({currentAssets.filter((r) => r.risk === 'High').length})</span>
              <span><i style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#2563eb', marginRight: '5px' }} />Medium</span>
              <span><i style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#16a34a', marginRight: '5px' }} />Low</span>
              <span><i style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#7c3aed', marginRight: '5px' }} />Surveys ({spatialInsights.surveysWithCoordinates.length})</span>
            </div>
            <span>
              Showing {canonicalMappedAssets.length} of {currentAssets.length} assets mapped (Real OpenStreetMap Tiles)
            </span>
          </div>
        </div>

        {/* Selected Asset Details Sidebar */}
        <aside className="map-info-sidebar">
          {activePin ? (
            <>
              <div style={{ borderBottom: '1px solid var(--border-line)', paddingBottom: '14px' }}>
                <span className="eyebrow">{activePin.area} · {activePin.type}</span>
                <h3 style={{ margin: '4px 0 6px' }}>{activePin.name}</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' }}>
                  <span className={`status-pill ${activePin.risk === 'Critical' ? 'red' : activePin.risk === 'High' ? 'amber' : 'green'}`}>
                    <i /> {activePin.risk} Risk
                  </span>
                  <span className="type-cell">{activePin.condition || 'Fair'} Condition</span>
                  {activePin.capacity && <span className="type-cell">{activePin.capacity}</span>}
                </div>
              </div>

              <div className="map-info-item">
                <span>Asset ID</span>
                <b>{activePin.id || activePin.assetId}</b>
              </div>
              <div className="map-info-item">
                <span>GPS Coordinates</span>
                <b>
                  {activePin.coordinates ? (
                    activePin.coordinates
                  ) : (
                    <span style={{ color: '#ea580c' }}>Missing GPS Coordinates</span>
                  )}
                </b>
              </div>
              <div className="map-info-item">
                <span>Feeder Line</span>
                <b>{activePin.feeder || `${activePin.area} Feeder 1`}</b>
              </div>
              <div className="map-info-item">
                <span>Asset Age</span>
                <b>{activePin.age || '—'}</b>
              </div>
              <div className="map-info-item">
                <span>Last Assessed</span>
                <b>{activePin.assessed || 'Recent'}</b>
              </div>
              <div className="map-info-item">
                <span>Priority Score</span>
                <b style={{ color: (activePin.priorityScore || 50) > 80 ? '#dc2626' : 'var(--forest)' }}>
                  {activePin.priorityScore || 50} / 100
                </b>
              </div>

              {/* Electrical Line Route Geometry Status */}
              {activePinLineGeometry && (
                <div style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-line)', padding: '10px', borderRadius: '8px', fontSize: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#2563eb', marginBottom: '3px' }}>
                    <Cable size={14} /> Line Geometry Status
                  </div>
                  {activePinLineGeometry.hasMultiPointGeometry ? (
                    <span style={{ color: '#059669' }}>
                      ✓ Multi-point line path geometry verified ({activePinLineGeometry.pointCount} points plotted).
                    </span>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>
                      Anchor point plotted. Detailed multi-point line path geometry is not recorded in database. Route fabrication is disabled.
                    </span>
                  )}
                </div>
              )}

              {/* Linked Project Card */}
              {linkedProject && (
                <div style={{ background: '#f8fafc', border: '1px solid var(--border-line)', padding: '12px', borderRadius: '8px', fontSize: '13px', marginTop: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--forest)', fontWeight: 600, marginBottom: '4px' }}>
                    <FolderKanban size={15} /> Linked Project: {linkedProject.id}
                  </div>
                  <b>{linkedProject.name}</b>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px', color: 'var(--text-muted)' }}>
                    <span>Progress: <b>{linkedProject.progress}%</b></span>
                    <span>Status: <b>{linkedProject.status}</b></span>
                  </div>
                </div>
              )}

              {/* Linked Survey Card */}
              {linkedSurvey && (
                <div style={{ background: '#f8fafc', border: '1px solid var(--border-line)', padding: '12px', borderRadius: '8px', fontSize: '13px', marginTop: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#7c3aed', fontWeight: 600, marginBottom: '4px' }}>
                    <ClipboardCheck size={15} /> Survey Record: {linkedSurvey.id}
                  </div>
                  <span>Surveyor: <b>{linkedSurvey.assignee || 'Assigned Surveyor'}</b></span>
                  <div style={{ marginTop: '2px', color: 'var(--text-muted)' }}>Status: <b>{linkedSurvey.status}</b></div>
                </div>
              )}

              {activePin.detail && (
                <div style={{ background: 'var(--surface-subtle)', padding: '12px', borderRadius: '8px', fontSize: '13px', marginTop: '4px' }}>
                  <b style={{ display: 'block', marginBottom: '4px', color: 'var(--text-main)' }}>Engineering Findings</b>
                  <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: '1.4' }}>{activePin.detail}</p>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: 'auto', paddingTop: '14px' }}>
                <button
                  className="primary-button"
                  onClick={() => onSelectAsset?.(activePin)}
                >
                  <FileText size={16} /> Manage Documents & Records
                </button>
                <button
                  className="secondary-button"
                  onClick={() => notify?.(`Work order initiated for ${activePin.id || activePin.assetId}`)}
                >
                  <Activity size={16} /> Issue Work Order
                </button>
                {activePin.coordinates && (
                  <a
                    className="secondary-button"
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(activePin.coordinates)}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none', textAlign: 'center' }}
                  >
                    <MapPin size={16} /> Open in External Maps
                  </a>
                )}
              </div>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
              <MapPin size={32} style={{ margin: '0 auto 12px', opacity: 0.5 }} />
              <b>No Asset Selected</b>
              <p style={{ fontSize: '14px', marginTop: '6px' }}>Click any marker on the map to inspect infrastructure specifications and risk findings.</p>
            </div>
          )}
        </aside>
      </div>

      {/* Spatial Intelligence Regional Breakdown */}
      <section className="panel" style={{ padding: '24px' }}>
        <div className="panel-heading" style={{ marginBottom: '16px' }}>
          <div>
            <h2>Geographic Asset Distribution & Zone Risk Analysis</h2>
            <p>Real-time cluster density and critical hazard distribution across evaluated sub-divisions.</p>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
          {Object.keys(spatialInsights.byArea).length === 0 ? (
            <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)' }}>
              No geographical infrastructure records available.
            </div>
          ) : (
            Object.entries(spatialInsights.byArea).map(([areaName, data]) => (
            <div
              key={areaName}
              style={{
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border-line)',
                borderRadius: '8px',
                padding: '14px',
                cursor: 'pointer',
              }}
              data-area={areaName}
              onClick={handleAreaClusterClick}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <b style={{ color: 'var(--text-main)', fontSize: '14px' }}>{areaName}</b>
                <span className="type-cell" style={{ fontSize: '11px' }}>{data.count} units</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: 'var(--text-muted)' }}>
                <span>Critical: <b style={{ color: data.critical > 0 ? '#dc2626' : 'inherit' }}>{data.critical}</b></span>
                <span>Maintenance: <b style={{ color: data.maintenance > 0 ? '#ea580c' : 'inherit' }}>{data.maintenance}</b></span>
              </div>
            </div>
          )))}
        </div>
      </section>
    </div>
  )
}
