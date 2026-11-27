import { useState } from 'react'
import {
  Check,
  Download,
  Sparkles,
} from 'lucide-react'
import { solutionRows } from '../portalData.js'

export default function OptionComparatorModule({ notify }) {
  const [selectedIds, setSelectedIds] = useState(['SOL-01', 'SOL-02', 'SOL-03', 'SOL-04'])
  const [recommendedId, setRecommendedId] = useState('SOL-03')
  const [targetFeeder, setTargetFeeder] = useState('Distribution Grid Corridor')

  const activeSolutions = solutionRows.filter((sol) => selectedIds.includes(sol.id))

  const toggleSolution = (id) => {
    if (selectedIds.includes(id)) {
      if (selectedIds.length <= 1) {
        notify?.('At least one solution must remain selected for comparison.')
        return
      }
      setSelectedIds(selectedIds.filter((item) => item !== id))
    } else {
      setSelectedIds([...selectedIds, id])
    }
  }

  const exportComparison = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(activeSolutions, null, 2))
    const downloadAnchor = document.createElement('a')
    downloadAnchor.setAttribute('href', dataStr)
    downloadAnchor.setAttribute('download', `INFraVolt-Solution-Comparison-${targetFeeder.replace(/\s+/g, '-')}.json`)
    document.body.appendChild(downloadAnchor)
    downloadAnchor.click()
    downloadAnchor.remove()
    notify?.('Technical & Cost Comparison exported successfully.')
  }

  return (
    <div className="dashboard-stack">
      {/* Priority Recommendation Highlight */}
      <section className="recommendation-banner">
        <div className="banner-icon">
          <Sparkles size={28} />
        </div>
        <div>
          <span>RECOMMENDED SOLUTION · {targetFeeder.toUpperCase()}</span>
          <h2>Covered Conductors (Tree-wire) balance safety, cost, and rapid deployment.</h2>
          <p>
            Reduces current electrocution & fault risk by an estimated 70% with a 5–6 month installation timeframe,
            requiring no underground utility excavation.
          </p>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '10px' }}>
          <button
            className="secondary-button"
            onClick={() => notify?.('Option saved to Electricity Department capital works pipeline.')}
          >
            <Check size={16} /> Save to Plan
          </button>
        </div>
      </section>

      {/* Comparison Workspace */}
      <section className="panel comparison-panel">
        <div className="panel-heading">
          <div>
            <h2>Infrastructure Modernization Option Comparator</h2>
            <p>Side-by-side engineering and financial assessment across technical alternatives.</p>
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
            <label htmlFor="target-feeder-select" className="sr-only">Select target feeder</label>
            <select
              id="target-feeder-select"
              value={targetFeeder}
              onChange={(e) => setTargetFeeder(e.target.value)}
              style={{ minHeight: '44px', padding: '0 12px', borderRadius: '8px', border: '1px solid var(--border-line)' }}
            >
              <option value="Distribution Grid Corridor">Distribution Grid Corridor (Default Analysis)</option>
              <option value="Urban Commercial Corridor">Urban Commercial Corridor</option>
              <option value="Industrial Feeder Span">Industrial Feeder Span</option>
              <option value="Dense Residential Area">Dense Residential Area</option>
            </select>
            <button className="secondary-button" onClick={exportComparison}>
              <Download size={16} /> Export Comparison
            </button>
          </div>
        </div>

        {/* Toggles */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginBottom: '20px', padding: '14px', background: 'var(--surface-subtle)', borderRadius: '10px', alignItems: 'center' }}>
          <span style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-muted)' }}>Include in comparison:</span>
          {solutionRows.map((sol) => (
            <label
              key={sol.id}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 14px',
                borderRadius: '8px',
                background: selectedIds.includes(sol.id) ? 'var(--surface)' : 'transparent',
                border: '1px solid ' + (selectedIds.includes(sol.id) ? 'var(--forest)' : 'var(--border-line)'),
                fontSize: '14px',
                fontWeight: '500',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={selectedIds.includes(sol.id)}
                onChange={() => toggleSolution(sol.id)}
              />
              {sol.name}
            </label>
          ))}
          <button
            className="text-button"
            style={{ marginLeft: 'auto' }}
            onClick={() => setSelectedIds(solutionRows.map((s) => s.id))}
          >
            Select All Options
          </button>
        </div>

        {/* Comparison Matrix Table */}
        <div className="table-scroll">
          <table className="comparison-table">
            <thead>
              <tr>
                <th style={{ width: '220px' }}>Evaluation Metric</th>
                {activeSolutions.map((sol) => (
                  <th key={sol.id}>
                    <div className="solution-title">
                      {sol.name}
                      {recommendedId === sol.id && <span>Recommended</span>}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Estimated Cost</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id} style={{ fontWeight: '700', fontSize: '15px', color: 'var(--text-heading)' }}>
                    {sol.cost}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Technical Feasibility</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id}>{sol.feasibility}</td>
                ))}
              </tr>
              <tr>
                <th>Public Safety Improvement</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id} style={{ color: '#16a34a', fontWeight: '600' }}>{sol.safety}</td>
                ))}
              </tr>
              <tr>
                <th>Reliability Gain</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id} style={{ color: '#16a34a', fontWeight: '600' }}>{sol.reliability}</td>
                ))}
              </tr>
              <tr>
                <th>Maintenance Requirement</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id}>{sol.maintenance}</td>
                ))}
              </tr>
              <tr>
                <th>Implementation Timeline</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id}>{sol.duration}</td>
                ))}
              </tr>
              <tr>
                <th>Overall Risk Reduction</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id} className={recommendedId === sol.id ? 'best-value' : ''} style={{ fontSize: '15px' }}>
                    {sol.reduction}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Key Advantages</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id} style={{ fontSize: '14px', color: 'var(--text-main)', lineHeight: '1.5' }}>
                    {sol.pros}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Key Constraints</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id} style={{ fontSize: '14px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
                    {sol.cons}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Decision Action</th>
                {activeSolutions.map((sol) => (
                  <td key={sol.id}>
                    <button
                      className={recommendedId === sol.id ? 'selected-solution' : 'choose-solution'}
                      onClick={() => {
                        setRecommendedId(sol.id)
                        notify?.(`${sol.name} selected as preferred modernization path for ${targetFeeder}.`)
                      }}
                    >
                      {recommendedId === sol.id ? <><Check size={14} /> Selected</> : 'Select Solution'}
                    </button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
