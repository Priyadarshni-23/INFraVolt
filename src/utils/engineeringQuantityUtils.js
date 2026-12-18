function parseMeasuredValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  const text = String(value ?? '').trim()
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(m|km|each|kg|m3|m2|hour|day|set)?$/i)
  if (!match) return null
  const numeric = Number(match[1])
  return Number.isFinite(numeric) && numeric >= 0
    ? { value: numeric, suffixUnit: match[2] || '' }
    : null
}

function measuredSource(survey, candidates, label) {
  for (const candidate of candidates) {
    const pathParts = candidate.path.split('.')
    const field = pathParts.pop()
    const parentPath = pathParts.join('.')
    const parent = parentPath
      ? parentPath.split('.').reduce((value, key) => value?.[key], survey)
      : survey
    const original = parent?.[field]
    if (original === undefined || original === null || original === '') continue
    const parsed = parseMeasuredValue(original)
    if (parsed === null) continue
    const value = typeof parsed === 'number' ? parsed : parsed.value
    const unit = String(
      candidate.unit
      || parent?.[candidate.unitField]
      || (typeof parsed === 'object' ? parsed.suffixUnit : '')
      || '',
    ).trim()
    if (!unit) continue
    return {
      id: `${survey.id || survey.databaseKey}:${candidate.path}`,
      label,
      sourceRecordId: String(survey.id || survey.databaseKey || ''),
      sourcePath: candidate.path,
      sourceValue: value,
      sourceUnit: unit,
    }
  }
  return null
}

export function extractSurveyQuantitySources(survey) {
  if (!survey || typeof survey !== 'object') return []
  return [
    measuredSource(survey, [
      { path: 'streetDetails.length', unitField: 'lengthUnit' },
      { path: 'streetDetails.routeLength', unitField: 'routeLengthUnit' },
      { path: 'streetDetails.routeLengthKm', unit: 'km' },
      { path: 'roadDetails.routeLengthKm', unit: 'km' },
      { path: 'roadDetails.lengthKm', unit: 'km' },
      { path: 'measurements.routeLength', unitField: 'routeLengthUnit' },
      { path: 'measurements.routeLengthKm', unit: 'km' },
      { path: 'routeLengthKm', unit: 'km' },
    ], 'Surveyed route length'),
    measuredSource(survey, [
      { path: 'streetDetails.width', unitField: 'widthUnit' },
      { path: 'streetDetails.widthM', unit: 'm' },
      { path: 'roadDetails.width', unitField: 'widthUnit' },
      { path: 'roadDetails.widthM', unit: 'm' },
      { path: 'measurements.roadWidth', unitField: 'roadWidthUnit' },
      { path: 'measurements.roadWidthM', unit: 'm' },
    ], 'Surveyed carriageway width'),
  ].filter(Boolean)
}

export function validateEngineerQuantity(source, value, unit) {
  if (!source?.sourceRecordId || !source?.sourcePath) {
    throw new Error('Quantity must link to a saved survey measurement.')
  }
  const validatedValue = Number(value)
  if (!Number.isFinite(validatedValue) || validatedValue < 0) {
    throw new Error('Validated quantity must be a non-negative number.')
  }
  const validatedUnit = String(unit || '').trim()
  if (!getCompatibleMeasurementUnits(source.sourceUnit).includes(validatedUnit)) {
    throw new Error('Validated quantity must use a unit compatible with the recorded measurement.')
  }
  return { validatedValue, unit: validatedUnit }
}

export function getCompatibleMeasurementUnits(sourceUnit) {
  const conversions = [
    ['m', 'km'],
    ['m2'],
    ['m3'],
    ['kg'],
    ['each'],
    ['set'],
    ['hour'],
    ['day'],
  ]
  return conversions.find((group) => group.includes(sourceUnit)) || [sourceUnit]
}

export function normalizeAssessmentAlternative(value, index = 0) {
  if (typeof value === 'string') {
    const name = value.trim()
    return name ? {
      id: `legacy-${index}`,
      name,
      designation: 'suitable',
      requiredMaterials: [],
      requiredWorkActivities: [],
      otherCharges: [],
    } : null
  }
  if (!value || typeof value !== 'object') return null
  const name = String(value.name || value.alternative || value.solution || '').trim()
  if (!name) return null
  return {
    ...value,
    id: String(value.id || `alternative-${index}`),
    name,
    designation: ['recommended', 'suitable', 'unsuitable', 'unassessed'].includes(value.designation)
      ? value.designation
      : 'suitable',
    requiredMaterials: normalizeRequirementLines(value.requiredMaterials),
    requiredWorkActivities: normalizeRequirementLines(value.requiredWorkActivities),
    otherCharges: normalizeRequirementLines(value.otherCharges),
  }
}

function normalizeRequirementLines(lines) {
  return Array.isArray(lines)
    ? lines.map((line, index) => ({
      ...line,
      id: String(line?.id || `requirement-${index}`),
    }))
    : []
}

export function validateAssessmentAlternatives(alternatives = [], validatedQuantities = []) {
  const quantityIds = new Set(validatedQuantities.map((quantity) => String(quantity.id || '')))
  const ids = new Set()
  const names = new Set()
  for (const [index, raw] of alternatives.entries()) {
    const alternative = normalizeAssessmentAlternative(raw, index)
    if (!alternative) throw new Error('Each engineering alternative must have a name.')
    if (ids.has(alternative.id)) throw new Error('Engineering alternative IDs must be unique.')
    ids.add(alternative.id)
    const normalizedName = alternative.name.toLowerCase()
    if (names.has(normalizedName)) throw new Error('Engineering alternative names must be unique.')
    names.add(normalizedName)
    for (const line of [
      ...alternative.requiredMaterials,
      ...alternative.requiredWorkActivities,
      ...alternative.otherCharges,
    ]) {
      if (!line.itemCode || !quantityIds.has(String(line.quantityId || ''))) {
        throw new Error(`Requirement lines for '${alternative.name}' must select a rate item and an Engineer-validated quantity.`)
      }
    }
  }
  return alternatives.map((alternative, index) => normalizeAssessmentAlternative(alternative, index)).filter(Boolean)
}
