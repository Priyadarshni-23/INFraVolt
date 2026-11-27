import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, Phone, ShieldCheck, UserRound } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import ThemeToggle from '../../components/common/ThemeToggle.jsx'
import { useAuth } from '../../contexts/useAuth.js'
import { ensureUserProfile } from '../../services/firebase/profileService.js'
import { getAuthErrorMessage } from '../../utils/authErrors.js'
import './CreateAccount.css'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phonePattern = /^\+?[\d\s().-]{7,25}$/

function CreateAccount() {
  const { createAccount, sendVerification, refreshSession, isConfigured } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({
    fullName: sessionStorage.getItem('infravolt-full-name') || '',
    email: '',
    password: '',
    confirmPassword: '',
    phoneNumber: sessionStorage.getItem('infravolt-phone-number') || '',
    termsAccepted: false,
  })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const updateFormField = (name, value) => {
    setForm((current) => ({ ...current, [name]: value }))
    setErrors((current) => ({ ...current, [name]: '' }))
    setFormError('')
  }

  const validate = () => {
    const nextErrors = {}
    if (!form.fullName.trim()) nextErrors.fullName = 'Enter your full name.'
    else if (form.fullName.trim().length > 120) nextErrors.fullName = 'Name must be 120 characters or fewer.'
    if (!form.email.trim()) nextErrors.email = 'Enter your email address.'
    else if (!emailPattern.test(form.email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!form.password) nextErrors.password = 'Create a password.'
    else if (form.password.length < 8) nextErrors.password = 'Use at least 8 characters.'
    if (!form.confirmPassword) nextErrors.confirmPassword = 'Confirm your password.'
    else if (form.password !== form.confirmPassword) nextErrors.confirmPassword = 'Passwords do not match.'
    if (form.phoneNumber.trim() && !phonePattern.test(form.phoneNumber.trim())) {
      nextErrors.phoneNumber = 'Enter a valid phone number or leave this optional field blank.'
    }
    if (!form.termsAccepted) nextErrors.termsAccepted = 'Accept the Terms & Conditions and Privacy Policy to continue.'
    return nextErrors
  }

  const finishRegistration = async (accountUser) => {
    let verificationError
    try {
      await sendVerification(accountUser)
    } catch (error) {
      verificationError = getAuthErrorMessage(error)
    }
    navigate('/verify-email', {
      replace: true,
      state: { signupSuccess: true, verificationError },
    })
  }

  const provisionProfile = async (accountUser) => {
    await ensureUserProfile(accountUser, {
      fullName: form.fullName.trim(),
      phoneNumber: form.phoneNumber.trim(),
    })

    const session = await refreshSession({ allowMissingProfile: true })
    if (
      !session
      || session.profileMissing
      || session.claims?.role !== 'applicant'
      || session.claims?.accountStatus !== 'pending'
    ) {
      throw new Error('Your account exists, but its INFraVolt profile is not available yet. Retry profile creation safely.')
    }
    return session
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setFormError('')

    const validationErrors = validate()
    setErrors(validationErrors)
    if (Object.values(validationErrors).some(Boolean)) return
    if (!isConfigured) {
      setFormError('Firebase is not configured. Contact your platform administrator before creating an account.')
      return
    }

    setIsSubmitting(true)
    sessionStorage.setItem('infravolt-registration-type', 'account')
    sessionStorage.setItem('infravolt-full-name', form.fullName.trim())
    sessionStorage.setItem('infravolt-phone-number', form.phoneNumber.trim())
    let accountUser
    try {
      const credential = await createAccount(form.email.trim(), form.password)
      accountUser = credential.user
    } catch (error) {
      sessionStorage.removeItem('infravolt-registration-type')
      sessionStorage.removeItem('infravolt-full-name')
      sessionStorage.removeItem('infravolt-phone-number')
      setFormError(getAuthErrorMessage(error))
      setIsSubmitting(false)
      return
    }

    setForm((current) => ({ ...current, password: '', confirmPassword: '' }))
    try {
      const session = await provisionProfile(accountUser)
      await finishRegistration(session.user)
    } catch (error) {
      navigate('/login', {
        replace: true,
        state: {
          profileRecoveryRequired: true,
          profileRecoveryError: `Your Firebase account was created, but its INFraVolt profile could not be saved. Retry safely without creating another account. ${getAuthErrorMessage(error)}`,
        },
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const requirements = [
    ['At least 8 characters', form.password.length >= 8],
    ['Passwords match', form.confirmPassword.length > 0 && form.password === form.confirmPassword],
  ]

  return (
    <main className="login-page">
      <div className="login-shell login-shell--signup">
        <aside className="login-visual" aria-label="INFraVolt infrastructure branding panel">
          <div className="login-visual__overlay" />
          <div className="login-visual__content">
            <div className="login-brand" aria-label="INFraVolt brand">
              <img
                src="/infravolt-logo.png"
                alt="INFraVolt — Intelligent Infrastructure"
                className="login-brand-logo"
              />
            </div>

            <div className="login-visual__body">
              <p className="login-visual__eyebrow">INTELLIGENT POWER INFRASTRUCTURE</p>
              <h1>Building Reliable Power Infrastructure With Intelligence.</h1>
              <p>
                Analyse infrastructure risks, evaluate practical solutions and make informed
                electricity planning decisions with INFraVolt.
              </p>
            </div>

            <div className="login-visual__features" aria-label="INFraVolt product highlights">
              <span>Intelligent Planning.</span>
              <span>Risk Assessment.</span>
              <span>Reliable Infrastructure.</span>
            </div>
          </div>
        </aside>

        <section className="login-panel login-panel--signup" aria-label="Create account panel">
          <div className="login-panel__header">
            <span className="login-panel__badge">
              <ShieldCheck size={14} />
              Secure registration
            </span>
            <ThemeToggle />
          </div>

          <div className="login-panel__content">
            <div className="login-panel__intro">
              <h2>Create your account</h2>
              <p>Create a personal INFraVolt account. Access remains pending until it is reviewed.</p>
            </div>

            {!isConfigured && <p className="auth-alert" role="status">Firebase is not configured. Account registration is unavailable.</p>}
            {formError && <p className="auth-alert" role="alert">{formError}</p>}

            <form className="login-form signup-form" onSubmit={handleSubmit} noValidate>
              <label className="login-field" htmlFor="signup-full-name">
                <span>Full Name</span>
                <div className="login-field__wrap">
                  <UserRound className="login-field__icon" size={16} />
                  <input
                    id="signup-full-name"
                    type="text"
                    autoComplete="name"
                    maxLength={120}
                    value={form.fullName}
                    onChange={(event) => updateFormField('fullName', event.target.value)}
                    aria-invalid={Boolean(errors.fullName)}
                    required
                  />
                </div>
                {errors.fullName && <small className="signup-field-error">{errors.fullName}</small>}
              </label>

              <label className="login-field" htmlFor="signup-email">
                <span>Email Address</span>
                <div className="login-field__wrap">
                  <Mail className="login-field__icon" size={16} />
                  <input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    placeholder="name@example.com"
                    value={form.email}
                    onChange={(event) => updateFormField('email', event.target.value)}
                    aria-invalid={Boolean(errors.email)}
                    required
                  />
                </div>
                {errors.email && <small className="signup-field-error">{errors.email}</small>}
              </label>

              <label className="login-field" htmlFor="signup-phone">
                <span>Mobile Number <small>(Optional)</small></span>
                <div className="login-field__wrap">
                  <Phone className="login-field__icon" size={16} />
                  <input
                    id="signup-phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={25}
                    placeholder="+91 98765 43210"
                    value={form.phoneNumber}
                    onChange={(event) => updateFormField('phoneNumber', event.target.value)}
                    aria-invalid={Boolean(errors.phoneNumber)}
                  />
                </div>
                {errors.phoneNumber && <small className="signup-field-error">{errors.phoneNumber}</small>}
              </label>

              <label className="login-field" htmlFor="signup-password">
                <span>Password</span>
                <div className="login-field__wrap">
                  <LockKeyhole className="login-field__icon" size={16} />
                  <input
                    id="signup-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={(event) => updateFormField('password', event.target.value)}
                    aria-invalid={Boolean(errors.password)}
                    required
                  />
                  <button className="login-password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((visible) => !visible)}>
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {errors.password && <small className="signup-field-error">{errors.password}</small>}
                <span className="signup-password-rules">{requirements.map(([text, passed]) => <small className={passed ? 'passed' : ''} key={text}><i />{text}</small>)}</span>
              </label>

              <label className="login-field" htmlFor="signup-confirm-password">
                <span>Confirm Password</span>
                <div className="login-field__wrap">
                  <LockKeyhole className="login-field__icon" size={16} />
                  <input
                    id="signup-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={form.confirmPassword}
                    onChange={(event) => updateFormField('confirmPassword', event.target.value)}
                    aria-invalid={Boolean(errors.confirmPassword)}
                    required
                  />
                  <button className="login-password-toggle" type="button" aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'} onClick={() => setShowConfirmPassword((visible) => !visible)}>
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {errors.confirmPassword && <small className="signup-field-error">{errors.confirmPassword}</small>}
              </label>

              <label className="signup-terms" htmlFor="signup-terms">
                <input
                  id="signup-terms"
                  type="checkbox"
                  checked={form.termsAccepted}
                  onChange={(event) => updateFormField('termsAccepted', event.target.checked)}
                  aria-invalid={Boolean(errors.termsAccepted)}
                  required
                />
                <span>
                  I agree to the <a href="/#site-footer" target="_blank" rel="noreferrer">Terms &amp; Conditions</a> and <a href="/#site-footer" target="_blank" rel="noreferrer">Privacy Policy</a>.
                  {errors.termsAccepted && <small className="signup-field-error">{errors.termsAccepted}</small>}
                </span>
              </label>

              <button className="login-submit signup-submit" type="submit" disabled={!isConfigured || isSubmitting}>
                {isSubmitting ? 'Creating account…' : 'Create Account'}
                {!isSubmitting && <ArrowRight size={18} />}
              </button>
            </form>

            <div className="signup-signin">
              Already have an account? <Link to="/login">Sign In</Link>
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}

export default CreateAccount
