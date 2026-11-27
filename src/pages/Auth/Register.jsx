import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthShell from '../../components/common/AuthShell.jsx'
import { useAuth } from '../../contexts/useAuth.js'
import { getAuthErrorMessage } from '../../utils/authErrors.js'

function Register() {
  const { createAccount, sendVerification, isConfigured } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const isInvitationRegistration = location.pathname.includes('/register/invitation')

  const [formData, setFormData] = useState({
    organizationName: '',
    organizationType: '',
    registrationId: '',
    state: '',
    district: '',
    email: '',
    contactPerson: '',
    phoneNumber: '',
    password: '',
    confirmPassword: '',
    invitationToken: '',
    fullName: '',
    employeeId: '',
    termsAccepted: false,
  })
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleInputChange = (event) => {
    const { name, value, type, checked } = event.target
    setFormData((currentValues) => ({
      ...currentValues,
      [name]: type === 'checkbox' ? checked : value,
    }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const passwordValue = formData.password.trim()

    if (isInvitationRegistration) {
      if (!formData.fullName.trim() || !formData.employeeId.trim() || !formData.invitationToken.trim()) {
        setError('Please complete all required employee invitation details.')
        return
      }
    } else {
      if (!formData.organizationName.trim() || !formData.organizationType.trim() || !formData.registrationId.trim()) {
        setError('Please complete the organisation registration details.')
        return
      }
      if (!formData.state.trim() || !formData.district.trim() || !formData.contactPerson.trim()) {
        setError('Please provide state, district and contact person information.')
        return
      }
    }

    if (!emailPattern.test(formData.email.trim())) {
      setError('Enter a valid email address.')
      return
    }

    if (passwordValue.length < 8) {
      setError('Choose a password with at least 8 characters.')
      return
    }

    if (passwordValue !== formData.confirmPassword) {
      setError('Passwords do not match. Please check both fields.')
      return
    }

    if (!formData.termsAccepted) {
      setError('You must accept the terms and conditions to continue.')
      return
    }

    setIsSubmitting(true)
    try {
      const credential = await createAccount(formData.email.trim(), passwordValue)
      sessionStorage.setItem('infravolt-registration-type', isInvitationRegistration ? 'invitation' : 'organization')
      if (isInvitationRegistration) {
        sessionStorage.setItem('infravolt-invitation-code', formData.invitationToken.trim())
        sessionStorage.setItem('infravolt-full-name', formData.fullName.trim())
        sessionStorage.setItem('infravolt-employee-id', formData.employeeId.trim())
        sessionStorage.removeItem('infravolt-organization-name')
        sessionStorage.removeItem('infravolt-contact-person')
        sessionStorage.removeItem('infravolt-organization-type')
        sessionStorage.removeItem('infravolt-registration-id')
        sessionStorage.removeItem('infravolt-state')
        sessionStorage.removeItem('infravolt-district')
        sessionStorage.removeItem('infravolt-phone-number')
      } else {
        sessionStorage.setItem('infravolt-organization-name', formData.organizationName.trim())
        sessionStorage.setItem('infravolt-contact-person', formData.contactPerson.trim())
        sessionStorage.setItem('infravolt-organization-type', formData.organizationType.trim())
        sessionStorage.setItem('infravolt-registration-id', formData.registrationId.trim())
        sessionStorage.setItem('infravolt-state', formData.state.trim())
        sessionStorage.setItem('infravolt-district', formData.district.trim())
        sessionStorage.setItem('infravolt-phone-number', formData.phoneNumber.trim())
        sessionStorage.removeItem('infravolt-invitation-code')
        sessionStorage.removeItem('infravolt-full-name')
        sessionStorage.removeItem('infravolt-employee-id')
      }

      await sendVerification(credential.user)
      navigate('/verify-email')
    } catch (submitError) {
      setError(getAuthErrorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  const formTitle = isInvitationRegistration ? 'Employee Invitation Access' : 'Organisation Registration'
  const submitLabel = isInvitationRegistration ? 'Complete Invitation Registration' : 'Submit Organisation Request'

  return (
    <AuthShell
      eyebrow={isInvitationRegistration ? 'Invitation access' : 'Create organisation access'}
      title={formTitle}
      description={
        isInvitationRegistration
          ? 'Complete your employee registration using a trusted invitation token.'
          : 'Register a new organisation and submit it for review before the INFraVolt account becomes active.'
      }
    >
      {!isConfigured && (
        <p className="auth-alert" role="status">
          Firebase is not configured. Add the web configuration values in .env.local before using authentication.
        </p>
      )}
      {error && <p className="auth-alert" role="alert">{error}</p>}

      <form className="auth-form" onSubmit={handleSubmit}>
        {!isInvitationRegistration ? (
          <>
            <label className="auth-field">
              Organisation Name
              <input type="text" name="organizationName" value={formData.organizationName} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Organisation Type
              <input type="text" name="organizationType" value={formData.organizationType} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Registration ID
              <input type="text" name="registrationId" value={formData.registrationId} onChange={handleInputChange} required />
            </label>
            <div className="auth-form__two-col">
              <label className="auth-field">
                State
                <input type="text" name="state" value={formData.state} onChange={handleInputChange} required />
              </label>
              <label className="auth-field">
                District
                <input type="text" name="district" value={formData.district} onChange={handleInputChange} required />
              </label>
            </div>
            <label className="auth-field">
              Official Email
              <input type="email" name="email" autoComplete="email" value={formData.email} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Contact Person
              <input type="text" name="contactPerson" value={formData.contactPerson} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Phone Number
              <input type="tel" name="phoneNumber" value={formData.phoneNumber} onChange={handleInputChange} />
            </label>
          </>
        ) : (
          <>
            <label className="auth-field">
              Full Name
              <input type="text" name="fullName" value={formData.fullName} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Email
              <input type="email" name="email" autoComplete="email" value={formData.email} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Employee ID
              <input type="text" name="employeeId" value={formData.employeeId} onChange={handleInputChange} required />
            </label>
            <label className="auth-field">
              Invitation Token
              <input type="text" name="invitationToken" value={formData.invitationToken} onChange={handleInputChange} required />
            </label>
          </>
        )}

        <label className="auth-field">
          Password
          <input
            type="password"
            name="password"
            autoComplete="new-password"
            value={formData.password}
            onChange={handleInputChange}
            minLength={8}
            required
          />
        </label>
        <label className="auth-field">
          Confirm Password
          <input
            type="password"
            name="confirmPassword"
            autoComplete="new-password"
            value={formData.confirmPassword}
            onChange={handleInputChange}
            minLength={8}
            required
          />
        </label>

        <label className="auth-checkbox">
          <input type="checkbox" name="termsAccepted" checked={formData.termsAccepted} onChange={handleInputChange} />
          <span>I accept the terms and conditions.</span>
        </label>

        <button className="auth-button" type="submit" disabled={!isConfigured || isSubmitting}>
          {isSubmitting ? 'Submitting…' : submitLabel}
        </button>
      </form>

      <div className="auth-links">
        <Link to="/login">Back to login</Link>
      </div>
    </AuthShell>
  )
}

export default Register
