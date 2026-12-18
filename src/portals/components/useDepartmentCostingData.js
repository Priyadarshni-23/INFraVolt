import { useEffect, useMemo, useState } from 'react'
import {
  subscribeCostConfiguration,
  subscribeDepartmentCostEstimates,
  subscribeRateCatalogue,
} from '../../services/firebase/rateCatalogueService.js'
import { getEffectiveApprovedRates } from '../../utils/rateCatalogueUtils.js'

function currentTaxConfiguration(versions = [], now = new Date()) {
  const today = now.toISOString().slice(0, 10)
  return [...versions]
    .filter((version) => (
      Number.isInteger(Number(version.taxRateBps))
      && version.effectiveFrom <= today
    ))
    .sort((left, right) => (
      String(right.effectiveFrom).localeCompare(String(left.effectiveFrom))
      || Number(right.createdAt || 0) - Number(left.createdAt || 0)
    ))[0] || null
}

export default function useDepartmentCostingData({ departmentId = '', organizationId = '', includeEstimates = false } = {}) {
  const scope = `${organizationId}:${departmentId}`
  const [ratesState, setRatesState] = useState({ scope: '', rows: [], loading: true, error: '' })
  const [taxState, setTaxState] = useState({ scope: '', versions: [], loading: true, error: '' })
  const [estimatesState, setEstimatesState] = useState({ scope: '', rows: [], loading: true, error: '' })
  const rates = useMemo(
    () => ratesState.scope === scope ? ratesState.rows : [],
    [ratesState.rows, ratesState.scope, scope],
  )
  const taxVersions = useMemo(
    () => taxState.scope === scope ? taxState.versions : [],
    [scope, taxState.scope, taxState.versions],
  )
  const estimates = useMemo(
    () => estimatesState.scope === scope ? estimatesState.rows : [],
    [estimatesState.rows, estimatesState.scope, scope],
  )
  const loading = !departmentId || !organizationId
    ? false
    : ratesState.scope !== scope || ratesState.loading || taxState.scope !== scope || taxState.loading
      || (includeEstimates && (estimatesState.scope !== scope || estimatesState.loading))
  const error = ratesState.scope === scope && ratesState.error
    ? ratesState.error
    : taxState.scope === scope && taxState.error
      ? taxState.error
      : includeEstimates && estimatesState.scope === scope
        ? estimatesState.error
        : ''

  useEffect(() => {
    if (!departmentId || !organizationId) return undefined
    const activeScope = scope
    return subscribeRateCatalogue({
      departmentId,
      onData: (rows) => setRatesState({ scope: activeScope, rows, loading: false, error: '' }),
      onError: (loadError) => setRatesState({
        scope: activeScope,
        rows: [],
        loading: false,
        error: loadError?.message || 'Unable to load approved rates.',
      }),
    })
  }, [departmentId, organizationId, scope])

  useEffect(() => {
    if (!departmentId || !organizationId) return undefined
    const activeScope = scope
    return subscribeCostConfiguration({
      departmentId,
      onData: (versions) => setTaxState({ scope: activeScope, versions, loading: false, error: '' }),
      onError: (loadError) => setTaxState({
        scope: activeScope,
        versions: [],
        loading: false,
        error: loadError?.message || 'Unable to load tax configuration.',
      }),
    })
  }, [departmentId, organizationId, scope])

  useEffect(() => {
    if (!includeEstimates || !departmentId || !organizationId) return undefined
    const activeScope = scope
    return subscribeDepartmentCostEstimates({
      departmentId,
      onData: (rows) => setEstimatesState({ scope: activeScope, rows, loading: false, error: '' }),
      onError: (loadError) => setEstimatesState({
        scope: activeScope,
        rows: [],
        loading: false,
        error: loadError?.message || 'Unable to load saved cost estimates.',
      }),
    })
  }, [departmentId, includeEstimates, organizationId, scope])

  const approvedRates = useMemo(
    () => getEffectiveApprovedRates(rates).filter((rate) => (
      rate.departmentId === departmentId
      && (!rate.organizationId || rate.organizationId === organizationId)
    )),
    [departmentId, organizationId, rates],
  )

  return {
    approvedRates,
    taxConfig: currentTaxConfiguration(taxVersions),
    estimates,
    loading,
    error,
  }
}
