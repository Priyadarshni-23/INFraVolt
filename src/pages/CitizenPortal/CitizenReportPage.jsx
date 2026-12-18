import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  FilePlus2,
  Image as ImageIcon,
  LoaderCircle,
  MapPin,
  Search,
} from 'lucide-react'
import CitizenLayout from './CitizenLayout.jsx'
import ComplaintLocationMap from './ComplaintLocationMap.jsx'
import { ComplaintReferencePreview } from '../../portals/components/CitizenComplaintShared.jsx'
import { reverseGeocodeCoordinates } from '../../services/addressGeocoding.js'
import {
  COMPLAINT_CATEGORIES,
  generateComplaintId,
  generateComplaintReferenceNumber,
  submitCitizenComplaint,
  validateCitizenComplaintInput,
} from '../../services/firebase/citizenComplaintService.js'

function getDefaultNoticedAt() {
  const now = new Date()
  const offsetMs = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 16)
}

const INITIAL_FORM = () => ({
  citizenName: '',
  citizenPhone: '',
  citizenEmail: '',
  title: '',
  category: COMPLAINT_CATEGORIES[0],
  description: '',
  noticedAt: getDefaultNoticedAt(),
  houseNumber: '',
  street: '',
  area: '',
  city: '',
  district: '',
  state: '',
  postalCode: '',
  latitude: '',
  longitude: '',
  honeypot: '',
})

export default function CitizenReportPage() {
  const [form, setForm] = useState(INITIAL_FORM)
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Location & geocoding state
  const [isLocating, setIsLocating] = useState(false)
  const [isResolvingAddress, setIsResolvingAddress] = useState(false)
  const [locationMessage, setLocationMessage] = useState('')
  const [locationStatusType, setLocationStatusType] = useState('info') // 'info' | 'success' | 'error'
  const lastGpsCoordsRef = useRef(null)
  const locationPermissionDeniedRef = useRef(false)
  const draftComplaintRef = useRef(null)

  // Success state
  const [submittedResult, setSubmittedResult] = useState(null)
  const [copiedRef, setCopiedRef] = useState(false)

  const updateField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }))
    setErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
    setSubmitError('')
  }

  const resolveAndPopulateAddress = useCallback(async (lat, lng, { preserveNonEmpty = false } = {}) => {
    setIsResolvingAddress(true)
    try {
      const resolved = await reverseGeocodeCoordinates({ lat, lng })
      if (!resolved) {
        setLocationStatusType('info')
        setLocationMessage('Coordinates updated. No address details were returned for this point—please complete the address fields manually.')
        return
      }
      setForm((current) => ({
        ...current,
        houseNumber: preserveNonEmpty && current.houseNumber ? current.houseNumber : (resolved.houseNumber || current.houseNumber),
        street: preserveNonEmpty && current.street ? current.street : (resolved.street || current.street),
        area: preserveNonEmpty && current.area ? current.area : (resolved.area || current.area),
        city: preserveNonEmpty && current.city ? current.city : (resolved.city || current.city),
        district: preserveNonEmpty && current.district ? current.district : (resolved.district || current.district),
        state: preserveNonEmpty && current.state ? current.state : (resolved.state || current.state),
        postalCode: preserveNonEmpty && current.postalCode ? current.postalCode : (resolved.postalCode || current.postalCode),
      }))
      setErrors((current) => {
        const next = { ...current }
        for (const key of ['street', 'area', 'city', 'district', 'state', 'postalCode', 'latitude', 'longitude']) {
          delete next[key]
        }
        return next
      })
      setLocationStatusType('success')
      setLocationMessage('Address details resolved from OpenStreetMap. Review and adjust any field or map pin if needed.')
    } catch (err) {
      setLocationStatusType('error')
      setLocationMessage(err?.message || 'Address lookup failed. Coordinates are saved—please complete the address fields manually.')
    } finally {
      setIsResolvingAddress(false)
    }
  }, [])

  const hasValidCoordinates = (latVal, lngVal) => {
    const latNum = Number(latVal)
    const lngNum = Number(lngVal)
    return String(latVal ?? '').trim() !== ''
      && String(lngVal ?? '').trim() !== ''
      && Number.isFinite(latNum)
      && Number.isFinite(lngNum)
      && latNum >= -90
      && latNum <= 90
      && lngNum >= -180
      && lngNum <= 180
  }

  const handleUseCurrentLocation = async () => {
    if (hasValidCoordinates(form.latitude, form.longitude) && lastGpsCoordsRef.current) {
      setLocationStatusType('info')
      setLocationMessage('Using your already-detected location coordinates. Drag the pin or click the map to fine-tune the spot.')
      return
    }
    if (!navigator?.geolocation) {
      setLocationStatusType('error')
      setLocationMessage('Geolocation is not supported by this browser. Enter your address manually or click on the map.')
      return
    }
    if (locationPermissionDeniedRef.current) {
      setLocationStatusType('error')
      setLocationMessage('Location permission was denied. Please enter the address manually or click the location directly on the map.')
      return
    }
    if (typeof navigator?.permissions?.query === 'function') {
      try {
        const permStatus = await navigator.permissions.query({ name: 'geolocation' })
        if (permStatus?.state === 'denied') {
          locationPermissionDeniedRef.current = true
          setLocationStatusType('error')
          setLocationMessage('Location permission is blocked in your browser. Please enter the address manually or select a pin on the map.')
          return
        }
      } catch {
        // Permissions API query is optional across browsers
      }
    }

    setIsLocating(true)
    setLocationStatusType('info')
    setLocationMessage('Requesting device location permission…')

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        setIsLocating(false)
        locationPermissionDeniedRef.current = false
        const lat = Number(position.coords.latitude.toFixed(6))
        const lng = Number(position.coords.longitude.toFixed(6))
        lastGpsCoordsRef.current = { lat, lng }
        setForm((current) => ({
          ...current,
          latitude: String(lat),
          longitude: String(lng),
        }))
        setErrors((current) => {
          const next = { ...current }
          delete next.latitude
          delete next.longitude
          return next
        })
        await resolveAndPopulateAddress(lat, lng, { preserveNonEmpty: false })
      },
      (geoError) => {
        setIsLocating(false)
        setLocationStatusType('error')
        if (geoError?.code === 1) {
          locationPermissionDeniedRef.current = true
          setLocationMessage('Location permission was denied. Please enter the address manually or click the location directly on the map.')
        } else if (geoError?.code === 3) {
          setLocationMessage('Location request timed out. Enter the address manually or pick the point on the map.')
        } else {
          setLocationMessage('Unable to retrieve your current location. Enter the address manually or select a pin on the map.')
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    )
  }

  const handleMapSelect = useCallback(async ({ lat, lng }) => {
    lastGpsCoordsRef.current = null
    setForm((current) => ({
      ...current,
      latitude: String(lat),
      longitude: String(lng),
    }))
    setErrors((current) => {
      const next = { ...current }
      delete next.latitude
      delete next.longitude
      return next
    })
    await resolveAndPopulateAddress(lat, lng, { preserveNonEmpty: true })
  }, [resolveAndPopulateAddress])

  const buildPayload = () => ({
    citizenName: form.citizenName,
    citizenPhone: form.citizenPhone,
    citizenEmail: form.citizenEmail,
    title: form.title,
    category: form.category,
    description: form.description,
    noticedAt: form.noticedAt,
    honeypot: form.honeypot,
    address: {
      houseNumber: form.houseNumber,
      street: form.street,
      area: form.area,
      city: form.city,
      district: form.district,
      state: form.state,
      postalCode: form.postalCode,
    },
    coordinates: {
      latitude: form.latitude,
      longitude: form.longitude,
    },
  })

  const handleSubmit = async (event) => {
    event.preventDefault()
    setSubmitError('')

    const payload = buildPayload()
    const { errors: validationErrors, sanitized } = validateCitizenComplaintInput(payload)
    if (!sanitized) {
      setErrors(validationErrors)
      setSubmitError('Please review the highlighted fields before submitting your complaint.')
      return
    }

    if (!draftComplaintRef.current) {
      draftComplaintRef.current = {
        complaintId: generateComplaintId(),
        referenceNumber: generateComplaintReferenceNumber(),
      }
    }

    setIsSubmitting(true)
    try {
      const result = await submitCitizenComplaint(
        payload,
        {
          complaintId: draftComplaintRef.current.complaintId,
          referenceNumber: draftComplaintRef.current.referenceNumber,
        },
      )
      draftComplaintRef.current = null
      setSubmittedResult(result)
    } catch (err) {
      if (err?.validationErrors) {
        setErrors(err.validationErrors)
      }
      setSubmitError(err?.message || 'Unable to submit your complaint right now. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleCopyReference = async () => {
    if (!submittedResult?.referenceNumber) return
    try {
      await navigator.clipboard.writeText(submittedResult.referenceNumber)
      setCopiedRef(true)
      setTimeout(() => setCopiedRef(false), 2500)
    } catch {
      setCopiedRef(false)
    }
  }

  const handleResetForNew = () => {
    draftComplaintRef.current = null
    lastGpsCoordsRef.current = null
    setSubmittedResult(null)
    setForm(INITIAL_FORM())
    setErrors({})
    setSubmitError('')
    setLocationMessage('')
    setCopiedRef(false)
  }

  if (submittedResult) {
    return (
      <CitizenLayout>
        <section className="cp-section">
          <div className="cp-container" style={{ maxWidth: '760px' }}>
            <div className="cp-card" style={{ padding: '34px' }}>
              <div className="cp-alert cp-alert--success" style={{ marginBottom: '20px' }}>
                <CheckCircle2 size={22} style={{ flexShrink: 0 }} />
                <div>
                  <strong>Complaint submitted successfully.</strong> Your report has been saved with status{' '}
                  <strong>Submitted</strong> and is now queued for Super Admin verification.
                </div>
              </div>

              <p className="cp-eyebrow">SUBMISSION CONFIRMATION</p>
              <h1 style={{ fontFamily: 'var(--cp-serif)', color: 'var(--cp-forest)', margin: '0 0 10px', fontSize: '32px' }}>
                Save your Complaint Reference Number
              </h1>
              <p style={{ color: 'var(--cp-muted)', margin: 0 }}>
                Use this reference number together with your registered contact number or email address to
                check verification and Electricity Department progress anytime without logging in.
              </p>

              <div className="cp-ref-box">
                <div>
                  <span style={{ display: 'block', fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.8px', color: 'var(--cp-muted)', fontWeight: 700 }}>
                    Complaint Reference Number
                  </span>
                  <span className="cp-ref-code" data-testid="complaint-reference-number">
                    {submittedResult.referenceNumber}
                  </span>
                </div>
                <button type="button" className="cp-btn cp-btn--primary" onClick={handleCopyReference}>
                  {copiedRef ? <Check size={16} /> : <Copy size={16} />}
                  {copiedRef ? 'Copied!' : 'Copy Reference Number'}
                </button>
              </div>

              <div className="cp-card cp-card--subtle" style={{ marginBottom: '22px' }}>
                <h3 style={{ marginBottom: '10px' }}>What happens next?</h3>
                <ol style={{ margin: 0, paddingLeft: '18px', color: 'var(--cp-muted)', display: 'grid', gap: '8px' }}>
                  <li>The Super Admin reviews your description, address, and verified map coordinates.</li>
                  <li>Once approved, your complaint is forwarded to the responsible Electricity Department.</li>
                  <li>Department teams update the status as work progresses and when the issue is resolved.</li>
                </ol>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
                <Link
                  className="cp-btn cp-btn--primary"
                  to={`/citizen/track?ref=${encodeURIComponent(submittedResult.referenceNumber)}`}
                >
                  <Search size={17} /> Track This Complaint
                </Link>
                <button type="button" className="cp-btn cp-btn--secondary" onClick={handleResetForNew}>
                  <FilePlus2 size={17} /> Submit Another Complaint
                </button>
              </div>
            </div>
          </div>
        </section>
      </CitizenLayout>
    )
  }

  return (
    <CitizenLayout>
      <section className="cp-page-banner">
        <div className="cp-container">
          <p className="cp-eyebrow">PUBLIC COMPLAINT SUBMISSION</p>
          <h1>Report an electricity infrastructure issue</h1>
          <p className="cp-page-banner__lead">
            Submit details without creating an account. Every complaint is verified by the Super Admin
            before reaching the Electricity Department.
          </p>
        </div>
      </section>

      <section className="cp-section">
        <div className="cp-container cp-form-layout">
          <form className="cp-form-stack" onSubmit={handleSubmit} noValidate>
            {submitError && (
              <div className="cp-alert cp-alert--error" role="alert">
                <AlertCircle size={19} style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>{submitError}</div>
              </div>
            )}

            {/* Honeypot field for automated spam filtering */}
            <div className="cp-hp-field" aria-hidden="true">
              <label htmlFor="cp-website">Leave this field blank</label>
              <input
                id="cp-website"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={form.honeypot}
                onChange={(e) => updateField('honeypot', e.target.value)}
              />
            </div>

            {/* Section 1: Citizen Information */}
            <section className="cp-form-section">
              <div className="cp-form-section__head">
                <div>
                  <h2>1. Citizen Information</h2>
                  <p>Used for Super Admin verification and to verify your identity when tracking status.</p>
                </div>
              </div>

              <div className="cp-field-grid">
                <div className="cp-field cp-field--full">
                  <label htmlFor="citizenName">Full name <span>*</span></label>
                  <input
                    id="citizenName"
                    name="citizenName"
                    type="text"
                    required
                    placeholder="Enter your full name"
                    value={form.citizenName}
                    aria-invalid={Boolean(errors.citizenName)}
                    onChange={(e) => updateField('citizenName', e.target.value)}
                  />
                  {errors.citizenName && <p className="cp-field__error">{errors.citizenName}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="citizenPhone">Contact number <span>*</span></label>
                  <input
                    id="citizenPhone"
                    name="citizenPhone"
                    type="tel"
                    required
                    placeholder="e.g. +91 9876543210"
                    value={form.citizenPhone}
                    aria-invalid={Boolean(errors.citizenPhone)}
                    onChange={(e) => updateField('citizenPhone', e.target.value)}
                  />
                  {errors.citizenPhone && <p className="cp-field__error">{errors.citizenPhone}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="citizenEmail">Email address <span>*</span></label>
                  <input
                    id="citizenEmail"
                    name="citizenEmail"
                    type="email"
                    required
                    placeholder="you@example.com"
                    value={form.citizenEmail}
                    aria-invalid={Boolean(errors.citizenEmail)}
                    onChange={(e) => updateField('citizenEmail', e.target.value)}
                  />
                  {errors.citizenEmail && <p className="cp-field__error">{errors.citizenEmail}</p>}
                </div>
              </div>
            </section>

            {/* Section 2: Complaint Information */}
            <section className="cp-form-section">
              <div className="cp-form-section__head">
                <div>
                  <h2>2. Complaint Information</h2>
                  <p>Select the issue category and explain what needs inspection.</p>
                </div>
              </div>

              <div className="cp-field-grid">
                <div className="cp-field cp-field--full">
                  <label htmlFor="title">Complaint title <span>*</span></label>
                  <input
                    id="title"
                    name="title"
                    type="text"
                    required
                    placeholder="e.g. Leaning concrete electric pole near school gate"
                    value={form.title}
                    aria-invalid={Boolean(errors.title)}
                    onChange={(e) => updateField('title', e.target.value)}
                  />
                  {errors.title && <p className="cp-field__error">{errors.title}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="category">Complaint category <span>*</span></label>
                  <select
                    id="category"
                    name="category"
                    required
                    value={form.category}
                    aria-invalid={Boolean(errors.category)}
                    onChange={(e) => updateField('category', e.target.value)}
                  >
                    {COMPLAINT_CATEGORIES.map((category) => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </select>
                  {errors.category && <p className="cp-field__error">{errors.category}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="noticedAt">Date &amp; time noticed <span>*</span></label>
                  <input
                    id="noticedAt"
                    name="noticedAt"
                    type="datetime-local"
                    required
                    value={form.noticedAt}
                    aria-invalid={Boolean(errors.noticedAt)}
                    onChange={(e) => updateField('noticedAt', e.target.value)}
                  />
                  {errors.noticedAt && <p className="cp-field__error">{errors.noticedAt}</p>}
                </div>

                <div className="cp-field cp-field--full">
                  <ComplaintReferencePreview category={form.category} />
                </div>

                <div className="cp-field cp-field--full">
                  <label htmlFor="description">Detailed description <span>*</span></label>
                  <textarea
                    id="description"
                    name="description"
                    rows={4}
                    required
                    placeholder="Describe the condition, visible damage, nearby landmarks, and any immediate hazard observed from a safe distance..."
                    value={form.description}
                    aria-invalid={Boolean(errors.description)}
                    onChange={(e) => updateField('description', e.target.value)}
                  />
                  {errors.description && <p className="cp-field__error">{errors.description}</p>}
                </div>
              </div>
            </section>

            {/* Section 3: Location and Address */}
            <section className="cp-form-section">
              <div className="cp-form-section__head">
                <div>
                  <h2>3. Location &amp; Address</h2>
                  <p>Use your current GPS location or click/drag the pin on the map. You can edit any field manually.</p>
                </div>
                <button
                  type="button"
                  className="cp-btn cp-btn--soft"
                  onClick={handleUseCurrentLocation}
                  disabled={isLocating || isResolvingAddress}
                >
                  {isLocating || isResolvingAddress ? <LoaderCircle size={16} /> : <Crosshair size={16} />}
                  {isLocating ? 'Locating…' : isResolvingAddress ? 'Resolving address…' : 'Use Current Location'}
                </button>
              </div>

              {locationMessage && (
                <div
                  className={`cp-alert ${
                    locationStatusType === 'error'
                      ? 'cp-alert--error'
                      : locationStatusType === 'success'
                        ? 'cp-alert--success'
                        : 'cp-alert--info'
                  }`}
                  style={{ marginBottom: '16px' }}
                  role="status"
                >
                  <MapPin size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div>{locationMessage}</div>
                </div>
              )}

              <div style={{ marginBottom: '18px' }}>
                <ComplaintLocationMap
                  latitude={form.latitude}
                  longitude={form.longitude}
                  interactive={true}
                  onSelectLocation={handleMapSelect}
                  label="Selected complaint spot"
                />
                <p className="cp-field__hint" style={{ marginTop: '8px' }}>
                  Switch between <strong>Map</strong> and <strong>Satellite</strong> view above, and click or drag the pin to fine-tune the exact spot.
                </p>
              </div>

              <div className="cp-field-grid">
                <div className="cp-field">
                  <label htmlFor="houseNumber">House number</label>
                  <input
                    id="houseNumber"
                    name="houseNumber"
                    type="text"
                    placeholder="Optional (if near a building)"
                    value={form.houseNumber}
                    onChange={(e) => updateField('houseNumber', e.target.value)}
                  />
                </div>

                <div className="cp-field">
                  <label htmlFor="street">Street or road name <span>*</span></label>
                  <input
                    id="street"
                    name="street"
                    type="text"
                    required
                    placeholder="e.g. MG Road"
                    value={form.street}
                    aria-invalid={Boolean(errors.street)}
                    onChange={(e) => updateField('street', e.target.value)}
                  />
                  {errors.street && <p className="cp-field__error">{errors.street}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="area">Area or locality <span>*</span></label>
                  <input
                    id="area"
                    name="area"
                    type="text"
                    required
                    placeholder="e.g. Shivaji Nagar"
                    value={form.area}
                    aria-invalid={Boolean(errors.area)}
                    onChange={(e) => updateField('area', e.target.value)}
                  />
                  {errors.area && <p className="cp-field__error">{errors.area}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="city">City or town <span>*</span></label>
                  <input
                    id="city"
                    name="city"
                    type="text"
                    required
                    placeholder="e.g. Pune"
                    value={form.city}
                    aria-invalid={Boolean(errors.city)}
                    onChange={(e) => updateField('city', e.target.value)}
                  />
                  {errors.city && <p className="cp-field__error">{errors.city}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="district">District <span>*</span></label>
                  <input
                    id="district"
                    name="district"
                    type="text"
                    required
                    placeholder="e.g. Pune"
                    value={form.district}
                    aria-invalid={Boolean(errors.district)}
                    onChange={(e) => updateField('district', e.target.value)}
                  />
                  {errors.district && <p className="cp-field__error">{errors.district}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="state">State <span>*</span></label>
                  <input
                    id="state"
                    name="state"
                    type="text"
                    required
                    placeholder="e.g. Maharashtra"
                    value={form.state}
                    aria-invalid={Boolean(errors.state)}
                    onChange={(e) => updateField('state', e.target.value)}
                  />
                  {errors.state && <p className="cp-field__error">{errors.state}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="postalCode">Postal code <span>*</span></label>
                  <input
                    id="postalCode"
                    name="postalCode"
                    type="text"
                    required
                    placeholder="e.g. 411005"
                    value={form.postalCode}
                    aria-invalid={Boolean(errors.postalCode)}
                    onChange={(e) => updateField('postalCode', e.target.value)}
                  />
                  {errors.postalCode && <p className="cp-field__error">{errors.postalCode}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="latitude">Latitude <span>*</span></label>
                  <input
                    id="latitude"
                    name="latitude"
                    type="number"
                    step="any"
                    required
                    placeholder="e.g. 18.520400"
                    value={form.latitude}
                    aria-invalid={Boolean(errors.latitude)}
                    onChange={(e) => updateField('latitude', e.target.value)}
                  />
                  {errors.latitude && <p className="cp-field__error">{errors.latitude}</p>}
                </div>

                <div className="cp-field">
                  <label htmlFor="longitude">Longitude <span>*</span></label>
                  <input
                    id="longitude"
                    name="longitude"
                    type="number"
                    step="any"
                    required
                    placeholder="e.g. 73.856700"
                    value={form.longitude}
                    aria-invalid={Boolean(errors.longitude)}
                    onChange={(e) => updateField('longitude', e.target.value)}
                  />
                  {errors.longitude && <p className="cp-field__error">{errors.longitude}</p>}
                </div>
              </div>
            </section>

            {submitError && (
              <div className="cp-alert cp-alert--error" role="alert">
                <AlertCircle size={19} style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>{submitError}</div>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '14px' }}>
              <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--cp-muted)' }}>
                By submitting, your report will be verified by the INFraVolt Super Admin before forwarding.
              </p>
              <button type="submit" className="cp-btn cp-btn--primary" disabled={isSubmitting}>
                {isSubmitting ? <LoaderCircle size={18} /> : <FilePlus2 size={18} />}
                {isSubmitting ? 'Submitting Complaint…' : 'Submit Complaint'}
              </button>
            </div>
          </form>

          {/* Helpful Sidebar */}
          <aside className="cp-form-stack">
            <div className="cp-card">
              <div className="cp-card__icon"><ImageIcon size={20} /></div>
              <h3>Map imagery &amp; privacy</h3>
              <p style={{ marginBottom: '12px' }}>
                Your contact information is kept private and accessible only to authorized INFraVolt
                Super Admin and Electricity Department staff.
              </p>
              <p>
                No photo upload or sign-up is needed. Use the Map or Satellite toggle to confirm the
                exact spot and save your reference number to track progress.
              </p>
            </div>

            <div className="cp-card cp-card--subtle">
              <h3>Already submitted?</h3>
              <p style={{ marginBottom: '14px' }}>
                Check the verification or department resolution status of an existing complaint.
              </p>
              <Link className="cp-btn cp-btn--secondary" to="/citizen/track" style={{ width: '100%' }}>
                <Search size={16} /> Track Complaint
              </Link>
            </div>
          </aside>
        </div>
      </section>
    </CitizenLayout>
  )
}
