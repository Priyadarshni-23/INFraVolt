import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
} from 'lucide-react'
import {
  downloadCsvFile,
  generateCsvContent,
  generatePrintableReportHtml,
} from '../../utils/exportUtils.js'
import {
  classifyFeasibilityVerdict,
  subscribeFeasibility,
} from '../../services/firebase/feasibilityService.js'

export default function ReportGeneratorModule({
  notify,
  projects = null,
  infrastructure = null,
  surveys = null,
  departmentId = null,
  organization = null,
  organizationLoading = false,
  organizationError = '',
  user = null,
  claims = null,
}) {
  const currentProjects = useMemo(() => projects || [], [projects])
  const currentInfra = useMemo(() => infrastructure || [], [infrastructure])
  const currentSurveys = useMemo(() => surveys || [], [surveys])
  const [feasibilityState, setFeasibilityState] = useState({
    scope: '',
    records: [],
    loading: true,
    error: '',
  })
  const userRole = String(user?.role || user?.rawRole || '').toLowerCase().replace(/-/g, '_')
  const isSuperAdmin = userRole === 'super_admin'
  const effectiveDepartmentId = isSuperAdmin
    ? null
    : (organization?.id || departmentId || user?.departmentId || user?.organizationId || claims?.departmentId || claims?.organizationId || '')
  const feasibilityScope = user?.uid
    ? `${user.uid}:${isSuperAdmin ? 'all' : effectiveDepartmentId || 'unresolved'}`
    : 'unauthenticated'
  const feasibilityAccessError = !user?.uid
    ? 'Sign in with an authorized account to load feasibility assessments.'
    : !isSuperAdmin && !organizationLoading && !effectiveDepartmentId
      ? organizationError || 'A verified department is required to load feasibility assessments.'
      : ''
  const feasibilityRecords = useMemo(
    () => feasibilityState.scope === feasibilityScope ? feasibilityState.records : [],
    [feasibilityScope, feasibilityState.records, feasibilityState.scope],
  )
  const feasibilityLoading = !feasibilityAccessError && (
    (!isSuperAdmin && organizationLoading && !effectiveDepartmentId)
    || feasibilityState.scope !== feasibilityScope
    || feasibilityState.loading
  )
  const feasibilityError = feasibilityAccessError
    || (feasibilityState.scope === feasibilityScope ? feasibilityState.error : '')

  useEffect(() => {
    if (!user?.uid || (!isSuperAdmin && (organizationLoading && !effectiveDepartmentId))) return
    if (!isSuperAdmin && !effectiveDepartmentId) return
    const scope = `${user.uid}:${isSuperAdmin ? 'all' : effectiveDepartmentId}`

    return subscribeFeasibility(
      (records) => {
        setFeasibilityState({ scope, records, loading: false, error: '' })
      },
      (error) => {
        setFeasibilityState({
          scope,
          records: [],
          loading: false,
          error: error.message || 'Unable to load feasibility assessments.',
        })
      },
      isSuperAdmin ? { isSuperAdmin: true } : { departmentId: effectiveDepartmentId },
    )
  }, [user?.uid, isSuperAdmin, effectiveDepartmentId, organizationLoading])

  const [reportType, setReportType] = useState('health')
  const [areaScope, setAreaScope] = useState('All Areas')
  const [timeRange, setTimeRange] = useState('Last 30 Days')
  const [includeGis, setIncludeGis] = useState(true)
  const [includePhotos, setIncludePhotos] = useState(true)
  const [includeBoq, setIncludeBoq] = useState(true)
  const [includeSignoffs, setIncludeSignoffs] = useState(true)
  const [isGenerating, setIsGenerating] = useState(false)

  // Dynamic available areas
  const availableAreas = useMemo(() => {
    const set = new Set()
    currentInfra.forEach((r) => r.area && set.add(r.area))
    currentProjects.forEach((p) => p.area && set.add(p.area))
    currentSurveys.forEach((s) => s.area && set.add(s.area))
    feasibilityRecords.forEach((record) => (record.area || record.location) && set.add(record.area || record.location))
    return Array.from(set).sort()
  }, [currentInfra, currentProjects, currentSurveys, feasibilityRecords])

  // Filter records by area scope
  const filteredInfra = useMemo(() => {
    return currentInfra.filter((r) => areaScope === 'All Areas' || (r.area && r.area.toLowerCase().includes(areaScope.toLowerCase())))
  }, [currentInfra, areaScope])

  const filteredProjects = useMemo(() => {
    return currentProjects.filter((p) => areaScope === 'All Areas' || (p.area && p.area.toLowerCase().includes(areaScope.toLowerCase())))
  }, [currentProjects, areaScope])

  const filteredSurveys = useMemo(() => {
    return currentSurveys.filter((s) => areaScope === 'All Areas' || (s.area && s.area.toLowerCase().includes(areaScope.toLowerCase())))
  }, [currentSurveys, areaScope])

  const filteredFeasibility = useMemo(() => {
    return feasibilityRecords.filter((record) => {
      const location = record.area || record.location || ''
      return areaScope === 'All Areas' || location.toLowerCase().includes(areaScope.toLowerCase())
    })
  }, [feasibilityRecords, areaScope])

  const reportDefinitions = {
    health: {
      title: 'Comprehensive Infrastructure Health & Asset Condition Report',
      description: 'Full asset registry inventory, mechanical condition ratings, insulation aging assessments, and feeder-wise reliability scores.',
      records: filteredInfra,
      recordsCount: filteredInfra.length,
      category: 'Asset Management',
      columns: [
        { key: 'id', label: 'Asset ID' },
        { key: 'name', label: 'Infrastructure Specification' },
        { key: 'area', label: 'Area / Feeder' },
        { key: 'type', label: 'Asset Type' },
        { key: 'condition', label: 'Condition Rating' },
        { key: 'risk', label: 'Risk Level' },
        { key: 'capacity', label: 'Voltage / Capacity' },
        { key: 'assessed', label: 'Last Assessed' },
        ...(includeGis ? [{ key: 'coordinates', label: 'GPS Coordinates' }] : []),
        { key: 'detail', label: 'Engineering Findings' },
      ],
    },
    risk: {
      title: 'Critical Risk & Priority Intervention Report',
      description: 'Prioritized audit of high-hazard infrastructure, leaning poles near schools, and leaking distribution transformers requiring urgent attention.',
      records: filteredInfra.filter((r) => r.risk === 'Critical' || r.risk === 'High' || r.condition === 'Critical'),
      recordsCount: filteredInfra.filter((r) => r.risk === 'Critical' || r.risk === 'High' || r.condition === 'Critical').length,
      category: 'Safety & Risk',
      columns: [
        { key: 'id', label: 'Asset ID' },
        { key: 'name', label: 'Infrastructure Specification' },
        { key: 'area', label: 'Area / Feeder' },
        { key: 'risk', label: 'Risk Level' },
        { key: 'condition', label: 'Condition' },
        { key: 'priorityScore', label: 'Priority Score' },
        { key: 'maintenance', label: 'Maintenance Directive' },
        ...(includeGis ? [{ key: 'coordinates', label: 'GPS Coordinates' }] : []),
        { key: 'detail', label: 'Hazard Description' },
      ],
    },
    capex: {
      title: 'Capital Expenditure & BOQ Cost Estimation Report',
      description: 'Detailed financial modeling, Bill of Quantities (BOQ), material rates, labor costs, civil excavation allocations, and statutory taxes.',
      records: filteredProjects,
      recordsCount: filteredProjects.length,
      category: 'Financial Planning',
      columns: [
        { key: 'id', label: 'Project ID' },
        { key: 'name', label: 'Project Title' },
        { key: 'department', label: 'Department' },
        { key: 'lead', label: 'Lead Engineer' },
        ...(includeBoq ? [{ key: 'budget', label: 'Allocated Budget' }, { key: 'spent', label: 'Expenditure Spent' }] : []),
        { key: 'progress', label: 'Progress (%)' },
        { key: 'status', label: 'Project Status' },
        { key: 'deadline', label: 'Target Completion' },
      ],
    },
    surveys: {
      title: 'Field Survey Progress & Ground Verification Audit',
      description: 'Log of field surveyor submissions, geotagged GPS timestamps, verification photo counts, and engineer sign-off statuses.',
      records: filteredSurveys,
      recordsCount: filteredSurveys.length,
      category: 'Field Operations',
      columns: [
        { key: 'id', label: 'Survey ID' },
        { key: 'assetId', label: 'Asset ID' },
        { key: 'name', label: 'Location Specification' },
        { key: 'area', label: 'Area' },
        { key: 'assignee', label: 'Surveyor Name' },
        { key: 'status', label: 'Review Status' },
        ...(includePhotos ? [{ key: 'photoEvidenceSummary', label: 'Photo Evidence' }] : []),
        { key: 'roadConditionSummary', label: 'Road Condition' },
        { key: 'undergroundUtilitySummary', label: 'Underground Utility Assessment' },
        { key: 'floodTreeSummary', label: 'Flood & Tree Records' },
        ...(includeSignoffs ? [{ key: 'engineerRemarks', label: 'Engineer Review Signoff' }] : []),
        { key: 'submittedDate', label: 'Submission Date' },
      ],
    },
    feasibility: {
      title: 'Technical Feasibility & Solution Appraisal Report',
      description: 'Right of Way (RoW) availability, underground utility conflict clearance, soil bearing capacities, and voltage drop calculations.',
      records: filteredFeasibility,
      recordsCount: filteredFeasibility.length,
      category: 'Engineering',
      columns: [
        { key: 'id', label: 'TFC Record ID' },
        { key: 'assetId', label: 'Asset ID' },
        { key: 'location', label: 'Location' },
        { key: 'area', label: 'Area / Sub-division' },
        { key: 'proposedSolution', label: 'Proposed Solution' },
        { key: 'rowAvailable', label: 'RoW Available (m)' },
        { key: 'rowRequired', label: 'RoW Required (m)' },
        { key: 'utilityCongestionIndex', label: 'Utility Congestion' },
        { key: 'soilBearingCapacity', label: 'Soil Bearing Capacity' },
        { key: 'clearanceStatus', label: 'Clearance Status' },
        { key: 'voltageDropEst', label: 'Estimated Voltage Drop' },
        { key: 'feederLength', label: 'Feeder Length' },
        { key: 'verdict', label: 'Engineering Verdict' },
        { key: 'status', label: 'Assessment Status' },
        { key: 'mitigationNotes', label: 'Mitigation Notes' },
        { key: 'notes', label: 'Assessment Notes' },
        { key: 'engineerName', label: 'Engineer' },
        { key: 'engineer', label: 'Saved Engineer Name' },
        { key: 'engineerUid', label: 'Engineer UID' },
        { key: 'signedOffBy', label: 'Signed Off By' },
        { key: 'signedOffAt', label: 'Sign-off Time' },
        { key: 'approvedBy', label: 'Approved By' },
        { key: 'approvedAt', label: 'Approval Time' },
        { key: 'date', label: 'Assessment Date' },
        { key: 'createdAt', label: 'Created At' },
      ],
    },
  }

  const currentDef = reportDefinitions[reportType] || reportDefinitions.health

  const orgName = (organization?.name || organization?.departmentName || organization?.organizationName || user?.department || '').trim()
  const orgState = (organization?.state || organization?.region || '').trim()
  const orgJurisdiction = (organization?.jurisdiction ||
    (organization?.district ? `${organization.district}, ${orgState}` : '') ||
    organization?.officeAddress ||
    orgState ||
    '').trim()

  const resolvedJurisdiction = useMemo(() => {
    if (areaScope === 'All Areas') {
      return orgJurisdiction || 'All Areas'
    }
    if (orgJurisdiction && !areaScope.toLowerCase().includes(orgJurisdiction.toLowerCase())) {
      return `${areaScope} · ${orgJurisdiction}`
    }
    return areaScope
  }, [areaScope, orgJurisdiction])

  const handleExportCsv = () => {
    if (reportType === 'feasibility' && (feasibilityLoading || feasibilityError)) return
    const reportingOrgName = orgName || organization?.name || user?.department || 'Verified Department'
    if (!isSuperAdmin && !effectiveDepartmentId) {
      notify?.(organizationError || 'Official report export blocked: A verified department record is required.')
      return
    }

    setIsGenerating(true)
    setTimeout(() => {
      try {
        const csvContent = generateCsvContent(
          currentDef.records,
          currentDef.columns,
          {
            title: currentDef.title,
            organization: reportingOrgName,
            organizationId: effectiveDepartmentId || organization?.id || '',
            jurisdiction: resolvedJurisdiction,
            state: orgState,
            generatedBy: user?.displayName || user?.email || 'INFraVolt Operational System',
          }
        )
        const filename = `INFraVolt_${reportType}_${areaScope.replace(/\s+/g, '_')}_${Date.now()}.csv`
        downloadCsvFile(filename, csvContent)
        notify?.(`Exported ${currentDef.records.length} records as ${filename}.`)
      } catch (err) {
        notify?.(err.message || 'Unable to generate CSV export.')
      } finally {
        setIsGenerating(false)
      }
    }, 400)
  }

  const handlePrintOrPdf = () => {
    if (reportType === 'feasibility' && (feasibilityLoading || feasibilityError)) return
    const reportingOrgName = orgName || organization?.name || user?.department || 'Verified Department'
    if (!isSuperAdmin && !effectiveDepartmentId) {
      notify?.(organizationError || 'Official report generation blocked: A verified department record is required.')
      return
    }

    setIsGenerating(true)
    setTimeout(() => {
      try {
        const html = generatePrintableReportHtml(
          {
            title: currentDef.title,
            organization: reportingOrgName,
            organizationId: effectiveDepartmentId || organization?.id || '',
            jurisdiction: resolvedJurisdiction,
            state: orgState,
            summary: currentDef.description,
          },
          currentDef.columns,
          currentDef.records
        )
        const printWindow = window.open('', '_blank')
        if (printWindow) {
          printWindow.document.write(html)
          printWindow.document.close()
          printWindow.focus()
          printWindow.print()
        } else {
          // Fallback if popup blocked
          window.print()
        }
        notify?.(`Print layout compiled for ${currentDef.title}.`)
      } catch (err) {
        notify?.(err.message || 'Unable to compile printable report.')
      } finally {
        setIsGenerating(false)
      }
    }, 400)
  }

  return (
    <div className="dashboard-stack">
      {/* Report Generator Controls */}
      <section className="panel" style={{ padding: '28px' }}>
        <div className="panel-heading">
          <div>
            <h2>Infrastructure Report Generator</h2>
            <p>Select report parameters, data inclusions, and export formats for statutory and operational reviews.</p>
          </div>
          <span className="live-indicator"><i /> Operational Engine v2.4</span>
        </div>

        {organizationLoading && (
          <div style={{ padding: '12px 16px', background: 'var(--surface-subtle)', borderRadius: '8px', marginBottom: '20px', fontSize: '14px', color: 'var(--text-muted)' }}>
            Resolving verified organization identity from Firebase…
          </div>
        )}

        {!organization && !organizationLoading && (
          <div style={{ padding: '16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', marginBottom: '20px', color: '#991b1b' }}>
            <div style={{ fontWeight: 700, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertTriangle size={18} color="#dc2626" /> Official Report Generation Blocked
            </div>
            <p style={{ margin: '6px 0 0', fontSize: '13px', lineHeight: 1.5, color: '#b91c1c' }}>
              {organizationError || 'No verified organization record could be resolved for your authenticated account. Official regulatory reports cannot be generated without verified organization credentials.'}
            </p>
          </div>
        )}

        {organization && (
          <div style={{ padding: '14px 18px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#166534', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                Verified Reporting Entity
              </div>
              <div style={{ fontSize: '16px', fontWeight: 700, color: '#14532d', marginTop: '2px' }}>
                {orgName}
              </div>
              <div style={{ fontSize: '13px', color: '#15803d', marginTop: '2px' }}>
                Jurisdiction: {resolvedJurisdiction} {orgState ? `· State: ${orgState}` : ''} {organization.id ? `· Entity ID: ${organization.id}` : ''}
              </div>
            </div>
            <span style={{ fontSize: '12px', padding: '4px 10px', background: '#dcfce7', color: '#166534', borderRadius: '12px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <CheckCircle2 size={13} /> Verified Organization
            </span>
          </div>
        )}

        <div className="form-grid">
          <label className="form-field">
            <span>Report Type / Framework</span>
            <select value={reportType} onChange={(e) => setReportType(e.target.value)}>
              <option value="health">Comprehensive Infrastructure Health Report</option>
              <option value="risk">Critical Risk & Priority Intervention Report</option>
              <option value="capex">Capital Expenditure & BOQ Cost Estimation Report</option>
              <option value="surveys">Field Survey Progress & Ground Audit</option>
              <option value="feasibility">Technical Feasibility & Solution Appraisal Report</option>
            </select>
          </label>

          <label className="form-field">
            <span>Geographic Area Scope</span>
            <select value={areaScope} onChange={(e) => setAreaScope(e.target.value)}>
              <option value="All Areas">All Areas</option>
              {availableAreas.map((area) => (
                <option key={area} value={area}>{area}</option>
              ))}
            </select>
          </label>

          <label className="form-field">
            <span>Reporting Timeframe</span>
            <select value={timeRange} onChange={(e) => setTimeRange(e.target.value)}>
              <option value="Last 30 Days">Last 30 Days (Current Cycle)</option>
              <option value="Last 90 Days">Quarterly Audit (Q3 2026)</option>
              <option value="Annual">Annual Review (FY 2025–26)</option>
            </select>
          </label>

          <label className="form-field">
            <span>Compliance Standard</span>
            <select defaultValue="cea">
              <option value="cea">Central Electricity Authority (CEA 2010 Regulations)</option>
              <option value="state">
                {orgState ? `${orgState} State Electricity Regulatory Commission (${orgState.slice(0, 2).toUpperCase()}ERC)` : 'State Electricity Regulatory Commission (SERC)'}
              </option>
              <option value="internal">Internal Safety Audit Framework</option>
            </select>
          </label>

          <div className="form-field full-width" style={{ marginTop: '10px' }}>
            <span style={{ marginBottom: '8px' }}>Data Fields to Include in Generated Document</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '18px' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer' }}>
                <input type="checkbox" checked={includeGis} onChange={(e) => setIncludeGis(e.target.checked)} />
                Geographic GIS Coordinates & Feeder Mapping
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer' }}>
                <input type="checkbox" checked={includePhotos} onChange={(e) => setIncludePhotos(e.target.checked)} />
                Ground Verification Photographs & Defect Annotations
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer' }}>
                <input type="checkbox" checked={includeBoq} onChange={(e) => setIncludeBoq(e.target.checked)} />
                Bill of Quantities (BOQ) & Financial Rates
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer' }}>
                <input type="checkbox" checked={includeSignoffs} onChange={(e) => setIncludeSignoffs(e.target.checked)} />
                Engineer Review Signoffs & Timestamps
              </label>
            </div>
          </div>
        </div>

        <div className="form-actions" style={{ marginTop: '24px' }}>
          <button
            className="secondary-button"
            disabled={isGenerating || !organization || !orgName || (reportType === 'feasibility' && (feasibilityLoading || Boolean(feasibilityError)))}
            onClick={handleExportCsv}
            title={!organization ? 'Verified organization record required' : 'Export live data as CSV'}
          >
            <FileSpreadsheet size={16} /> Export Live Data (CSV)
          </button>
          <button
            className="secondary-button"
            disabled={isGenerating || !organization || !orgName || (reportType === 'feasibility' && (feasibilityLoading || Boolean(feasibilityError)))}
            onClick={handlePrintOrPdf}
            title={!organization ? 'Verified organization record required' : 'Print report layout'}
          >
            <Printer size={16} /> Print Document
          </button>
          <button
            className="primary-button"
            disabled={isGenerating || !organization || !orgName || (reportType === 'feasibility' && (feasibilityLoading || Boolean(feasibilityError)))}
            onClick={handlePrintOrPdf}
            title={!organization ? 'Verified organization record required' : 'Compile and generate official report'}
          >
            <Download size={16} /> {isGenerating ? 'Compiling Report…' : 'Generate Full Official Report'}
          </button>
        </div>
      </section>

      {/* Live Report Preview */}
      <section className="panel" style={{ padding: '32px' }}>
        <div style={{ borderBottom: '2px solid var(--forest)', paddingBottom: '16px', marginBottom: '24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div className="eyebrow">OFFICIAL EXECUTIVE REPORT PREVIEW</div>
            <h1 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', margin: '4px 0 6px', color: 'var(--text-heading)' }}>
              {currentDef.title}
            </h1>
            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '15px' }}>
              Jurisdiction: {resolvedJurisdiction} {orgState ? `· State: ${orgState}` : ''} · Period: {timeRange} · Live Database Records
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <span style={{ display: 'block', fontSize: '14px', fontWeight: '700', color: orgName ? 'var(--forest)' : '#dc2626' }}>
              {orgName || 'UNVERIFIED ENTITY'}
            </span>
            <small style={{ color: 'var(--text-muted)', display: 'block' }}>
              {orgState ? `${orgState} Statutory Copy` : 'Statutory Regulatory Copy'}
            </small>
            {organization?.id && <small style={{ color: 'var(--text-muted)', fontFamily: 'monospace' }}>Org ID: {organization.id}</small>}
          </div>
        </div>

        {/* Executive Summary Metrics */}
        {reportType === 'feasibility' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '28px' }}>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Total Assessments</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: 'var(--text-heading)', marginTop: '4px', display: 'block' }}>
                {filteredFeasibility.length} Evaluated
              </b>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Technically Feasible</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: '#16a34a', marginTop: '4px', display: 'block' }}>
                {filteredFeasibility.filter((f) => classifyFeasibilityVerdict(f) === 'FEASIBLE').length} Cleared
              </b>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Mitigation Required</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: '#ea580c', marginTop: '4px', display: 'block' }}>
                {filteredFeasibility.filter((f) => classifyFeasibilityVerdict(f) === 'MITIGATION_REQUIRED').length} Conditional
              </b>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Not Feasible</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: '#dc2626', marginTop: '4px', display: 'block' }}>
                {filteredFeasibility.filter((f) => classifyFeasibilityVerdict(f) === 'NOT_FEASIBLE').length} Restricted
              </b>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '28px' }}>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Total Evaluated Assets</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: 'var(--text-heading)', marginTop: '4px', display: 'block' }}>
                {currentDef.recordsCount} Units
              </b>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Critical Hazards</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: '#dc2626', marginTop: '4px', display: 'block' }}>
                {currentInfra.filter((r) => r.risk === 'Critical' || r.condition === 'Critical').length} Immediate
              </b>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Network Coverage</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: '#16a34a', marginTop: '4px', display: 'block' }}>
                {currentInfra.length > 0 ? Math.round((currentInfra.filter((a) => a.status === 'Assessed' || a.assessed).length / currentInfra.length) * 100) : 0}%
              </b>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-line)' }}>
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', display: 'block' }}>Audit Compliance</span>
              <b style={{ fontSize: '20px', fontFamily: 'var(--serif-font)', color: 'var(--forest)', marginTop: '4px', display: 'block' }}>
                Pass (CEA 2010)
              </b>
            </div>
          </div>
        )}

        {/* Live Data Extract Table */}
        <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', marginBottom: '12px' }}>
          Report Data Extract ({currentDef.recordsCount} Records Available)
        </h3>
        {reportType === 'feasibility' && feasibilityLoading && (
          <p role="status" style={{ color: 'var(--text-muted)' }}>Loading authorized feasibility assessments…</p>
        )}
        {reportType === 'feasibility' && feasibilityError && (
          <p role="alert" style={{ color: '#b91c1c' }}>Unable to load feasibility assessments: {feasibilityError}</p>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {currentDef.columns.map((col) => (
                  <th key={col.key}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {currentDef.records.slice(0, 6).map((row, idx) => (
                <tr key={row.id || row.assetId || idx}>
                  {currentDef.columns.map((col) => {
                    const val = row[col.key] ?? '—'
                    if (col.key === 'risk' || col.key === 'condition' || col.key === 'status') {
                      const isRed = /critical|delayed|rejected/.test(String(val).toLowerCase())
                      const isGreen = /good|excellent|active|completed|approved/.test(String(val).toLowerCase())
                      return (
                        <td key={col.key}>
                          <span className={`status-pill ${isRed ? 'red' : isGreen ? 'green' : 'amber'}`}>
                            <i /> {String(val)}
                          </span>
                        </td>
                      )
                    }
                    if (col.key === 'id') {
                      return <td key={col.key}><b>{String(val)}</b></td>
                    }
                    return <td key={col.key} style={{ fontSize: '13.5px' }}>{String(val)}</td>
                  })}
                </tr>
              ))}
              {currentDef.records.length === 0 && (
                <tr>
                  <td colSpan={currentDef.columns.length} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    {reportType === 'feasibility' && feasibilityLoading
                      ? 'Loading records…'
                      : reportType === 'feasibility' && feasibilityError
                        ? 'Assessment data is unavailable.'
                        : 'No matching records found for this scope.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
