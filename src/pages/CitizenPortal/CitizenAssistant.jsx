import { useEffect, useRef, useState } from 'react'
import { Bot, LoaderCircle, Send, Sparkles, X } from 'lucide-react'
import { sendPublicChatMessage } from '../../services/publicChatApi.js'
import './CitizenAssistant.css'

const SESSION_MESSAGES_KEY = 'infravolt-citizen-assistant-messages-v1'
const MAX_STORED_MESSAGES = 20

const WELCOME_MESSAGE =
  "Hi! I'm INFraVolt AI. I can explain what INFraVolt does, how to report or track an electricity infrastructure issue, how Super Admin verification works, and how approved complaints reach the Electricity Department. How can I help?"

const SUGGESTED_QUESTIONS = [
  'How do I report a damaged electric pole?',
  'How does Super Admin verification work?',
  'How can I track my complaint status?',
]

function loadSavedMessages() {
  try {
    const raw = globalThis.sessionStorage?.getItem(SESSION_MESSAGES_KEY)
    if (!raw) return [{ role: 'assistant', content: WELCOME_MESSAGE }]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [{ role: 'assistant', content: WELCOME_MESSAGE }]
    }
    const valid = parsed
      .filter((m) => (
        m
        && (m.role === 'user' || m.role === 'assistant')
        && typeof m.content === 'string'
        && m.content.trim().length > 0
      ))
      .slice(-MAX_STORED_MESSAGES)
    return valid.length > 0 ? valid : [{ role: 'assistant', content: WELCOME_MESSAGE }]
  } catch {
    return [{ role: 'assistant', content: WELCOME_MESSAGE }]
  }
}

export default function CitizenAssistant() {
  const [isOpen, setIsOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [messages, setMessages] = useState(loadSavedMessages)
  const inputRef = useRef(null)
  const messagesEndRef = useRef(null)

  useEffect(() => {
    try {
      globalThis.sessionStorage?.setItem(
        SESSION_MESSAGES_KEY,
        JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)),
      )
    } catch {
      // Ignore storage restrictions
    }
  }, [messages])

  useEffect(() => {
    if (isOpen) inputRef.current?.focus()
  }, [isOpen])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [messages, isLoading])

  useEffect(() => {
    if (!isOpen) return undefined
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [isOpen])

  const submitQuestion = async (rawQuestion) => {
    const content = String(rawQuestion || '').trim()
    if (!content || isLoading || content.length > 2000) return

    const history = messages.slice(-8).map(({ role, content: msgContent }) => ({
      role,
      content: String(msgContent).slice(-1500),
    }))

    setMessages((current) => [...current, { role: 'user', content }])
    setQuestion('')
    setError('')
    setIsLoading(true)

    try {
      const result = await sendPublicChatMessage({ question: content, history })
      setMessages((current) => [...current, { role: 'assistant', content: result.answer }])
    } catch (requestError) {
      setError(requestError?.message || 'The assistant is temporarily unavailable. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    await submitQuestion(question)
  }

  return (
    <div className="citizen-assistant">
      {isOpen && (
        <section
          className="citizen-assistant__panel"
          role="dialog"
          aria-modal="false"
          aria-labelledby="citizen-assistant-title"
        >
          <header className="citizen-assistant__header">
            <span className="citizen-assistant__brand-icon" aria-hidden="true">
              <Sparkles size={18} />
            </span>
            <div>
              <h2 id="citizen-assistant-title">INFraVolt AI</h2>
              <p>Citizen portal guidance assistant</p>
            </div>
            <button
              type="button"
              className="citizen-assistant__close"
              aria-label="Close INFraVolt AI"
              onClick={() => setIsOpen(false)}
            >
              <X size={19} />
            </button>
          </header>

          <div className="citizen-assistant__messages" aria-live="polite">
            {messages.map((message, index) => (
              <div
                className={`citizen-assistant__message citizen-assistant__message--${message.role}`}
                key={`${message.role}-${index}`}
              >
                {message.role === 'assistant' && <Bot size={15} aria-hidden="true" />}
                <p>{message.content}</p>
              </div>
            ))}

            {messages.length === 1 && !isLoading && (
              <div className="citizen-assistant__suggestions" aria-label="Suggested questions">
                {SUGGESTED_QUESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="citizen-assistant__chip"
                    onClick={() => submitQuestion(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}

            {isLoading && (
              <div className="citizen-assistant__loading" role="status">
                <LoaderCircle size={16} aria-hidden="true" />
                <span>INFraVolt AI is thinking…</span>
              </div>
            )}

            {error && (
              <p className="citizen-assistant__error" role="alert">
                {error}
              </p>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form className="citizen-assistant__composer" onSubmit={handleSubmit}>
            <label className="citizen-assistant__input-label" htmlFor="citizen-assistant-question">
              Ask INFraVolt AI
            </label>
            <input
              id="citizen-assistant-question"
              ref={inputRef}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about reporting, tracking, or INFraVolt…"
              maxLength={2000}
              disabled={isLoading}
              autoComplete="off"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={isLoading || !question.trim()}
            >
              <Send size={17} />
            </button>
          </form>

          <p className="citizen-assistant__disclaimer">
            General guidance only. Do not share private personal details. Use the Track Complaint page with your reference number and contact verification to check official complaint status.
          </p>
        </section>
      )}

      <button
        type="button"
        className={`citizen-assistant__launcher${isOpen ? ' citizen-assistant__launcher--open' : ''}`}
        aria-label={isOpen ? 'Close INFraVolt AI' : 'Ask INFraVolt AI'}
        aria-expanded={isOpen}
        title={isOpen ? 'Close INFraVolt AI' : 'Ask INFraVolt AI'}
        onClick={() => setIsOpen((open) => !open)}
      >
        {isOpen ? <X size={22} /> : <Sparkles size={22} aria-hidden="true" />}
        <span className="citizen-assistant__tooltip" role="tooltip">
          Ask INFraVolt AI
        </span>
      </button>
    </div>
  )
}
