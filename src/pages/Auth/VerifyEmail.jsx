import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import AuthShell from '../../components/common/AuthShell.jsx'
import { useAuth } from '../../contexts/useAuth.js'
import { callBackend } from '../../services/firebase/firebaseConfig.js'
import { markUserEmailVerified } from '../../services/firebase/profileService.js'
import { getAuthErrorMessage } from '../../utils/authErrors.js'

function VerifyEmail() {
  const { user, profileErrorCode, sendVerification, refreshSession, isConfigured, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const registrationType = sessionStorage.getItem('infravolt-registration-type')
  const [organizationName, setOrganizationName] = useState(
    sessionStorage.getItem('infravolt-organization-name') || '',
  )
  const [contactPerson, setContactPerson] = useState(
    sessionStorage.getItem('infravolt-contact-person') || '',
  )
  const [fullName, setFullName] = useState(
    sessionStorage.getItem('infravolt-full-name') || '',
  )
  const [employeeId, setEmployeeId] = useState(
    sessionStorage.getItem('infravolt-employee-id') || '',
  )
  const [invitationCode, setInvitationCode] = useState(
    sessionStorage.getItem('infravolt-invitation-code') || '',
  )
  const [error, setError] = useState(location.state?.verificationError || '')
  const [notice, setNotice] = useState(
    location.state?.profileRecovered
      ? 'Your INFraVolt profile was restored. Verify your email to continue.'
      : location.state?.signupSuccess
        ? 'Your account and INFraVolt profile are ready. Verify your email to continue.'
        : '',
  )
  const [isSubmitting, setIsSubmitting] = useState(false)
  const isInvitationFlow = registrationType === 'invitation'
    || (!registrationType && Boolean(invitationCode))
  const isOrganizationFlow = ['organization', 'organisation'].includes(registrationType)
    || (!registrationType && Boolean(organizationName))

  const handleResend = async () => {
    setError('')
    setNotice('')
    try {
      await sendVerification(user)
      setNotice('A new verification email has been sent.')
    } catch (sendError) {
      setError(getAuthErrorMessage(sendError))
    }
  }

  const handleContinue = async (event) => {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSubmitting(true)
    try {
      const session = await refreshSession({ allowMissingProfile: true })
      if (!session?.user?.emailVerified) {
        throw new Error('Your email is not verified yet. Open the link in your inbox, then try again.')
      }

      const type = sessionStorage.getItem('infravolt-registration-type')
      if (type === 'invitation' || (!type && invitationCode.trim())) {
        const code = invitationCode.trim()
        if (!code) throw new Error('Enter the invitation code used by your organisation.')
        if (!fullName.trim() || !employeeId.trim()) {
          throw new Error('Enter your full name and employee ID to complete invitation registration.')
        }
        try {
          await callBackend('acceptInvitation', {
            invitationCode: code,
            fullName: fullName.trim(),
            employeeId: employeeId.trim(),
          })
        } catch (backendError) {
          console.warn('Backend invitation skipped or unavailable:', backendError?.message || backendError)
        }
        await markUserEmailVerified(session.user.uid)
      } else if (
        type === 'organization'
        || type === 'organisation'
        || (!type && organizationName.trim())
      ) {
        const name = organizationName.trim()
        if (!name) throw new Error('Enter your electricity department name to finish registration.')
        const orgType = sessionStorage.getItem('infravolt-organization-type') || 'electricity_department'
        const regId = sessionStorage.getItem('infravolt-registration-id') || ''
        const stateVal = sessionStorage.getItem('infravolt-state') || ''
        const districtVal = sessionStorage.getItem('infravolt-district') || ''
        const phoneVal = sessionStorage.getItem('infravolt-phone-number') || ''

        try {
          await callBackend('registerOrganization', {
            organizationName: name,
            contactPerson: contactPerson.trim(),
            organizationType: orgType,
            registrationId: regId,
            state: stateVal,
            district: districtVal,
            phoneNumber: phoneVal,
          })
        } catch (backendError) {
          console.warn('Backend organization registration skipped or unavailable:', backendError?.message || backendError)
        }
        await markUserEmailVerified(session.user.uid, {
          intendedRole: 'department',
          organizationName: name,
          organizationCategory: orgType,
          registrationId: regId,
          state: stateVal,
          district: districtVal,
          phoneNumber: phoneVal,
        })
      } else {
        if (session.profileMissing) {
          throw new Error('Your INFraVolt profile could not be loaded. Return to sign in to retry profile recovery.')
        }
        // Update emailVerified directly in Firebase Realtime Database
        await markUserEmailVerified(session.user.uid)
      }

      sessionStorage.removeItem('infravolt-registration-type')
      sessionStorage.removeItem('infravolt-organization-name')
      sessionStorage.removeItem('infravolt-invitation-code')
      sessionStorage.removeItem('infravolt-contact-person')
      sessionStorage.removeItem('infravolt-full-name')
      sessionStorage.removeItem('infravolt-employee-id')
      sessionStorage.removeItem('infravolt-organization-type')
      sessionStorage.removeItem('infravolt-registration-id')
      sessionStorage.removeItem('infravolt-state')
      sessionStorage.removeItem('infravolt-district')
      sessionStorage.removeItem('infravolt-phone-number')
      await refreshSession()
      navigate('/app')
    } catch (submitError) {
      setError(getAuthErrorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSignOut = async () => {
    try {
      await logout()
      navigate('/login', { replace: true })
    } catch (logoutError) {
      setError(getAuthErrorMessage(logoutError))
    }
  }

  if (!user) {
    return (
      <AuthShell
        eyebrow="Email verification"
        title="Sign in to continue"
        description="Sign in to the account you registered, then verify its email address."
      >
        <Link className="auth-button" to="/login">Go to sign in</Link>
      </AuthShell>
    )
  }

  // If user is already verified (e.g. Google Sign-In or verified link), bypass verification
  if (user.emailVerified) {
    return <Navigate to="/app" replace />
  }

  if (
    profileErrorCode === 'profile/not-found'
    && !isInvitationFlow
    && !isOrganizationFlow
  ) {
    return <Navigate to="/login" replace state={{ profileRecoveryRequired: true }} />
  }

  return (
    <AuthShell
      eyebrow="Email verification"
      title="Verify your email"
      description={`We sent a verification link to ${user.email || 'your email address'}. Confirm it before continuing.`}
    >
      {!isConfigured && <p className="auth-alert" role="status">Firebase is not configured.</p>}
      {error && <p className="auth-alert" role="alert">{error}</p>}
      {notice && <p className="auth-alert auth-alert--success" role="status">{notice}</p>}
      <form className="auth-form" onSubmit={handleContinue}>
        {isOrganizationFlow && (
          <>
            <label className="auth-field">
              Electricity department name
              <input
                type="text"
                value={organizationName}
                onChange={(event) => setOrganizationName(event.target.value)}
                minLength={2}
                maxLength={120}
                autoComplete="organization"
              />
            </label>
            <label className="auth-field">
              Organisation contact person
              <input
                type="text"
                value={contactPerson}
                onChange={(event) => setContactPerson(event.target.value)}
                maxLength={120}
                autoComplete="name"
              />
            </label>
          </>
        )}
        {isInvitationFlow && (
          <>
            <label className="auth-field">
              Full name
              <input
                type="text"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                maxLength={120}
                autoComplete="name"
              />
            </label>
            <label className="auth-field">
              Employee ID
              <input
                type="text"
                value={employeeId}
                onChange={(event) => setEmployeeId(event.target.value)}
                maxLength={80}
                autoComplete="off"
              />
            </label>
            <label className="auth-field">
              Invitation code
              <input
                type="text"
                value={invitationCode}
                onChange={(event) => setInvitationCode(event.target.value)}
                autoComplete="off"
              />
            </label>
          </>
        )}
        <button className="auth-button" type="submit" disabled={!isConfigured || isSubmitting}>
          {isSubmitting ? 'Checking…' : 'I have verified my email'}
        </button>
        {!user.emailVerified && (
          <button className="auth-button auth-button--secondary" type="button" onClick={handleResend}>
            Resend verification email
          </button>
        )}
      </form>
      <p className="auth-note">Your account remains pending until access is reviewed and an appropriate role is assigned.</p>
      <div className="auth-links">
        <button className="auth-inline-link" type="button" onClick={handleSignOut}>
          Sign out
        </button>
      </div>
    </AuthShell>
  )
}

export default VerifyEmail
