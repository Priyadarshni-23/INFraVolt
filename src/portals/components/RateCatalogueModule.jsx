import { useEffect, useMemo, useState } from 'react'
import {
  approveRateVersion,
  archiveRateVersion,
  createDepartmentTaxConfiguration,
  createRateDraft,
  createRateRevision,
  rejectRateVersion,
  subscribeCostConfiguration,
  subscribeRateCatalogue,
  subscribeRateCatalogueAudit,
  submitRateForApproval,
  updateRateDraft,
} from '../../services/firebase/rateCatalogueService.js'
import {
  getEffectiveApprovedRates,
  RATE_CATEGORIES,
  RATE_TYPES,
  RATE_UNITS,
} from '../../utils/rateCatalogueUtils.js'

const EMPTY_FORM = {
  itemCode: '',
  itemName: '',
  category: '',
  rateType: '',
  description: '',
  technicalSpecification: '',
  unit: '',
  unitRate: '',
  currency: '',
  effectiveFrom: '',
  effectiveUntil: '',
}

function rateStatus(version, today = new Date().toISOString().slice(0, 10)) {
  if (version.status === 'Approved' && version.effectiveUntil && version.effectiveUntil < today) return 'Expired'
  return version.status || 'Draft'
}

function rateValue(rate) {
  return `${rate.currency || ''} ${Number(rate.unitRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${rate.unit || 'unit'}`
}

export default function RateCatalogueModule({
  role = 'department',
  user,
  departmentId = '',
  organizationId = '',
  departments = [],
  notify,
}) {
  const isSuperAdmin = role === 'super-admin'
  const availableDepartments = useMemo(() => departments
    .map((department) => ({
      id: String(department.departmentId || department.id || '').trim(),
      name: department.name || department.departmentName || department.departmentId || department.id,
      organizationId: String(department.organizationId || department.departmentId || department.id || '').trim(),
    }))
    .filter((department) => department.id), [departments])
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('')
  const selectedDepartment = availableDepartments.find((department) => department.id === selectedDepartmentId)
    || availableDepartments[0]
    || { id: departmentId, name: departmentId, organizationId }
  const activeDepartmentId = isSuperAdmin ? selectedDepartment.id : departmentId
  const activeOrganizationId = isSuperAdmin ? selectedDepartment.organizationId : organizationId
  const scopedUser = useMemo(() => ({
    ...user,
    role: isSuperAdmin ? 'super_admin' : 'department',
    departmentId: activeDepartmentId,
    organizationId: activeOrganizationId,
  }), [activeDepartmentId, activeOrganizationId, isSuperAdmin, user])
  const [catalogueState, setCatalogueState] = useState({ scope: '', rows: [], loading: true, error: '' })
  const [configurationState, setConfigurationState] = useState({ departmentId: '', rows: [], loading: true, error: '' })
  const [auditState, setAuditState] = useState({ key: '', rows: [], loading: false, error: '' })
  const [form, setForm] = useState(EMPTY_FORM)
  const [editing, setEditing] = useState(null)
  const [selectedItemCode, setSelectedItemCode] = useState('')
  const [decisionReasons, setDecisionReasons] = useState({})
  const [taxRatePercent, setTaxRatePercent] = useState('')
  const [taxEffectiveFrom, setTaxEffectiveFrom] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const scope = isSuperAdmin ? 'all' : `${activeDepartmentId}:${activeOrganizationId}`
  const catalogue = useMemo(
    () => catalogueState.scope === scope ? catalogueState.rows : [],
    [catalogueState.rows, catalogueState.scope, scope],
  )
  const catalogueLoading = Boolean(activeDepartmentId)
    && (catalogueState.scope !== scope || catalogueState.loading)
  const currentRates = useMemo(
    () => getEffectiveApprovedRates(catalogue).filter((rate) => (
      rate.departmentId === activeDepartmentId
      && (isSuperAdmin || !rate.organizationId || rate.organizationId === activeOrganizationId)
    )),
    [activeDepartmentId, activeOrganizationId, catalogue, isSuperAdmin],
  )
  const configurationRows = configurationState.departmentId === activeDepartmentId
    ? configurationState.rows
    : []
  const configurationLoading = Boolean(activeDepartmentId)
    && (configurationState.departmentId !== activeDepartmentId || configurationState.loading)
  const configurationError = configurationState.departmentId === activeDepartmentId
    ? configurationState.error
    : ''
  const selectedTaxConfig = configurationRows
    .filter((config) => config.effectiveFrom <= new Date().toISOString().slice(0, 10))
    .sort((left, right) => String(right.effectiveFrom).localeCompare(String(left.effectiveFrom)))[0] || null

  useEffect(() => {
    if (!isSuperAdmin && (!activeDepartmentId || !activeOrganizationId)) return undefined
    if (isSuperAdmin && availableDepartments.length === 0) return undefined
    const activeScope = scope
    return subscribeRateCatalogue({
      departmentId: isSuperAdmin ? undefined : activeDepartmentId,
      includeAll: isSuperAdmin,
      onData: (rows) => setCatalogueState({ scope: activeScope, rows, loading: false, error: '' }),
      onError: (loadError) => setCatalogueState({
        scope: activeScope,
        rows: [],
        loading: false,
        error: loadError?.message || 'Unable to load the rate catalogue.',
      }),
    })
  }, [activeDepartmentId, activeOrganizationId, availableDepartments.length, isSuperAdmin, scope])

  useEffect(() => {
    if (!activeDepartmentId) return undefined
    const selectedId = activeDepartmentId
    return subscribeCostConfiguration({
      departmentId: selectedId,
      onData: (rows) => setConfigurationState({ departmentId: selectedId, rows, loading: false, error: '' }),
      onError: (loadError) => setConfigurationState({
        departmentId: selectedId,
        rows: [],
        loading: false,
        error: loadError?.message || 'Unable to load cost configuration.',
      }),
    })
  }, [activeDepartmentId])

  useEffect(() => {
    if (!activeDepartmentId || !selectedItemCode) return undefined
    const key = `${activeDepartmentId}:${selectedItemCode}`
    return subscribeRateCatalogueAudit({
      departmentId: activeDepartmentId,
      itemCode: selectedItemCode,
      onData: (rows) => setAuditState({ key, rows, loading: false, error: '' }),
      onError: (loadError) => setAuditState({
        key,
        rows: [],
        loading: false,
        error: loadError?.message || 'Unable to load rate audit history.',
      }),
    })
  }, [activeDepartmentId, selectedItemCode])

  const groupedRates = useMemo(() => {
    const groups = new Map()
    for (const version of catalogue) {
      const code = String(version.itemCode || '').toUpperCase()
      if (!code) continue
      if (!groups.has(code)) groups.set(code, [])
      groups.get(code).push(version)
    }
    return [...groups.entries()]
      .map(([itemCode, versions]) => ({
        itemCode,
        versions: versions.sort((left, right) => Number(right.versionNumber || 0) - Number(left.versionNumber || 0)),
      }))
      .sort((left, right) => left.itemCode.localeCompare(right.itemCode))
  }, [catalogue])

  const resetForm = () => {
    setForm(EMPTY_FORM)
    setEditing(null)
    setError('')
    setSuccess('')
  }

  const editDraft = (version) => {
    setSelectedItemCode(version.itemCode)
    setEditing({ itemCode: version.itemCode, versionId: version.versionId })
    setForm({
      ...EMPTY_FORM,
      ...version,
      unitRate: String(version.unitRate),
      effectiveUntil: version.effectiveUntil || '',
    })
    setError('')
    setSuccess('')
  }

  const saveDraft = async (event) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const result = editing
        ? await updateRateDraft(scopedUser, {
            departmentId: activeDepartmentId,
            organizationId: activeOrganizationId,
            itemCode: editing.itemCode,
            versionId: editing.versionId,
            data: form,
          })
        : await createRateDraft(scopedUser, {
            departmentId: activeDepartmentId,
            organizationId: activeOrganizationId,
            data: form,
          })
      setSelectedItemCode(result.itemCode)
      const successMessage = `Draft rate ${result.itemCode} saved as version ${result.versionNumber}.`
      setForm(EMPTY_FORM)
      setEditing(null)
      setError('')
      setSuccess(successMessage)
      notify?.(successMessage)
    } catch (saveError) {
      setError(saveError?.message || 'Unable to save rate draft.')
    } finally {
      setSaving(false)
    }
  }

  const createRevision = async (sourceVersion) => {
    setSaving(true)
    setError('')
    try {
      const result = await createRateRevision(scopedUser, {
        departmentId: activeDepartmentId,
        organizationId: activeOrganizationId,
        itemCode: sourceVersion.itemCode,
        sourceVersion,
      })
      setSelectedItemCode(result.itemCode)
      setEditing({ itemCode: result.itemCode, versionId: result.versionId })
      setForm({
        ...EMPTY_FORM,
        ...result,
        unitRate: String(result.unitRate),
        effectiveUntil: result.effectiveUntil || '',
      })
      setSuccess(`New draft version ${result.versionNumber} created. The approved version was preserved.`)
    } catch (saveError) {
      setError(saveError?.message || 'Unable to create a new rate version.')
    } finally {
      setSaving(false)
    }
  }

  const runRateAction = async (action, version) => {
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const input = {
        departmentId: version.departmentId || activeDepartmentId,
        organizationId: version.organizationId || activeOrganizationId,
        itemCode: version.itemCode,
        versionId: version.versionId,
      }
      if (action === 'submit') await submitRateForApproval(scopedUser, input)
      if (action === 'approve') await approveRateVersion(scopedUser, input)
      if (action === 'reject') await rejectRateVersion(scopedUser, { ...input, reason: decisionReasons[version.versionId] || '' })
      if (action === 'archive') await archiveRateVersion(scopedUser, input)
      setSuccess(`Rate ${version.itemCode} ${action === 'submit' ? 'submitted' : `${action}d`} successfully.`)
    } catch (actionError) {
      setError(actionError?.message || `Unable to ${action} this rate version.`)
    } finally {
      setSaving(false)
    }
  }

  const saveTaxConfig = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await createDepartmentTaxConfiguration(scopedUser, {
        departmentId: activeDepartmentId,
        organizationId: activeOrganizationId,
        taxRatePercent,
        effectiveFrom: taxEffectiveFrom,
      })
      setSuccess('New tax configuration saved. Prior configurations and estimates remain unchanged.')
      setTaxRatePercent('')
      setTaxEffectiveFrom('')
    } catch (saveError) {
      setError(saveError?.message || 'Unable to save tax configuration.')
    } finally {
      setSaving(false)
    }
  }

  const shownRates = isSuperAdmin
    ? catalogue
    : catalogue.filter((version) => version.departmentId === activeDepartmentId)
  const shownGroups = isSuperAdmin
    ? groupedRates
    : groupedRates.filter((group) => group.versions.some((version) => version.departmentId === activeDepartmentId))
  const auditKey = `${activeDepartmentId}:${selectedItemCode}`
  const history = auditState.key === auditKey ? auditState.rows : []
  const auditLoading = Boolean(activeDepartmentId && selectedItemCode)
    && (auditState.key !== auditKey || auditState.loading)
  const auditError = auditState.key === auditKey ? auditState.error : ''

  return (
    <div className="dashboard-stack">
      <section className="panel" style={{ padding: '24px' }}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">{isSuperAdmin ? 'RATE GOVERNANCE' : 'DEPARTMENT COST CONTROLS'}</div>
            <h2>{isSuperAdmin ? 'Material & Labour Rate Approvals' : 'Material & Labour Rate Catalogue'}</h2>
            <p>Only approved, effective rates are used in estimates. Approved versions are retained; revisions create new versions.</p>
          </div>
        </div>
        {isSuperAdmin && (
          <label className="form-field" style={{ display: 'block', maxWidth: '520px', marginBottom: '18px' }}>
            <span>Department</span>
            <select value={selectedDepartment.id || ''} onChange={(event) => {
              setSelectedDepartmentId(event.target.value)
              setSelectedItemCode('')
              resetForm()
            }}>
              <option value="">Select department</option>
              {availableDepartments.map((department) => (
                <option key={department.id} value={department.id}>{department.name} · {department.id}</option>
              ))}
            </select>
          </label>
        )}
        {isSuperAdmin && !activeDepartmentId && <p role="status">Select a department to review rates and cost configuration.</p>}
        {!isSuperAdmin && (!activeDepartmentId || !activeOrganizationId) && (
          <p role="alert">An authenticated department and organization are required to manage rates.</p>
        )}
        {catalogueLoading && <p role="status">Loading rate versions…</p>}
        {catalogueState.scope === scope && catalogueState.error && <p role="alert" style={{ color: '#b91c1c' }}>{catalogueState.error}</p>}
        {shownRates.filter((version) => version.status === 'Pending Approval').length > 0 && (
          <div className="panel" style={{ padding: '18px', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0 }}>Pending rate approvals</h3>
            {shownRates.filter((version) => version.status === 'Pending Approval').map((version) => (
              <div key={version.versionId} style={{ borderTop: '1px solid var(--border-line)', padding: '14px 0' }}>
                <b>{version.itemCode} · {version.itemName} · version {version.versionNumber}</b>
                <p style={{ margin: '6px 0' }}>{version.category} · {rateValue(version)} · effective {version.effectiveFrom}</p>
                <p style={{ margin: '6px 0', color: 'var(--text-muted)' }}>{version.technicalSpecification || 'Specification not provided'}</p>
                {version.createdByUid === user?.uid && (
                  <p role="alert">You created this version. It cannot be self-approved.</p>
                )}
                {isSuperAdmin && (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end' }}>
                    <label className="form-field">
                      <span>Decision reason (required for rejection)</span>
                      <input
                        value={decisionReasons[version.versionId] || ''}
                        onChange={(event) => setDecisionReasons((current) => ({ ...current, [version.versionId]: event.target.value }))}
                      />
                    </label>
                    <button className="primary-button" type="button" disabled={saving || version.createdByUid === user?.uid} onClick={() => runRateAction('approve', version)}>
                      Approve rate
                    </button>
                    <button className="secondary-button" type="button" disabled={saving || !decisionReasons[version.versionId]?.trim()} onClick={() => runRateAction('reject', version)}>
                      Reject rate
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Item / version</th><th>Type &amp; category</th><th>Specification</th><th>Unit rate</th><th>Effective dates</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {shownGroups.flatMap((group) => group.versions.map((version) => (
                <tr key={`${version.departmentId}:${version.versionId}`}>
                  <td>
                    <button type="button" className="text-button" onClick={() => {
                      setSelectedItemCode(version.itemCode)
                      setEditing(null)
                    }}>
                      {version.itemCode} · v{version.versionNumber}
                    </button>
                    <div>{version.itemName}</div>
                  </td>
                  <td>{version.rateType} · {version.category}</td>
                  <td>{version.technicalSpecification || 'Not provided'}</td>
                  <td>{rateValue(version)}</td>
                  <td>{version.effectiveFrom} – {version.effectiveUntil || 'No end date recorded'}</td>
                  <td>{rateStatus(version)}</td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {role === 'department' && version.status === 'Draft' && version.createdByUid === user?.uid && (
                        <>
                          <button type="button" className="secondary-button" onClick={() => editDraft(version)}>Edit draft</button>
                          <button type="button" className="secondary-button" disabled={saving} onClick={() => runRateAction('submit', version)}>Submit for approval</button>
                        </>
                      )}
                      {role === 'department' && version.status === 'Approved' && (
                        <button type="button" className="secondary-button" disabled={saving} onClick={() => createRevision(version)}>Create new version</button>
                      )}
                      {isSuperAdmin && version.status === 'Approved' && (
                        <button type="button" className="secondary-button" disabled={saving} onClick={() => runRateAction('archive', version)}>Archive</button>
                      )}
                    </div>
                  </td>
                </tr>
              )))}
              {!catalogueLoading && !catalogueState.error && shownGroups.length === 0 && (
                <tr><td colSpan="7">No rate versions are recorded for this department.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="detail-note">Department users may create and edit their own drafts. The existing Super Admin role is the only rate-approval authority; an author cannot approve their own submission.</p>
      </section>

      {role === 'department' && activeDepartmentId && (
        <section className="panel" style={{ padding: '24px' }}>
          <div className="panel-heading">
            <div>
              <div className="eyebrow">VERSIONED APPROVED RATES</div>
              <h3>{editing ? `Edit Draft ${editing.itemCode}` : 'Create a rate draft'}</h3>
            </div>
            {editing && <button type="button" className="secondary-button" onClick={resetForm}>New item</button>}
          </div>
          <form onSubmit={saveDraft}>
            <div className="form-grid">
              <label className="form-field"><span>Unique item code</span><input value={form.itemCode} disabled={Boolean(editing)} onChange={(event) => setForm((current) => ({ ...current, itemCode: event.target.value }))} required /></label>
              <label className="form-field"><span>Item name</span><input value={form.itemName} onChange={(event) => setForm((current) => ({ ...current, itemName: event.target.value }))} required /></label>
              <label className="form-field"><span>Rate type</span><select value={form.rateType} onChange={(event) => setForm((current) => ({ ...current, rateType: event.target.value }))} required><option value="">Select type</option>{RATE_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
              <label className="form-field"><span>Category</span><select value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))} required><option value="">Select category</option>{RATE_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
              <label className="form-field"><span>Unit of measurement</span><select value={form.unit} onChange={(event) => setForm((current) => ({ ...current, unit: event.target.value }))} required><option value="">Select unit</option>{RATE_UNITS.map((unit) => <option key={unit}>{unit}</option>)}</select></label>
              <label className="form-field"><span>Unit rate</span><input type="number" min="0" step="0.01" value={form.unitRate} onChange={(event) => setForm((current) => ({ ...current, unitRate: event.target.value }))} required /></label>
              <label className="form-field"><span>Currency (ISO 4217)</span><input maxLength="3" value={form.currency} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value.toUpperCase() }))} placeholder="e.g. INR" required /></label>
              <label className="form-field"><span>Effective from</span><input type="date" value={form.effectiveFrom} onChange={(event) => setForm((current) => ({ ...current, effectiveFrom: event.target.value }))} required /></label>
              <label className="form-field"><span>Effective until (optional)</span><input type="date" value={form.effectiveUntil} onChange={(event) => setForm((current) => ({ ...current, effectiveUntil: event.target.value }))} /></label>
              <label className="form-field"><span>Description</span><textarea rows={2} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></label>
              <label className="form-field"><span>Technical specification</span><textarea rows={2} value={form.technicalSpecification} onChange={(event) => setForm((current) => ({ ...current, technicalSpecification: event.target.value }))} /></label>
            </div>
            {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
            {success && <p role="status">{success}</p>}
            <button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save draft changes' : 'Save as draft'}</button>
          </form>
        </section>
      )}

      {selectedItemCode && (
        <section className="panel" style={{ padding: '22px' }}>
          <h3 style={{ marginTop: 0 }}>Audit history · {selectedItemCode}</h3>
          {auditLoading && <p role="status">Loading rate audit history…</p>}
          {auditError && <p role="alert">{auditError}</p>}
          {!auditLoading && !auditError && history.length === 0 && <p>No audit events are recorded yet.</p>}
          {history.map((event) => (
            <p key={event.id}>{new Date(event.timestamp).toLocaleString()} · {event.action} · {event.actorRole} · {event.actorUid}{event.details ? ` · ${event.details}` : ''}</p>
          ))}
          {currentRates.some((rate) => rate.itemCode === selectedItemCode) && (
            <p>Currently effective approved rate: {rateValue(currentRates.find((rate) => rate.itemCode === selectedItemCode))}</p>
          )}
        </section>
      )}

      {isSuperAdmin && activeDepartmentId && (
        <section className="panel" style={{ padding: '22px' }}>
          <h3 style={{ marginTop: 0 }}>Tax configuration</h3>
          {configurationLoading && <p role="status">Loading tax configuration…</p>}
          {!configurationLoading && configurationError && <p role="alert">{configurationError}</p>}
          <p>{selectedTaxConfig
            ? `Current effective configured tax: ${(selectedTaxConfig.taxRateBps / 100).toFixed(2)}% from ${selectedTaxConfig.effectiveFrom}.`
            : 'No tax configuration is recorded. Estimates will show a pre-tax subtotal and withhold the final total.'}</p>
          <form onSubmit={saveTaxConfig} className="form-grid">
            <label className="form-field"><span>Tax rate (%)</span><input type="number" min="0" max="100" step="0.01" value={taxRatePercent} onChange={(event) => setTaxRatePercent(event.target.value)} required /></label>
            <label className="form-field"><span>Effective from</span><input type="date" value={taxEffectiveFrom} onChange={(event) => setTaxEffectiveFrom(event.target.value)} required /></label>
            <button type="submit" className="primary-button" disabled={saving}>Save new tax version</button>
          </form>
        </section>
      )}
      {error && !editing && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}
      {success && !editing && <p role="status">{success}</p>}
    </div>
  )
}
