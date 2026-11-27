import { useState } from 'react'
import { Link } from 'react-router-dom'
import AuthShell from '../../components/common/AuthShell.jsx'
import { useAuth } from '../../contexts/useAuth.js'
import { getAuthErrorMessage } from '../../utils/authErrors.js'

function ForgotPassword() {
  const { sendPasswordReset, isConfigured } = useAuth()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSubmitting(true)
    try {
      await sendPasswordReset(email.trim())
      setNotice('If an account exists for that address, a password-reset email has been sent.')
    } catch (submitError) {
      setError(getAuthErrorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthShell
      eyebrow="Account recovery"
      title="Reset your password"
      description="Enter the email address associated with your INFraVolt account."
    >
      {!isConfigured && <p className="auth-alert" role="status">Firebase is not configured.</p>}
      {error && <p className="auth-alert" role="alert">{error}</p>}
      {notice && <p className="auth-alert auth-alert--success" role="status">{notice}</p>}
      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="auth-field">
          Email address
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <button className="auth-button" type="submit" disabled={!isConfigured || isSubmitting}>
          {isSubmitting ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <div className="auth-links"><Link to="/login">Back to sign in</Link></div>
    </AuthShell>
  )
}

export default ForgotPassword
