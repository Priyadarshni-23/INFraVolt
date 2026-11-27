import { useRef, useState } from 'react'
import { ArrowRight, Eye, EyeOff, Lock, LogOut, Mail, Phone, ShieldCheck, UserRound } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import ThemeToggle from '../../components/common/ThemeToggle.jsx'
import { useAuth } from '../../contexts/useAuth.js'
import { ensureUserProfile, mapRoleToDisplay } from '../../services/firebase/profileService.js'
import { getAuthErrorMessage } from '../../utils/authErrors.js'
import { getPostLoginPath } from '../../utils/authStatus.js'
import { ROLE_WORKSPACE_PATHS } from '../../utils/constants.js'

function Login() {
  const { user, claims, profileErrorCode, isLoading, login, loginWithGoogle, logout, refreshSession, sendVerification, isConfigured } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [recoveryName, setRecoveryName] = useState(
    () => sessionStorage.getItem('infravolt-full-name') || user?.displayName || '',
  )
  const [recoveryPhone, setRecoveryPhone] = useState(() => sessionStorage.getItem('infravolt-phone-number') || '')
  const [rememberDevice, setRememberDevice] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState(location.state?.profileRecoveryError || '')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submissionInProgress = useRef(false)
  const needsProfileRecovery = Boolean(user && profileErrorCode === 'profile/not-found')
  const currentError = error || location.state?.profileRecoveryError || ''

  if (isLoading) {
    return <main className="route-loading" role="status">Loading your secure session…</main>
  }

  const handleProfileRecovery = async (event) => {
    event.preventDefault()
    setError('')
    const fullName = recoveryName.trim()
    if (fullName.length < 2) {
      setError('Enter your full name so we can restore the profile for this existing account.')
      return
    }

    setIsSubmitting(true)
    try {
      sessionStorage.setItem('infravolt-registration-type', 'account')
      sessionStorage.setItem('infravolt-full-name', fullName)
      sessionStorage.setItem('infravolt-phone-number', recoveryPhone.trim())

      await ensureUserProfile(user, {
        fullName,
        phoneNumber: recoveryPhone.trim(),
      })

      const session = await refreshSession({ allowMissingProfile: true })
      if (!session || session.profileMissing) {
        throw new Error('The INFraVolt profile is still unavailable. Retry in a moment.')
      }

      if (!session.user.emailVerified) {
        let verificationError
        try {
          await sendVerification(session.user)
        } catch (sendError) {
          verificationError = getAuthErrorMessage(sendError)
        }
        navigate('/verify-email', {
          replace: true,
          state: { profileRecovered: true, verificationError },
        })
        return
      }

      navigate(getPostLoginPath(session.claims.accountStatus), { replace: true })
    } catch (recoveryError) {
      setError(getAuthErrorMessage(recoveryError))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (submissionInProgress.current) return
    setError('')

    const trimmedEmail = email.trim()
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

    if (!emailPattern.test(trimmedEmail)) {
      setError('Enter a valid email address to continue.')
      return
    }

    if (!password || password.length < 6) {
      setError('Enter your password to continue.')
      return
    }

    submissionInProgress.current = true
    setIsSubmitting(true)
    try {
      await login(trimmedEmail, password, rememberDevice)
      const session = await refreshSession({ allowMissingProfile: true })
      if (session?.profileMissing) {
        setRecoveryName((current) => current || session.user.displayName || '')
        setError('This Firebase account exists, but its INFraVolt profile is missing. Restore the profile below; no new login account will be created.')
        return
      }

      if (!session?.user?.emailVerified) {
        navigate('/verify-email')
        return
      }

      const rolePath = session?.claims?.role && ROLE_WORKSPACE_PATHS[session.claims.role]
      const target = session?.claims?.accountStatus === 'active' && rolePath
        ? rolePath
        : getPostLoginPath(session?.claims?.accountStatus)
      navigate(target)
    } catch (submitError) {
      if (submitError?.code === 'profile/not-found') {
        setError('This Firebase account exists, but its INFraVolt profile is missing. Restore the profile below; no new login account will be created.')
        return
      }
      setError(getAuthErrorMessage(submitError))
    } finally {
      submissionInProgress.current = false
      setIsSubmitting(false)
    }
  }

  const handleGoogleLogin = async () => {
    if (submissionInProgress.current) return
    submissionInProgress.current = true
    setError('')
    setIsSubmitting(true)
    try {
      const googleUser = await loginWithGoogle(rememberDevice)
      if (!googleUser) return

      await ensureUserProfile(googleUser)

      const session = await refreshSession({ allowMissingProfile: true })
      if (session?.profileMissing) {
        setRecoveryName((current) => current || googleUser.displayName || '')
        setError('This Firebase account exists, but its INFraVolt profile is missing. Restore the profile below; no new login account will be created.')
        return
      }

      const isEmailVerified = Boolean(session?.user?.emailVerified || googleUser.emailVerified)
      if (!isEmailVerified) {
        navigate('/verify-email')
        return
      }

      const rolePath = session?.claims?.role && ROLE_WORKSPACE_PATHS[session.claims.role]
      const target = session?.claims?.accountStatus === 'active' && rolePath
        ? rolePath
        : getPostLoginPath(session?.claims?.accountStatus)
      navigate(target)
    } catch (googleError) {
      if (googleError?.code === 'profile/not-found') {
        setError('This Firebase account exists, but its INFraVolt profile is missing. Restore the profile below; no new login account will be created.')
        return
      }
      setError(getAuthErrorMessage(googleError))
    } finally {
      submissionInProgress.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <main className="login-page">
      <div className="login-shell">
        <aside className="login-visual" aria-label="INFraVolt infrastructure branding panel">
          <div className="login-visual__overlay" />
          <div className="login-visual__content">
            <div className="login-brand" aria-label="INFraVolt brand">
              <Link to="/" aria-label="INFraVolt Home">
                <img
                  src="/infravolt-logo.png"
                  alt="INFraVolt — Intelligent Infrastructure"
                  className="login-brand-logo"
                />
              </Link>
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

        <section className="login-panel" aria-label="Sign in panel">
          <div className="login-panel__header">
            <div className="login-panel__title-block">
              <span className="login-panel__badge">
                <ShieldCheck size={14} />
                Secure Access
              </span>
            </div>
            <ThemeToggle />
          </div>

          <div className="login-panel__content">
            {needsProfileRecovery ? (
              <>
                <div className="login-panel__intro">
                  <h2>Restore your profile</h2>
                  <p>Your sign-in account is safe. Retry provisioning its missing INFraVolt profile without creating another account.</p>
                </div>
                {!isConfigured && <p className="auth-alert" role="status">Firebase is not configured. Profile recovery is unavailable.</p>}
                {currentError && <p className="auth-alert" role="alert">{currentError}</p>}
                <form className="login-form" onSubmit={handleProfileRecovery}>
                  <label className="login-field" htmlFor="recovery-full-name">
                    <span>Full Name</span>
                    <div className="login-field__wrap">
                      <UserRound className="login-field__icon" size={16} />
                      <input
                        id="recovery-full-name"
                        type="text"
                        autoComplete="name"
                        value={recoveryName}
                        onChange={(event) => setRecoveryName(event.target.value)}
                        maxLength={120}
                        required
                      />
                    </div>
                  </label>
                  <label className="login-field" htmlFor="recovery-phone">
                    <span>Mobile Number <small>(Optional)</small></span>
                    <div className="login-field__wrap">
                      <Phone className="login-field__icon" size={16} />
                      <input
                        id="recovery-phone"
                        type="tel"
                        autoComplete="tel"
                        value={recoveryPhone}
                        onChange={(event) => setRecoveryPhone(event.target.value)}
                        maxLength={25}
                      />
                    </div>
                  </label>
                  <button className="login-submit" type="submit" disabled={!isConfigured || isSubmitting}>
                    {isSubmitting ? 'Restoring profile…' : 'Retry Profile Recovery'}
                  </button>
                </form>
                <div className="login-utility">
                  <p>
                    <button className="login-recovery-signout" type="button" onClick={async () => {
                      try {
                        await logout()
                        setError('')
                        navigate('/login', { replace: true, state: null })
                      } catch (logoutError) {
                        setError(getAuthErrorMessage(logoutError))
                      }
                    }}>
                      Sign out and use another account
                    </button>
                  </p>
                </div>
              </>
            ) : user ? (
              <>
                <div className="login-panel__intro">
                  <h2>Active Session</h2>
                  <p>You are currently signed in to INFraVolt on this device.</p>
                </div>

                <div className="login-session-card">
                  <div className="login-session-user">
                    <div className="login-session-avatar">
                      <UserRound size={22} />
                    </div>
                    <div className="login-session-details">
                      <span className="login-session-name">{user.displayName || 'Authorized User'}</span>
                      <span className="login-session-email">{user.email}</span>
                      <span className="login-session-role-badge">{mapRoleToDisplay(claims?.role)}</span>
                    </div>
                  </div>
                </div>

                {currentError && <p className="auth-alert" role="alert">{currentError}</p>}

                {!user.emailVerified ? (
                  <div className="login-session-actions">
                    <p className="auth-alert" role="status">
                      Your email address is not verified yet. Verify it to access your portal.
                    </p>
                    <button
                      type="button"
                      className="login-submit"
                      onClick={() => navigate('/verify-email')}
                    >
                      <span>Verify Email Address</span>
                      <ArrowRight size={18} />
                    </button>
                  </div>
                ) : claims?.accountStatus === 'pending' ? (
                  <div className="login-session-actions">
                    <p className="auth-alert" role="status">
                      Your application is pending administrator review.
                    </p>
                    <button
                      type="button"
                      className="login-submit"
                      onClick={() => navigate('/pending-approval')}
                    >
                      <span>Check Approval Status</span>
                      <ArrowRight size={18} />
                    </button>
                  </div>
                ) : claims?.accountStatus === 'active' ? (
                  <div className="login-session-actions">
                    <button
                      type="button"
                      className="login-submit"
                      onClick={() => {
                        const dest = (claims?.role && ROLE_WORKSPACE_PATHS[claims.role]) || '/app'
                        navigate(dest)
                      }}
                    >
                      <span>Continue to {mapRoleToDisplay(claims?.role)} Portal</span>
                      <ArrowRight size={18} />
                    </button>
                  </div>
                ) : (
                  <div className="login-session-actions">
                    <p className="auth-alert" role="alert">
                      Your account status does not permit portal access.
                    </p>
                    <button
                      type="button"
                      className="login-submit"
                      onClick={() => navigate('/access-denied')}
                    >
                      <span>View Access Status</span>
                      <ArrowRight size={18} />
                    </button>
                  </div>
                )}

                <div className="login-divider"><span>or</span></div>

                <button
                  type="button"
                  className="login-google login-session-signout"
                  onClick={async () => {
                    try {
                      setIsSubmitting(true)
                      await logout()
                      setError('')
                    } catch (logoutError) {
                      setError(getAuthErrorMessage(logoutError))
                    } finally {
                      setIsSubmitting(false)
                    }
                  }}
                  disabled={isSubmitting}
                >
                  <LogOut size={16} />
                  <span>{isSubmitting ? 'Signing out…' : 'Sign Out & Use Another Account'}</span>
                </button>

                <div className="login-utility">
                  <p>
                    Return to <Link to="/">INFraVolt Home</Link>
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="login-panel__intro">
                  <h2>Welcome Back</h2>
                  <p>Sign in to continue your INFraVolt experience.</p>
                </div>

                {!isConfigured && (
                  <p className="auth-alert" role="status">
                    Firebase is not configured. Add the web configuration values in .env.local before using authentication.
                  </p>
                )}
                {currentError && <p className="auth-alert" role="alert">{currentError}</p>}

                <form className="login-form" onSubmit={handleSubmit} noValidate>
                  <label className="login-field" htmlFor="login-email">
                    <span>Email Address</span>
                    <div className="login-field__wrap">
                      <Mail className="login-field__icon" size={16} />
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        placeholder="name@example.com"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                      />
                    </div>
                  </label>

                  <label className="login-field" htmlFor="login-password">
                    <div className="login-field__label-row">
                      <span>Password</span>
                      <Link to="/forgot-password">Forgot Password?</Link>
                    </div>
                    <div className="login-field__wrap">
                      <Lock className="login-field__icon" size={16} />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="login-password-toggle"
                        onClick={() => setShowPassword((currentValue) => !currentValue)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </label>

                  <label className="login-checkbox" htmlFor="remember-device">
                    <input
                      id="remember-device"
                      type="checkbox"
                      checked={rememberDevice}
                      onChange={(event) => setRememberDevice(event.target.checked)}
                    />
                    <span>Remember this device</span>
                  </label>

                  <button className="login-submit" type="submit" disabled={!isConfigured || isSubmitting}>
                    {isSubmitting ? 'Signing in…' : 'Sign In'}
                    {!isSubmitting && <ArrowRight size={18} />}
                  </button>
                </form>

                <div className="login-divider"><span>or</span></div>
                <button
                  className="login-google"
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={!isConfigured || isSubmitting}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.5-.2-2.2H12v4.2h5.4a4.6 4.6 0 0 1-2 3v2.9h3.3c1.9-1.8 2.9-4.4 2.9-7.9Z"/>
                    <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.9c-.9.6-2.1 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3v3A10 10 0 0 0 12 22Z"/>
                    <path fill="#FBBC05" d="M6.4 13.6a6 6 0 0 1 0-3.2V7.4H3a10 10 0 0 0 0 9.2l3.4-3Z"/>
                    <path fill="#EA4335" d="M12 6.3c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.8 9.8 0 0 0 12 2a10 10 0 0 0-9 5.4l3.4 3c.8-2.3 3-4.1 5.6-4.1Z"/>
                  </svg>
                  {isSubmitting ? 'Continuing…' : 'Continue with Google'}
                </button>

                <div className="login-utility">
                  <p>
                    New to INFraVolt?
                    <Link to="/create-account">Create Account</Link>
                  </p>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}

export default Login
