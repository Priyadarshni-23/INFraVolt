function listValues(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
  if (value && typeof value === 'object') return Object.values(value)
  return []
}

function optionName(option) {
  if (typeof option === 'string') return option.trim()
  if (!option || typeof option !== 'object') return ''
  return String(
    option.name
    || option.solution
    || option.solutionType
    || option.infrastructureType
    || option.alternative
    || '',
  ).trim()
}

function recordedValue(option, keys) {
  for (const key of keys) {
    if (option?.[key] !== undefined && option[key] !== null && option[key] !== '') {
      return option[key]
    }
  }
  return 'Not recorded'
}

export function getAssessmentSolutionComparisons(assessment) {
  if (!assessment) return []
  const recommendation = assessment.recommendedSolution || assessment.proposedSolution
  const recommended = optionName(recommendation)
  const recommendedRecord = recommendation && typeof recommendation === 'object' ? recommendation : {}
  const alternatives = listValues(Array.isArray(assessment.alternatives) && assessment.alternatives.length
    ? assessment.alternatives
    : assessment.technicallySuitableAlternatives
      || assessment.suitableAlternatives
      || assessment.alternativeSolutions)
  const options = alternatives.map((option) => (
    typeof option === 'string' ? { name: option } : { ...option, name: optionName(option) }
  )).filter((option) => option.name)
  const matchingRecommendation = options.findIndex((option) => (
    option.name.toLowerCase() === recommended.toLowerCase()
  ))
  if (matchingRecommendation >= 0) {
    const [recommendedOption] = options.splice(matchingRecommendation, 1)
    options.unshift(recommendedOption)
  } else if (recommended) {
    options.unshift({ ...recommendedRecord, name: recommended, recommended: true })
  }
  const seen = new Set()
  return options.filter((option) => {
    const key = option.name.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).map((name) => ({
    ...name,
    designation: name.id === assessment.recommendedAlternativeId || name.name.toLowerCase() === recommended.toLowerCase()
      ? 'Engineer-recommended'
      : name.designation === 'unsuitable'
        ? 'Recorded as not technically suitable'
        : name.designation === 'unassessed'
          ? 'Not assessed'
          : 'Recorded as a suitable alternative',
    optionSpecificVerdict: recordedValue(name, ['verdict', 'technicalVerdict']),
    technicalSpecifications: recordedValue(name, ['technicalSpecifications', 'specifications']),
    conductorOrCable: recordedValue(name, ['conductorType', 'cableType', 'conductor', 'cable']),
    voltageOrCapacity: recordedValue(name, ['voltageLevel', 'capacity', 'voltage', 'rating']),
    installationMethod: recordedValue(name, ['installationMethod', 'installationType']),
    configuration: recordedValue(name, ['configuration', 'networkConfiguration']),
    safetyConsiderations: recordedValue(name, ['safetyConsiderations', 'safety']),
    materialRequirements: recordedValue(name, ['materialRequirements', 'requiredMaterials', 'materials', 'material']),
    installationComplexity: recordedValue(name, ['installationComplexity', 'complexity']),
    maintenance: recordedValue(name, ['maintenance', 'maintenanceConsiderations']),
    advantages: recordedValue(name, ['advantages', 'technicalAdvantages']),
    limitations: recordedValue(name, ['limitations', 'technicalLimitations']),
    cost: recordedValue(name, ['cost', 'estimatedCost', 'recordedCost']),
    justification: recordedValue(name, ['justification', 'recommendationReason'])
      !== 'Not recorded'
      ? recordedValue(name, ['justification', 'recommendationReason'])
      : name.name.toLowerCase() === recommended.toLowerCase()
        ? assessment.recommendationReason || assessment.technicalJustification || 'Not recorded'
        : 'Option-specific justification not recorded',
  }))
}
