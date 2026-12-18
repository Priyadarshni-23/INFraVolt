import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/useAuth.js'
import { subscribeSoilFloodAssessments } from '../../services/firebase/soilFloodAssessmentService.js'
import { subscribeUndergroundUtilities } from '../../services/firebase/undergroundUtilitiesService.js'

function filterToScope(records, departmentId, organizationId, isSuperAdmin) {
  if (isSuperAdmin) return records
  return records.filter((record) => (
    String(record.departmentId || '').trim() === String(departmentId).trim()
    && (!record.organizationId || String(record.organizationId).trim() === String(organizationId).trim())
  ))
}

export default function useDepartmentFieldAssessments({
  departmentId = '',
  organizationId = '',
  isSuperAdmin = false,
} = {}) {
  const { user } = useAuth()
  const scope = `${user?.uid || 'unauthenticated'}:${isSuperAdmin ? 'super-admin' : `${departmentId}:${organizationId}`}`
  const [state, setState] = useState({
    scope: '',
    soilFloodAssessments: [],
    utilityAssessments: [],
    loading: true,
    error: '',
  })

  useEffect(() => {
    if (!user?.uid) return undefined
    if (!isSuperAdmin && (!departmentId || !organizationId)) {
      return undefined
    }

    let soilFloodLoaded = false
    let utilitiesLoaded = false
    const subscriptionOptions = isSuperAdmin ? { isSuperAdmin: true } : { departmentId }
    const handleData = (key, records) => {
      if (key === 'soilFloodAssessments') soilFloodLoaded = true
      if (key === 'utilityAssessments') utilitiesLoaded = true
      setState((current) => ({
        ...(current.scope === scope ? current : {
          soilFloodAssessments: [],
          utilityAssessments: [],
          error: '',
        }),
        scope,
        [key]: filterToScope(records, departmentId, organizationId, isSuperAdmin),
        loading: !soilFloodLoaded || !utilitiesLoaded,
      }))
    }
    const handleError = (key, error) => {
      if (key === 'soilFloodAssessments') soilFloodLoaded = true
      if (key === 'utilityAssessments') utilitiesLoaded = true
      setState((current) => ({
        ...(current.scope === scope ? current : {
          soilFloodAssessments: [],
          utilityAssessments: [],
          error: '',
        }),
        scope,
        loading: !soilFloodLoaded || !utilitiesLoaded,
        error: [current.error, error.message || 'Unable to load saved field assessments.']
          .filter(Boolean)
          .join(' '),
      }))
    }
    const unsubscribeSoilFlood = subscribeSoilFloodAssessments(
      (records) => handleData('soilFloodAssessments', records),
      (error) => handleError('soilFloodAssessments', error),
      subscriptionOptions,
    )
    const unsubscribeUtilities = subscribeUndergroundUtilities(
      (records) => handleData('utilityAssessments', records),
      (error) => handleError('utilityAssessments', error),
      subscriptionOptions,
    )

    return () => {
      if (typeof unsubscribeSoilFlood === 'function') unsubscribeSoilFlood()
      if (typeof unsubscribeUtilities === 'function') unsubscribeUtilities()
    }
  }, [departmentId, isSuperAdmin, organizationId, scope, user?.uid])

  if (state.scope !== scope) {
    return {
      soilFloodAssessments: [],
      utilityAssessments: [],
      loading: Boolean(user?.uid && (isSuperAdmin || (departmentId && organizationId))),
      error: !user?.uid
        ? 'Sign in with an authorized account to load field assessments.'
        : !isSuperAdmin && (!departmentId || !organizationId)
          ? 'A verified department and organization are required to load field assessments.'
          : '',
    }
  }
  return state
}
