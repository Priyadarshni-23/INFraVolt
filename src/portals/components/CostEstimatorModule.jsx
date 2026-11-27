import { useState, useId } from 'react'
import {
  Download,
  Printer,
  RotateCcw,
} from 'lucide-react'

export default function CostEstimatorModule({ notify }) {
  const [projectTitle, setProjectTitle] = useState('')
  const [infraType, setInfraType] = useState('underground')
  const [routeLengthKm, setRouteLengthKm] = useState(2.4)
  const [roadSurface, setRoadSurface] = useState('bituminous')
  const [includeGST, setIncludeGST] = useState(true)
  const [contingencyPct, setContingencyPct] = useState(5)

  const titleInputId = useId()
  const infraTypeSelectId = useId()
  const routeLengthInputId = useId()
  const roadSurfaceSelectId = useId()
  const contingencySelectId = useId()

  // Base unit rates per km in INR
  const rates = {
    underground: {
      label: '11 kV Underground XLPE Cabling',
      materialPerKm: 7800000, // 78 Lakhs
      polesPerKm: 420000,    // Jointing chambers & RMU pedestals
      insulatorsPerKm: 180000,
      baseCivilPerKm: {
        bituminous: 4800000, // 48 Lakhs trenching & asphalt reinstatement
        concrete: 6200000,
        paver: 3800000,
        earthen: 1900000,
      },
      laborPerKm: 1400000,
    },
    abc: {
      label: 'Aerial Bundled Cable (ABC)',
      materialPerKm: 3400000,
      polesPerKm: 1100000,
      insulatorsPerKm: 280000,
      baseCivilPerKm: {
        bituminous: 850000,
        concrete: 1200000,
        paver: 750000,
        earthen: 400000,
      },
      laborPerKm: 950000,
    },
    covered: {
      label: 'Covered Conductor System (Tree-wire)',
      materialPerKm: 4600000,
      polesPerKm: 1400000,
      insulatorsPerKm: 480000,
      baseCivilPerKm: {
        bituminous: 920000,
        concrete: 1300000,
        paver: 820000,
        earthen: 450000,
      },
      laborPerKm: 1100000,
    },
    pole_renewal: {
      label: 'Tubular Pole & Conductor Reinforcement',
      materialPerKm: 1800000,
      polesPerKm: 1950000,
      insulatorsPerKm: 320000,
      baseCivilPerKm: {
        bituminous: 750000,
        concrete: 950000,
        paver: 620000,
        earthen: 350000,
      },
      laborPerKm: 780000,
    },
  }

  const currentRate = rates[infraType] || rates.underground

  const materialCost = currentRate.materialPerKm * routeLengthKm
  const poleCost = currentRate.polesPerKm * routeLengthKm
  const insulatorCost = currentRate.insulatorsPerKm * routeLengthKm
  const civilCost = (currentRate.baseCivilPerKm[roadSurface] || 2500000) * routeLengthKm
  const laborCost = currentRate.laborPerKm * routeLengthKm

  const subtotal = materialCost + poleCost + insulatorCost + civilCost + laborCost
  const contingency = (subtotal * contingencyPct) / 100
  const gst = includeGST ? (subtotal + contingency) * 0.18 : 0
  const grandTotal = subtotal + contingency + gst

  const formatLakhs = (val) => {
    if (val >= 10000000) {
      return `₹${(val / 10000000).toFixed(2)} Cr`
    }
    return `₹${(val / 100000).toFixed(2)} L`
  }

  const formatCurrency = (val) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val)
  }

  const exportBoq = () => {
    const boqData = {
      project: projectTitle,
      type: currentRate.label,
      lengthKm: routeLengthKm,
      surface: roadSurface,
      breakdown: {
        materials: materialCost,
        structuralPoles: poleCost,
        insulatorsFittings: insulatorCost,
        civilExcavationReinstatement: civilCost,
        laborCommissioning: laborCost,
        subtotal,
        contingency,
        gst,
        grandTotal,
      },
    }
    const blob = new Blob([JSON.stringify(boqData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `BOQ-Estimate-${projectTitle.replace(/\s+/g, '-')}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    notify?.('Bill of Quantities (BOQ) exported.')
  }

  return (
    <div className="dashboard-stack">
      <div className="cost-estimator-layout">
        {/* Estimator Form */}
        <section className="panel" style={{ padding: '28px' }}>
          <div className="panel-heading">
            <div>
              <h2>Engineering Cost & BOQ Estimator</h2>
              <p>Configure project length, terrain type, and materials to compute preliminary capital expenditure.</p>
            </div>
            <button
              className="text-button"
              onClick={() => {
                setRouteLengthKm(2.4)
                setInfraType('underground')
                setRoadSurface('bituminous')
                notify?.('Estimator reset to default parameters.')
              }}
            >
              <RotateCcw size={14} /> Reset
            </button>
          </div>

          <div className="form-grid">
            <label htmlFor={titleInputId} className="form-field full-width">
              <span>Project Title / Location</span>
              <input
                id={titleInputId}
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                placeholder="e.g. Substation Feeder Modernization"
              />
            </label>

            <label htmlFor={infraTypeSelectId} className="form-field">
              <span>Infrastructure Solution Type</span>
              <select
                id={infraTypeSelectId}
                value={infraType}
                onChange={(e) => setInfraType(e.target.value)}
              >
                <option value="underground">Underground XLPE Cabling (11 kV)</option>
                <option value="abc">Aerial Bundled Cable (ABC)</option>
                <option value="covered">Covered Conductor System (Tree-wire)</option>
                <option value="pole_renewal">Tubular Pole & Structural Renewal</option>
              </select>
            </label>

            <label htmlFor={routeLengthInputId} className="form-field">
              <span>Route Length: <b>{routeLengthKm} km</b></span>
              <input
                id={routeLengthInputId}
                type="number"
                step="0.1"
                min="0.2"
                max="50"
                value={routeLengthKm}
                onChange={(e) => setRouteLengthKm(Math.max(0.1, parseFloat(e.target.value) || 0.1))}
              />
            </label>

            <label htmlFor={roadSurfaceSelectId} className="form-field">
              <span>Road Surface & Civil Condition</span>
              <select
                id={roadSurfaceSelectId}
                value={roadSurface}
                onChange={(e) => setRoadSurface(e.target.value)}
              >
                <option value="bituminous">Bituminous Asphalt (Standard Urban)</option>
                <option value="concrete">RCC Concrete Carriageway (Heavy Cutting)</option>
                <option value="paver">Interlocking Paver Blocks</option>
                <option value="earthen">Earthen / Unpaved Shoulder</option>
              </select>
            </label>

            <label htmlFor={contingencySelectId} className="form-field">
              <span>Contingency & Field Variations</span>
              <select
                id={contingencySelectId}
                value={contingencyPct}
                onChange={(e) => setContingencyPct(parseInt(e.target.value, 10))}
              >
                <option value="3">3% Minor Contingency</option>
                <option value="5">5% Standard Utility Variance</option>
                <option value="10">10% Complex Urban Utility Zone</option>
              </select>
            </label>

            <div className="form-field full-width" style={{ marginTop: '8px' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', fontSize: '14px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeGST}
                  onChange={(e) => setIncludeGST(e.target.checked)}
                />
                Include 18% Statutory GST on Goods & Civil Contracts
              </label>
            </div>
          </div>

          {/* Itemized BOQ Table */}
          <div style={{ marginTop: '28px' }}>
            <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', marginBottom: '14px' }}>
              Itemized Bill of Quantities (BOQ)
            </h3>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Item Description</th>
                    <th>Rate / km</th>
                    <th>Quantity</th>
                    <th style={{ textAlign: 'right' }}>Total Amount</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><b>Primary Cables / Conductors</b><br /><small style={{ color: 'var(--text-muted)' }}>Cables, jointing kits, end terminations</small></td>
                    <td>{formatLakhs(currentRate.materialPerKm)}</td>
                    <td>{routeLengthKm} km</td>
                    <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(materialCost)}</td>
                  </tr>
                  <tr>
                    <td><b>Poles, Chambers & Supporting Hardware</b><br /><small style={{ color: 'var(--text-muted)' }}>Foundations, brackets, cross-arms</small></td>
                    <td>{formatLakhs(currentRate.polesPerKm)}</td>
                    <td>{routeLengthKm} km</td>
                    <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(poleCost)}</td>
                  </tr>
                  <tr>
                    <td><b>Insulators & Surge Protection</b><br /><small style={{ color: 'var(--text-muted)' }}>Polymeric disc insulators, surge arresters</small></td>
                    <td>{formatLakhs(currentRate.insulatorsPerKm)}</td>
                    <td>{routeLengthKm} km</td>
                    <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(insulatorCost)}</td>
                  </tr>
                  <tr>
                    <td><b>Civil Trenching & Road Restoration</b><br /><small style={{ color: 'var(--text-muted)' }}>Trench excavation ({roadSurface}), sand bedding, warning tape, reinstatement</small></td>
                    <td>{formatLakhs(currentRate.baseCivilPerKm[roadSurface] || 2500000)}</td>
                    <td>{routeLengthKm} km</td>
                    <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(civilCost)}</td>
                  </tr>
                  <tr>
                    <td><b>Labor, Stringing & Commissioning</b><br /><small style={{ color: 'var(--text-muted)' }}>Cable laying, tensioning, Megger & VLF Hi-pot testing</small></td>
                    <td>{formatLakhs(currentRate.laborPerKm)}</td>
                    <td>{routeLengthKm} km</td>
                    <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(laborCost)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Cost Summary Sidebar Card */}
        <aside className="cost-summary-card">
          <span className="eyebrow">ESTIMATE SUMMARY</span>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '20px', margin: '4px 0 14px', color: 'var(--text-heading)' }}>
            Financial Breakdown
          </h2>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>Subtotal (Excl. Tax)</span>
              <b>{formatCurrency(subtotal)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>Contingency ({contingencyPct}%)</span>
              <b>{formatCurrency(contingency)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>GST (18%)</span>
              <b>{includeGST ? formatCurrency(gst) : 'Excluded'}</b>
            </div>
          </div>

          <div className="cost-summary-total">
            <small>Total Estimated Capital Cost</small>
            <strong>{formatLakhs(grandTotal)}</strong>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
              {formatCurrency(grandTotal)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <button className="primary-button" onClick={exportBoq}>
              <Download size={16} /> Export BOQ as JSON
            </button>
            <button
              className="secondary-button"
              onClick={() => {
                window.print()
                notify?.('Printing estimate...')
              }}
            >
              <Printer size={16} /> Print / Save as PDF
            </button>
          </div>

          <div style={{ marginTop: '18px', padding: '12px', background: 'var(--surface-subtle)', borderRadius: '8px', fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
            <b>Cost Estimator Methodology:</b> Calculations follow Maharashtra State Electricity Distribution Standard Schedule of Rates (SSR 2025–26) for urban distribution infrastructure.
          </div>
        </aside>
      </div>
    </div>
  )
}
