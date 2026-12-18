import { COMPLAINT_STATUSES } from '../services/firebase/citizenComplaintService.js'

export function formatComplaintTimestamp(ts) {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return '—'
  }
}

export function formatComplaintAddress(address = {}) {
  return [
    address.houseNumber,
    address.street,
    address.area,
    address.city,
    address.district,
    address.state,
    address.postalCode,
  ]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(', ')
}

export function getComplaintStatusTone(status) {
  switch (status) {
    case COMPLAINT_STATUSES.RESOLVED:
      return 'green'
    case COMPLAINT_STATUSES.REJECTED:
      return 'red'
    case COMPLAINT_STATUSES.IN_PROGRESS:
    case COMPLAINT_STATUSES.FORWARDED_TO_DEPARTMENT:
    case COMPLAINT_STATUSES.APPROVED:
      return 'blue'
    default:
      return 'amber'
  }
}
