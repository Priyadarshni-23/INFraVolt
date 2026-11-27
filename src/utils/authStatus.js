export function normalizeAccountStatus(status) {
  const normalized = String(status || '').trim().toLowerCase()
  return normalized === 'approved' ? 'active' : normalized
}

export function getPostLoginPath(accountStatus) {
  const status = normalizeAccountStatus(accountStatus)
  if (status === 'pending') return '/pending-approval'
  if (status === 'active') return '/app'
  return '/access-denied'
}

export function mergeProfileWithTokenClaims(tokenClaims, profile) {
  return { ...tokenClaims, ...profile }
}
