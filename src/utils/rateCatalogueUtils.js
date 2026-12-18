export const RATE_STATUSES = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Rejected',
  'Expired',
  'Archived',
]

export const RATE_CATEGORIES = [
  'Electrical poles',
  'Distribution transformers',
  'Conductors',
  'Underground cables',
  'XLPE cables',
  'Aerial bundled cables',
  'Insulators',
  'Cross arms',
  'Distribution boxes',
  'Protection equipment',
  'Earthing materials',
  'Underground utility materials',
  'Civil construction materials',
  'Pole installation',
  'Conductor installation',
  'Cable laying',
  'Trenching and excavation',
  'Transformer installation',
  'Civil foundation work',
  'Earthing installation',
  'Testing and commissioning',
  'Other infrastructure materials',
  'Other installation work',
  'Other approved charges',
]

export const RATE_TYPES = ['Material', 'Labour', 'Other']

export const RATE_UNITS = [
  'm',
  'km',
  'each',
  'kg',
  'm3',
  'm2',
  'hour',
  'day',
  'set',
]

function isIsoDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

export function normalizeRateItemCode(value) {
  const itemCode = String(value || '').trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(itemCode)) {
    throw new Error('Item code must contain only letters, numbers, hyphens, or underscores.')
  }
  return itemCode
}

export function validateRateVersionPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Rate details are required.')
  }
  const itemCode = normalizeRateItemCode(value.itemCode)
  const itemName = String(value.itemName || '').trim()
  const category = String(value.category || '').trim()
  const rateType = String(value.rateType || '').trim()
  const unit = String(value.unit || '').trim()
  const currency = String(value.currency || '').trim().toUpperCase()
  const effectiveFrom = String(value.effectiveFrom || '').trim()
  const effectiveUntil = String(value.effectiveUntil || '').trim()
  const unitRate = Number(value.unitRate)

  if (!itemName) throw new Error('Item name is required.')
  if (!category) throw new Error('Category is required.')
  if (!RATE_TYPES.includes(rateType)) throw new Error('Select a valid rate type.')
  if (!unit) throw new Error('Unit of measurement is required.')
  if (!Number.isFinite(unitRate) || unitRate < 0) throw new Error('Unit rate must be a non-negative number.')
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Currency must be a three-letter ISO code.')
  if (!isIsoDate(effectiveFrom)) throw new Error('Effective-from date must be a valid calendar date.')
  if (effectiveUntil && !isIsoDate(effectiveUntil)) {
    throw new Error('Effective-until date must be a valid calendar date.')
  }
  if (effectiveUntil && effectiveUntil < effectiveFrom) {
    throw new Error('Effective-until date cannot be earlier than the effective-from date.')
  }

  return {
    itemCode,
    itemName,
    category,
    rateType,
    description: String(value.description || '').trim(),
    technicalSpecification: String(value.technicalSpecification || '').trim(),
    unit,
    unitRate,
    currency,
    effectiveFrom,
    effectiveUntil: effectiveUntil || null,
  }
}

function flattenVersions(catalogue = []) {
  const rows = Array.isArray(catalogue)
    ? catalogue
    : Object.entries(catalogue || {}).map(([id, value]) => ({ id, ...value }))
  return rows.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    if (entry.itemCode && entry.versionId && entry.status) return [entry]
    const departmentId = entry.departmentId || entry.id
    const itemGroups = entry.items || entry
    return Object.entries(itemGroups || {}).flatMap(([itemCode, versions]) => {
      if (!versions || typeof versions !== 'object') return []
      const versionRows = versions.versions && typeof versions.versions === 'object'
        ? Object.entries(versions.versions)
        : Object.entries(versions)
      return versionRows.map(([versionId, version]) => ({
        ...version,
        departmentId: version?.departmentId || departmentId,
        itemCode: version?.itemCode || versions.itemCode || itemCode,
        versionId: version?.versionId || versionId,
      })).filter((version) => version && typeof version === 'object')
    })
  })
}

export function getEffectiveApprovedRates(catalogue, now = new Date()) {
  const today = now instanceof Date ? now.toISOString().slice(0, 10) : String(now).slice(0, 10)
  const latestByCode = new Map()
  for (const version of flattenVersions(catalogue)) {
    if (version.status !== 'Approved') continue
    if (!isIsoDate(version.effectiveFrom) || version.effectiveFrom > today) continue
    if (version.effectiveUntil && version.effectiveUntil < today) continue
    if (!Number.isFinite(Number(version.unitRate)) || Number(version.unitRate) < 0) continue
    const key = `${version.departmentId || ''}:${String(version.itemCode || '').toUpperCase()}`
    const current = latestByCode.get(key)
    if (!current
      || version.effectiveFrom > current.effectiveFrom
      || (version.effectiveFrom === current.effectiveFrom && Number(version.createdAt || 0) > Number(current.createdAt || 0))) {
      latestByCode.set(key, { ...version, unitRate: Number(version.unitRate) })
    }
  }
  return [...latestByCode.values()]
}

export function calculateAlternativeEstimate(alternative, approvedRates = [], validatedQuantities = [], taxConfig = null, now = new Date()) {
  const rates = new Map(approvedRates.map((rate) => [`${rate.departmentId || ''}:${String(rate.itemCode || '').toUpperCase()}`, rate]))
  const quantities = new Map(validatedQuantities.map((quantity) => [String(quantity.id || ''), quantity]))
  const requirements = [
    ...(alternative?.requiredMaterials || []).map((line) => ({ ...line, rateType: 'Material' })),
    ...(alternative?.requiredWorkActivities || []).map((line) => ({ ...line, rateType: 'Labour' })),
    ...(alternative?.otherCharges || []).map((line) => ({ ...line, rateType: 'Other' })),
  ]
  const lines = requirements.map((requirement) => {
    const quantity = quantities.get(String(requirement.quantityId || ''))
    const rate = rates.get(`${requirement.departmentId || approvedRates[0]?.departmentId || ''}:${String(requirement.itemCode || '').toUpperCase()}`)
    let issue = ''
    if (!requirement.itemCode) issue = 'Rate catalogue item not selected.'
    else if (!rate) issue = `No currently effective approved rate for ${requirement.itemCode}.`
    else if (!quantity || !quantity.validatedByUid || !quantity.validatedAt) issue = 'Engineer-validated quantity is unavailable.'
    else if (!quantity.sourceRecordId || !quantity.sourcePath) issue = 'Quantity source is not traceable to a saved record.'
    else if (!Number.isFinite(Number(quantity.validatedValue)) || Number(quantity.validatedValue) < 0) issue = 'Validated quantity is invalid.'
    else if (String(quantity.unit || '').trim() !== String(rate.unit || '').trim()) issue = `Unit mismatch: quantity is ${quantity.unit || 'not recorded'}; rate is ${rate.unit}.`
    else if (requirement.unit && String(requirement.unit).trim() !== String(quantity.unit || '').trim()) issue = `Requirement unit ${requirement.unit} does not match the validated quantity unit ${quantity.unit}.`
    else if (requirement.rateType && rate.rateType !== requirement.rateType) issue = `Selected rate is ${rate.rateType}, not ${requirement.rateType}.`
    return {
      itemCode: requirement.itemCode || '',
      description: rate?.itemName || requirement.description || requirement.itemCode || 'BOQ item',
      category: rate?.category || requirement.rateType,
      rateType: requirement.rateType,
      specification: rate?.technicalSpecification || '',
      quantity: quantity && Number.isFinite(Number(quantity.validatedValue)) ? Number(quantity.validatedValue) : null,
      unit: quantity?.unit || rate?.unit || '',
      unitRate: rate ? Number(rate.unitRate) : null,
      currency: rate?.currency || '',
      rateVersionId: rate?.versionId || '',
      quantityId: quantity?.id || requirement.quantityId || '',
      quantitySourceId: quantity?.sourceRecordId || '',
      quantitySourcePath: quantity?.sourcePath || '',
      quantityValidatedByUid: quantity?.validatedByUid || '',
      quantityValidatedAt: quantity?.validatedAt || null,
      amount: !issue ? Number((Number(quantity.validatedValue) * Number(rate.unitRate)).toFixed(2)) : null,
      issue,
    }
  })
  const subtotalFor = (rateType) => {
    const matching = lines.filter((line) => line.rateType === rateType)
    return matching.reduce((sum, line) => sum + (line.amount || 0), 0)
  }
  const currencies = new Set(lines.filter((line) => line.currency).map((line) => line.currency))
  const currencyIssue = currencies.size > 1 ? 'BOQ lines use different currencies.' : ''
  const allLinesComplete = lines.length > 0 && lines.every((line) => !line.issue) && !currencyIssue
  const preTaxSubtotal = allLinesComplete
    ? Number(lines.reduce((sum, line) => sum + line.amount, 0).toFixed(2))
    : null
  const taxRateBps = Number(taxConfig?.taxRateBps)
  const currentDate = now instanceof Date ? now.toISOString().slice(0, 10) : String(now).slice(0, 10)
  const taxConfigured = taxConfig
    && Number.isInteger(taxRateBps)
    && taxRateBps >= 0
    && isIsoDate(taxConfig.effectiveFrom)
    && String(taxConfig.effectiveFrom) <= currentDate
  const taxAmount = allLinesComplete && taxConfigured
    ? Number((preTaxSubtotal * taxRateBps / 10000).toFixed(2))
    : null

  return {
    lines,
    materialSubtotal: subtotalFor('Material'),
    labourSubtotal: subtotalFor('Labour'),
    otherChargesSubtotal: subtotalFor('Other'),
    preTaxSubtotal,
    taxRateBps: taxConfigured ? taxRateBps : null,
    taxAmount,
    finalTotal: taxAmount === null ? null : Number((preTaxSubtotal + taxAmount).toFixed(2)),
    currency: currencies.size === 1 ? [...currencies][0] : '',
    currencyIssue,
    isComplete: allLinesComplete && taxConfigured,
    canFinalize: allLinesComplete && taxConfigured,
  }
}
