// Development-only runtime diagnostic logger
// Explicitly sanitized: NO personal data (UID, email, phone, personal name) is logged.

const DISALLOWED_KEYS = new Set(['uid', 'email', 'phone', 'phoneNumber', 'name', 'displayName', 'password'])

function sanitizeData(obj, depth = 0) {
  if (depth > 4 || obj === null || obj === undefined) return obj
  if (typeof obj !== 'object') return obj
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeData(item, depth + 1))
  }
  const clean = {}
  for (const [key, value] of Object.entries(obj)) {
    if (DISALLOWED_KEYS.has(key)) {
      clean[`has_${key}`] = Boolean(value)
    } else if (typeof value === 'object' && value !== null) {
      clean[key] = sanitizeData(value, depth + 1)
    } else {
      clean[key] = value
    }
  }
  return clean
}

export function logDiagnostic(tag, data = {}) {
  const timestamp = new Date().toISOString()
  const sanitized = sanitizeData(data)
  const payload = {
    tag,
    timestamp,
    ...sanitized,
  }

  // 1. Browser console
  try {
    console.log(`[INFRAVOLT-DIAGNOSTIC] [${tag}]`, payload)
  } catch {}

  // 2. Server collector endpoint for headless/automated tracking
  try {
    if (typeof fetch !== 'undefined') {
      fetch('/__diagnostic_log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {})
    }
  } catch {}
}
