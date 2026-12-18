import { ROLES } from './constants.js'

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

export function shouldSynchronizeUserClaims(profile) {
  return profile?.accountStatus === 'active'
    && profile?.role !== ROLES.APPLICANT
}

const profileAuthorizedRoles = new Set([
  ROLES.DEPARTMENT,
  ROLES.ENGINEER,
  ROLES.FIELD_SURVEYOR,
])

const claimsServiceUnavailableCodes = new Set([
  'functions/internal',
  'functions/not-found',
  'functions/unavailable',
  'functions/deadline-exceeded',
  'functions/unknown',
  'network-request-failed',
  'unavailable',
])

export function canUseProfileAccessWhenClaimsServiceFails(profile) {
  return profileAuthorizedRoles.has(profile?.role)
    && profile?.accountStatus === 'active'
}

export function isClaimsServiceUnavailableError(error) {
  return claimsServiceUnavailableCodes.has(String(error?.code || ''))
}
