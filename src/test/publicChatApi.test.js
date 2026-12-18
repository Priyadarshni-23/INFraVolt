import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicChatClient, PublicChatApiError } from '../services/publicChatApi.js'

test('public chat client calls the separate endpoint without Firebase credentials', async () => {
  let request
  const send = createPublicChatClient({
    url: 'https://assistant.example/api/chat',
    fetchImpl: async (url, options) => {
      request = { url, options }
      return Response.json({ answer: 'Public information only.' })
    },
  })

  const result = await send({ question: 'What does INFraVolt do?', history: [] })

  assert.deepEqual(result, { answer: 'Public information only.' })
  assert.equal(request.url, 'https://assistant.example/api/public-chat')
  assert.equal(request.options.method, 'POST')
  assert.equal(request.options.headers.Authorization, undefined)
  assert.deepEqual(JSON.parse(request.options.body), { question: 'What does INFraVolt do?', history: [] })
})

test('public chat client rejects non-HTTPS remote endpoints and surfaces service errors', async () => {
  const insecure = createPublicChatClient({
    url: 'http://assistant.example/api/public-chat',
    fetchImpl: async () => Response.json({ answer: 'No' }),
  })
  await assert.rejects(insecure({ question: 'Hello' }), (error) => (
    error instanceof PublicChatApiError && error.code === 'failed-precondition'
  ))

  const unavailable = createPublicChatClient({
    url: 'https://assistant.example/api/public-chat',
    fetchImpl: async () => Response.json(
      { error: { code: 'unavailable', message: 'Assistant temporarily unavailable.' } },
      { status: 503 },
    ),
  })
  await assert.rejects(unavailable({ question: 'Hello' }), (error) => (
    error instanceof PublicChatApiError
    && error.code === 'unavailable'
    && error.message === 'Assistant temporarily unavailable.'
  ))
})
