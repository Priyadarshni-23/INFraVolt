import { useState } from 'react'
import {
  ArrowRight,
  Download,
  Filter,
} from 'lucide-react'

export default function PriorityEngineModule({ assets = null, onSelectAsset, notify }) {
  const [selectedUrgency, setSelectedUrgency] = useState('All')
  const [selectedArea, setSelectedArea] = useState('All')

  const currentAssets = assets || []

  // Dynamic area list from actual assets
  const availableAreas = Array.from(new Set(currentAssets.map((a) => a.area).filter(Boolean))).sort()

  // Calculate dynamic priorities and rankings
  const rankedAssets = [...currentAssets]
    .map((asset) => {
      let conditionScore = asset.condition === 'Critical' ? 38 : asset.condition === 'Poor' ? 32 : asset.condition === 'Fair' ? 20 : 8
      let exposureScore = asset.risk === 'Critical' ? 24 : asset.risk === 'High' ? 18 : 12
      let faultScore = asset.risk === 'Critical' ? 19 : asset.risk === 'High' ? 15 : 8
      let envScore = (asset.detail || '').includes('Vegetation') || (asset.detail || '').includes('corrosion') ? 14 : 7
      let totalScore = conditionScore + exposureScore + faultScore + envScore
      let urgency = totalScore >= 90 ? 'Immediate (24 hrs)' : totalScore >= 80 ? 'Critical (7 days)' : totalScore >= 60 ? 'High (30 days)' : 'Planned'

      return {
        ...asset,
        computedScore: totalScore,
        urgency,
        conditionScore,
        exposureScore,
        faultScore,
        envScore,
      }
    })
    .sort((a, b) => b.computedScore - a.computedScore)

  const filteredAssets = rankedAssets.filter((asset) => {
    const matchesUrgency = selectedUrgency === 'All' || asset.urgency.startsWith(selectedUrgency)
    const matchesArea = selectedArea === 'All' || (asset.area || '').toLowerCase().includes(selectedArea.toLowerCase())
    return matchesArea && matchesUrgency
  })

  return (
    <div className="dashboard-stack">
      {/* Priority Engine Overview Banner */}
      <section className="panel" style={{ padding: '26px 30px', background: 'linear-gradient(135deg, rgba(41, 72, 59, 0.08) 0%, rgba(199, 125, 90, 0.08) 100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '20px' }}>
          <div>
            <div className="eyebrow">AUTOMATED INFRASTRUCTURE RISK RANKING</div>
            <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '24px', margin: '4px 0 8px', color: 'var(--text-heading)' }}>
              Priority Engine: Risk & Condition-Weighted Interventions
            </h2>
            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '15px', maxWidth: '800px' }}>
              The priority engine weighs structural deterioration, public pedestrian density, historical trip records,
              and environmental flood/tree threats to sequence engineering interventions for maximum public safety.
            </p>
          </div>
          <button
            className="primary-button"
            onClick={() => notify?.('Capital Action Plan generated and synced with projects pipeline.')}
          >
            <Download size={16} /> Generate Capital Action Plan
          </button>
        </div>
      </section>

      {/* Filter Bar */}
      <div className="table-toolbar">
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px', border: '1px solid var(--border-line)', borderRadius: '8px', padding: '0 12px', background: 'var(--surface)' }}>
            <Filter size={15} />
            <select
              value={selectedUrgency}
              onChange={(e) => setSelectedUrgency(e.target.value)}
              style={{ border: 0, outline: 0, background: 'transparent', fontSize: '14px' }}
            >
              <option value="All">All Urgency Windows</option>
              <option value="Immediate">Immediate (24 hrs)</option>
              <option value="Critical">Critical (7 days)</option>
              <option value="High">High (30 days)</option>
              <option value="Planned">Planned Monitoring</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px', border: '1px solid var(--border-line)', borderRadius: '8px', padding: '0 12px', background: 'var(--surface)' }}>
            <Filter size={15} />
            <select
              value={selectedArea}
              onChange={(e) => setSelectedArea(e.target.value)}
              style={{ border: 0, outline: 0, background: 'transparent', fontSize: '14px' }}
            >
              <option value="All">All Areas</option>
              {availableAreas.map((area) => (
                <option key={area} value={area}>{area}</option>
              ))}
            </select>
          </label>
        </div>
        <span style={{ fontSize: '14px', color: 'var(--text-muted)' }}>
          Showing <b>{filteredAssets.length}</b> prioritized infrastructure assets
        </span>
      </div>

      {/* Ranked Asset Priority Table */}
      <section className="panel" style={{ padding: '24px' }}>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th style={{ width: '80px' }}>Rank</th>
                <th>Infrastructure Asset</th>
                <th>Area / Feeder</th>
                <th>Type</th>
                <th>Priority Score</th>
                <th>Urgency Window</th>
                <th>Prioritization Rationale & Hazards</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredAssets.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                    No prioritized infrastructure records available.
                  </td>
                </tr>
              ) : (
                filteredAssets.map((asset, index) => {
                const isImmediate = asset.urgency.startsWith('Immediate')
                const isCritical = asset.urgency.startsWith('Critical')

                return (
                  <tr key={asset.id}>
                    <td>
                      <span
                        style={{
                          display: 'inline-grid',
                          width: '34px',
                          height: '34px',
                          placeItems: 'center',
                          borderRadius: '50%',
                          background: index === 0 ? '#dc2626' : index === 1 ? '#ea580c' : index === 2 ? '#d97706' : 'var(--surface-subtle)',
                          color: index < 3 ? '#ffffff' : 'var(--text-main)',
                          fontWeight: '700',
                          fontSize: '14px',
                        }}
                      >
                        #{index + 1}
                      </span>
                    </td>
                    <td>
                      <div className="primary-cell">
                        <b>{asset.id}</b>
                        <small>{asset.name}</small>
                      </div>
                    </td>
                    <td>
                      <b>{asset.area}</b>
                      <small style={{ display: 'block', color: 'var(--text-muted)' }}>{asset.feeder || 'Urban Grid'}</small>
                    </td>
                    <td>
                      <span className="type-cell">{asset.type}</span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '18px', fontWeight: '700', color: isImmediate || isCritical ? '#dc2626' : 'var(--forest)' }}>
                          {asset.computedScore}
                        </span>
                        <div style={{ width: '60px', height: '6px', borderRadius: '3px', background: 'var(--surface-subtle)', overflow: 'hidden' }}>
                          <div style={{ width: `${asset.computedScore}%`, height: '100%', background: isImmediate || isCritical ? '#dc2626' : 'var(--forest)' }} />
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`status-pill ${isImmediate ? 'red' : isCritical ? 'amber' : 'blue'}`}>
                        <i /> {asset.urgency}
                      </span>
                    </td>
                    <td style={{ maxWidth: '340px', fontSize: '14px', color: 'var(--text-main)', lineHeight: '1.4' }}>
                      {asset.detail}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        className="small-button"
                        onClick={() => {
                          onSelectAsset?.(asset)
                          notify?.(`Priority intervention opened for ${asset.id}`)
                        }}
                      >
                        Inspect <ArrowRight size={13} />
                      </button>
                    </td>
                  </tr>
                )
              }))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
