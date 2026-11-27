export function restoreStreetDetailsForm(survey, defaults) {
  return { ...defaults, ...(survey?.streetDetails || {}) }
}

export async function persistStreetDetails({ assignmentId, form, save }) {
  const cleanAssignmentId = String(assignmentId || '').trim()
  if (!cleanAssignmentId) {
    throw new Error('Select an assigned work order before saving Street Details.')
  }
  if (!form?.name?.trim() || !form?.ward?.trim()) {
    throw new Error('Street name and municipal ward are required.')
  }
  if (typeof save !== 'function') {
    throw new Error('Street Details Firebase persistence is unavailable.')
  }

  const streetDetails = { ...form, savedAt: Date.now() }
  const savedSurvey = await save({ streetDetails })
  if (savedSurvey?.assignmentId !== cleanAssignmentId || !savedSurvey?.streetDetails) {
    throw new Error(`Firebase read-back did not confirm Street Details for assignment '${cleanAssignmentId}'.`)
  }

  const matchesSubmittedValues = Object.entries(streetDetails)
    .every(([key, value]) => savedSurvey.streetDetails[key] === value)
  if (!matchesSubmittedValues) {
    throw new Error(`Firebase read-back did not confirm all Street Details for assignment '${cleanAssignmentId}'.`)
  }
  return savedSurvey
}
