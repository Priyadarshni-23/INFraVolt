export class PublicChatApiError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PublicChatApiError'
    this.code = code
  }
}

function getPublicEndpoint(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new PublicChatApiError('failed-precondition', 'The public assistant service URL is not configured.')
  }

  let endpoint
  try {
    endpoint = new URL(value)
  } catch {
    throw new PublicChatApiError('failed-precondition', 'The public assistant service URL is invalid.')
  }
  const isLocalHttp = endpoint.protocol === 'http:'
    && ['localhost', '127.0.0.1'].includes(endpoint.hostname)
  if (
    (endpoint.protocol !== 'https:' && !isLocalHttp)
    || endpoint.username
    || endpoint.password
    || endpoint.hash
  ) {
    throw new PublicChatApiError('failed-precondition', 'The public assistant service must use a secure HTTPS endpoint.')
  }

  if (endpoint.pathname === '/api/chat') endpoint.pathname = '/api/public-chat'
  if (endpoint.pathname !== '/api/public-chat') {
    throw new PublicChatApiError('failed-precondition', 'The public assistant service URL is invalid.')
  }
  return endpoint.toString()
}

export function createPublicChatClient({
  fetchImpl = globalThis.fetch,
  url,
  timeoutMs = 35_000,
} = {}) {
  return async function sendPublicChatMessage({ question, history = [] }) {
    const endpoint = getPublicEndpoint(url)
    if (typeof fetchImpl !== 'function') {
      throw new PublicChatApiError('unavailable', 'The public assistant service is unavailable. Please try again.')
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    let response
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, history }),
        signal: controller.signal,
      })
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new PublicChatApiError('deadline-exceeded', 'The assistant took too long to respond. Please try again.')
      }
      throw new PublicChatApiError('unavailable', 'The assistant service could not be reached. Please try again.')
    } finally {
      clearTimeout(timeout)
    }

    let result
    try {
      result = await response.json()
    } catch {
      throw new PublicChatApiError('unavailable', 'The assistant service returned an invalid response.')
    }
    if (!response.ok) {
      const code = typeof result?.error?.code === 'string' ? result.error.code : 'unavailable'
      const message = typeof result?.error?.message === 'string'
        ? result.error.message.slice(0, 500)
        : 'The assistant is temporarily unavailable. Please try again.'
      throw new PublicChatApiError(code, message)
    }
    if (typeof result?.answer !== 'string' || !result.answer.trim()) {
      throw new PublicChatApiError('unavailable', 'The assistant service returned an invalid response.')
    }
    return { answer: result.answer.trim() }
  }
}

const sendConfiguredPublicChatMessage = createPublicChatClient({
  url: import.meta.env?.VITE_PUBLIC_CHAT_API_URL || import.meta.env?.VITE_CHAT_API_URL,
})

export function sendPublicChatMessage(message) {
  return sendConfiguredPublicChatMessage(message)
}
