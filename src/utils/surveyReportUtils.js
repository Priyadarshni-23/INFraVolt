import { getVerifiedField } from './departmentFieldAssessmentUtils.js'

function displayValue(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join(', ')
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => {
        const displayed = displayValue(item)
        return displayed ? `${key}: ${displayed}` : ''
      })
      .filter(Boolean)
      .join(', ')
  }
  return String(value)
}

function summarizeFields(fields) {
  const summary = fields
    .map(([label, value]) => {
      const displayed = displayValue(value)
      return displayed ? `${label}: ${displayed}` : ''
    })
    .filter(Boolean)
    .join('; ')
  return summary || 'Not recorded'
}

export function summarizeSurveyReport(survey = {}) {
  const road = { ...(survey.roadDetails || {}), ...(survey.streetDetails || {}) }
  const utilities = survey.undergroundUtilities || {}
  const ground = survey.soilFloodAssessment || {}

  return {
    roadDetails: summarizeFields([
      ['Street', road.name],
      ['Classification', getVerifiedField(road, 'roadType') || road.roadClassification],
      ['Condition', getVerifiedField(road, 'roadCondition') || getVerifiedField(survey, 'roadCondition') || road.surfaceCondition],
      ['Width', road.width || road.roadWidth],
      ['Length', road.length || road.lengthKm || road.routeLengthKm],
      ['Surface', road.surfaceType || road.surfaceMaterial],
      ['Traffic', getVerifiedField(road, 'traffic')],
      ['Overhead congestion', getVerifiedField(road, 'overheadCongestion')],
    ]),
    undergroundUtilities: summarizeFields([
      ['Identified utilities', utilities.utilitiesIdentified],
      ['Conflict risk', getVerifiedField(utilities, 'overallConflictRisk')],
      ['Trial pit inspection', getVerifiedField(utilities, 'trialPitSurveyDone')],
      ['GPR inspection', getVerifiedField(utilities, 'gprRadarCompleted')],
      ['Recommendation', getVerifiedField(utilities, 'recommendation')],
    ]),
    groundFloodTree: summarizeFields([
      ['Soil', ground.soilType],
      ['Bearing capacity', ground.bearingCapacity],
      ['Soil resistivity', getVerifiedField(ground, 'soilResistivity')],
      ['Flood risk', getVerifiedField(ground, 'floodRiskLevel') || getVerifiedField(ground, 'seasonalFloodRisk')],
      ['Drainage', getVerifiedField(ground, 'drainageAdequacy') || ground.drainageObservations],
      ['Flood level', getVerifiedField(ground, 'highFloodLevel') || ground.floodLevel],
      ['Tree details', ground.treeDetails],
      ['Tree conflict', ground.treePotentialConflict],
      ['Tree observations', ground.treeObservations],
    ]),
    surveyorRemarks: displayValue(survey.observations || survey.remarks || survey.fieldRemarks) || 'Not recorded',
  }
}
