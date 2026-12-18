import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  FilePlus2,
  MapPin,
  Navigation,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useAuth } from '../../contexts/useAuth.js'
import {
  getSurveyAssignmentAction,
  loadFieldSurveyDraft,
  saveFieldSurveyDraft,
  submitFieldSurvey,
} from '../../services/firebase/workflowService.js'
import {
  deleteDocument,
  subscribeDocuments,
} from '../../services/firebase/documentService.js'
import {
  compressSurveyPhoto,
  getEmbeddedSurveyPhotoBytes,
  isSafeSurveyPhotoDataUrl,
  MAX_EMBEDDED_SURVEY_PHOTO_BYTES,
  MAX_INPUT_SURVEY_PHOTO_BYTES,
  MAX_SURVEY_PHOTOS,
  MAX_TOTAL_EMBEDDED_SURVEY_PHOTO_BYTES,
} from './surveyPhotoStorage.js'
import {
  persistStreetDetails,
  restoreStreetDetailsForm,
} from './streetDetailsSubmission.js'

const DEFAULT_STREET_FORM = {
  name: '',
  ward: '',
  roadType: 'Commercial Arterial',
  roadCondition: 'Good',
  width: '',
  traffic: 'Moderate',
  footpath: 'Yes',
  overheadCongestion: 'Moderate',
}

function useSurveyDraft(assignmentId) {
  const { user } = useAuth()
  const [context, setContext] = useState({
    assignmentId: '',
    assignment: null,
    survey: null,
    isLoading: Boolean(assignmentId),
    error: assignmentId ? '' : 'Select an assigned work order to load or save survey data.',
  })

  useEffect(() => {
    let isCurrent = true
    if (!assignmentId || !user?.uid) return () => { isCurrent = false }

    loadFieldSurveyDraft(assignmentId, user)
      .then(({ assignment, survey }) => {
        if (isCurrent) setContext({ assignmentId, assignment, survey, isLoading: false, error: '' })
      })
      .catch((error) => {
        if (!isCurrent) return
        console.error('[SurveyorModules] Survey draft load failed:', error)
        setContext({
          assignmentId,
          assignment: null,
          survey: null,
          isLoading: false,
          error: error.message || 'Unable to load survey data from Firebase.',
        })
      })

    return () => { isCurrent = false }
  }, [assignmentId, user])

  const isContextCurrent = context.assignmentId === assignmentId
  const assignment = isContextCurrent ? context.assignment : null
  const survey = isContextCurrent ? context.survey : null
  const isLoading = Boolean(assignmentId) && (!isContextCurrent || context.isLoading)
  const error = !assignmentId
    ? 'Select an assigned work order to load or save survey data.'
    : !user?.uid
      ? 'Sign in to load this survey.'
      : (isContextCurrent ? context.error : '')

  const save = async (data) => {
    if (!assignmentId) {
      throw new Error('Select an assigned work order before saving survey data.')
    }
    const saved = await saveFieldSurveyDraft(assignmentId, data, user)
    setContext((current) => ({
      ...current,
      assignmentId,
      survey: saved,
      isLoading: false,
      error: '',
    }))
    return saved
  }

  return { assignment, survey, isLoading, error, user, save }
}

// 1. Street Details Workspace
export function SurveyorStreetDetailsView({
  notify,
  assignmentId = '',
  complaintWorkOrder = false,
  assignmentOptions = [],
  assignmentsLoading = false,
  assignmentsError = null,
  onAssignmentSelect,
}) {
  const { assignment, survey, isLoading, error: loadError, save } = useSurveyDraft(assignmentId)
  const [editedForm, setEditedForm] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const form = editedForm || restoreStreetDetailsForm(survey, {
    ...DEFAULT_STREET_FORM,
    name: assignment?.address?.street || assignment?.area || DEFAULT_STREET_FORM.name,
    ward: assignment?.address?.area || DEFAULT_STREET_FORM.ward,
  })
  const streets = survey?.streetDetails
    ? [{ ...survey.streetDetails, id: survey.id, assetsCount: 0 }]
    : []

  const handleSubmit = async (e) => {
    e.preventDefault()
    setIsSaving(true)
    setError('')
    try {
      const streetForm = complaintWorkOrder
        ? Object.fromEntries(Object.entries(form).filter(([key]) => !['roadCondition', 'roadConditionSource'].includes(key)))
        : form
      const saved = await persistStreetDetails({ assignmentId, form: streetForm, save })
      setEditedForm({ ...saved.streetDetails })
      notify?.(`Street details for ${saved.streetDetails.name} saved to Firebase.`)
    } catch (saveError) {
      console.error('[SurveyorStreetDetailsView] Save failed:', saveError)
      setError(saveError.message || 'Unable to save street details to Firebase.')
      notify?.(`Street details were not saved: ${saveError.message || 'Database write failed.'}`)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">ROADWAY CONTEXT & RIGHT OF WAY</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Street Infrastructure Survey Details
          </h2>
          <p>Record roadway width, commercial pedestrian traffic, footpath presence, and overhead utility density.</p>
        </div>
      </div>

      {isLoading && <div className="detail-note">Loading saved street details from Firebase…</div>}
      {!isLoading && (error || loadError) && (
        <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
          {error || loadError}
        </div>
      )}
      {!assignmentId && (
        <section className="panel" style={{ padding: '18px 22px' }}>
          <label className="form-field">
            <span>Assigned Survey Work Order</span>
            <select
              value=""
              onChange={(event) => {
                if (event.target.value) onAssignmentSelect?.(event.target.value)
              }}
              disabled={assignmentsLoading || assignmentOptions.length === 0}
            >
              <option value="">
                {assignmentsLoading ? 'Loading your assigned work orders…' : 'Select an assigned work order'}
              </option>
              {assignmentOptions.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.area || assignment.name || assignment.id} · {assignment.assetId || 'Asset not specified'} · {assignment.status}
                </option>
              ))}
            </select>
          </label>
          {!assignmentsLoading && assignmentOptions.length === 0 && (
            <div className="detail-note" style={{ marginTop: '10px' }}>
              No editable assigned work orders are available. Open an assigned work order before saving Street Details.
            </div>
          )}
          {assignmentsError && (
            <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginTop: '10px' }}>
              Unable to load your assigned work orders: {assignmentsError.message || 'Firebase read failed.'}
            </div>
          )}
        </section>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '24px', marginTop: '16px' }}>
        <section className="panel" style={{ padding: '24px' }}>
          <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', marginBottom: '16px' }}>
            Capture Street Details
          </h3>
          <form onSubmit={handleSubmit} className="form-grid single-col">
            <label className="form-field">
              <span>Street Name / Road Title</span>
              <input required value={form.name} onChange={(e) => setEditedForm({ ...form, name: e.target.value })} placeholder="e.g. Bhandarkar Road" />
            </label>
            <label className="form-field">
              <span>Municipal Ward / Administrative Zone</span>
              <input required value={form.ward} onChange={(e) => setEditedForm({ ...form, ward: e.target.value })} />
            </label>
            <label className="form-field">
              <span>Road Classification</span>
              <select value={form.roadType} onChange={(e) => setEditedForm({ ...form, roadType: e.target.value })}>
                <option value="Commercial Arterial">Commercial Arterial (High Footfall)</option>
                <option value="Major Dual Carriageway">Major Dual Carriageway</option>
                <option value="Residential Street">Residential Street</option>
                <option value="Narrow Lane / Heritage Alley">Narrow Lane / Heritage Alley</option>
              </select>
            </label>
            {!complaintWorkOrder && (
              <label className="form-field">
                <span>Road Surface Condition</span>
                <select value={form.roadCondition || 'Good'} onChange={(e) => setEditedForm({ ...form, roadCondition: e.target.value })}>
                  <option value="Good">Good</option>
                  <option value="Fair">Fair</option>
                  <option value="Poor">Poor</option>
                  <option value="Damaged">Damaged</option>
                </select>
              </label>
            )}
            <label className="form-field">
              <span>Carriageway Width (meters)</span>
              <input value={form.width} onChange={(e) => setEditedForm({ ...form, width: e.target.value })} placeholder="e.g. 18m" />
            </label>
            <label className="form-field">
              <span>Overhead Utility Congestion Level</span>
              <select value={form.overheadCongestion} onChange={(e) => setEditedForm({ ...form, overheadCongestion: e.target.value })}>
                <option value="Severe">Severe (Multiple tangled cables)</option>
                <option value="Moderate">Moderate (Spaced bare lines)</option>
                <option value="Low">Low / Undergrounded</option>
              </select>
            </label>
            <button type="submit" className="primary-button" style={{ marginTop: '10px' }} disabled={isSaving || isLoading}>
              <Check size={16} /> {isSaving ? 'Saving…' : 'Save Street Details'}
            </button>
          </form>
        </section>

        <section className="panel" style={{ padding: '22px' }}>
          <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '18px', color: 'var(--text-heading)', marginBottom: '14px' }}>
            Registered Streets in Your Zone
          </h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Street</th>
                  <th>Road Type</th>
                  {!complaintWorkOrder && <th>Road Condition</th>}
                  <th>Width</th>
                  <th>Traffic</th>
                  <th>Overhead Congestion</th>
                </tr>
              </thead>
              <tbody>
                {streets.length === 0 ? (
                  <tr>
                    <td colSpan={complaintWorkOrder ? 5 : 6} style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)' }}>
                      No street infrastructure survey details recorded yet.
                    </td>
                  </tr>
                ) : (
                  streets.map((st) => (
                    <tr key={st.id}>
                      <td><b>{st.name}</b><br /><small style={{ color: 'var(--text-muted)' }}>{st.ward}</small></td>
                      <td>{st.roadType}</td>
                      {!complaintWorkOrder && <td>{st.roadCondition || 'Not recorded'}</td>}
                      <td>{st.width}</td>
                      <td>{st.traffic}</td>
                      <td><span className={`status-pill ${st.overheadCongestion?.includes('Severe') ? 'red' : 'amber'}`}><i /> {st.overheadCongestion}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}

// 2. GPS Location Workspace
export function SurveyorGpsView({ notify, assignmentId = '' }) {
  const { assignment, survey, isLoading, error: loadError, save } = useSurveyDraft(assignmentId)
  const [coordsOverride, setCoordsOverride] = useState(null)
  const [accuracyOverride, setAccuracyOverride] = useState(null)
  const [gpsStatusOverride, setGpsStatusOverride] = useState('')
  const [isLocating, setIsLocating] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const coords = coordsOverride ?? survey?.coordinates ?? assignment?.coordinates ?? ''
  const accuracy = accuracyOverride ?? survey?.gpsAccuracy ?? '—'
  const gpsStatus = gpsStatusOverride || (survey?.coordinates ? 'Saved GPS Location' : 'Ready to capture')

  const captureGPS = () => {
    if (!navigator.geolocation) {
      setGpsStatusOverride('Geolocation not supported by device.')
      return
    }
    setIsLocating(true)
    setGpsStatusOverride('Acquiring satellite lock...')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false)
        const lat = pos.coords.latitude.toFixed(5)
        const lng = pos.coords.longitude.toFixed(5)
        setCoordsOverride(`${lat}, ${lng}`)
        setAccuracyOverride(`± ${pos.coords.accuracy.toFixed(1)} meters`)
        setGpsStatusOverride('GPS Location Verified')
        notify?.(`GPS Captured: ${lat}, ${lng} (Accuracy: ±${pos.coords.accuracy.toFixed(1)}m)`)
      },
      () => {
        setIsLocating(false)
        setGpsStatusOverride('GPS signal weak / permission denied. Using manual coordinates.')
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">GEOSPATIAL LOCATION CAPTURE</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            GPS Coordinate Capture & Ground Verification
          </h2>
          <p>Acquire high-precision satellite coordinates directly from device hardware to tag electrical infrastructure.</p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px', marginTop: '16px' }}>
        <section className="panel" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '18px' }}>
            <span className="live-indicator"><i /> {gpsStatus}</span>
            <button className="primary-button" disabled={isLocating} onClick={captureGPS}>
              <Navigation size={16} /> {isLocating ? 'Acquiring GPS…' : 'Capture Current GPS'}
            </button>
          </div>

          <div style={{ background: 'var(--surface-subtle)', borderRadius: '12px', padding: '20px', border: '1px solid var(--border-line)' }}>
            <span className="eyebrow">VERIFIED SATELLITE POSITION</span>
            <strong style={{ display: 'block', fontSize: '24px', fontFamily: 'var(--serif-font)', color: 'var(--forest)', margin: '6px 0' }}>
              {coords || 'No coordinates captured'}
            </strong>
            <div style={{ display: 'flex', gap: '20px', fontSize: '13px', color: 'var(--text-muted)' }}>
              <span>Precision: <b>{accuracy}</b></span>
              <span>Datum: <b>WGS-84</b></span>
            </div>
          </div>

          <div style={{ marginTop: '20px' }}>
            <label className="form-field">
              <span>Manual Coordinate Adjustment (If under dense canopy / indoors)</span>
              <input placeholder="e.g. 18.5204, 73.8567" value={coords} onChange={(e) => setCoordsOverride(e.target.value)} />
            </label>
            <button
              type="button"
              className="secondary-button"
              style={{ marginTop: '12px' }}
              disabled={!coords || isSaving || isLoading || !assignmentId}
              onClick={async () => {
                setIsSaving(true)
                setSaveError('')
                try {
                  await save({
                    coordinates: coords.trim(),
                    gpsAccuracy: accuracy,
                    gpsCapturedAt: Date.now(),
                  })
                  setGpsStatusOverride('GPS Location Saved to Firebase')
                  notify?.('GPS coordinates saved to Firebase.')
                } catch (error) {
                  console.error('[SurveyorGpsView] Save failed:', error)
                  setSaveError(error.message || 'Unable to save GPS coordinates to Firebase.')
                  notify?.(`GPS coordinates were not saved: ${error.message || 'Database write failed.'}`)
                } finally {
                  setIsSaving(false)
                }
              }}
            >
              <Check size={16} /> {isSaving ? 'Saving…' : 'Save Location to Survey'}
            </button>
            {(loadError || saveError) && (
              <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginTop: '12px' }}>
                {saveError || loadError}
              </div>
            )}
          </div>
        </section>

        <aside className="panel" style={{ padding: '24px' }}>
          <span className="eyebrow">LOCATION REFERENCE</span>
          <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '19px', margin: '4px 0 14px', color: 'var(--text-heading)' }}>
            Ground Proximity
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '14px' }}>
            <p style={{ color: 'var(--text-muted)', fontSize: '13.5px', margin: 0 }}>
              {coords ? 'Coordinates ready for asset proximity cross-referencing.' : 'Acquire GPS or select an asset assignment to display ground proximity.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Nearest Feeder Ring</span>
              <b>{coords ? 'Auto-resolving...' : '—'}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Identified Street</span>
              <b>{coords ? 'Auto-resolving...' : '—'}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '8px', borderBottom: '1px solid var(--border-line)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Adjacent Asset</span>
              <b>{coords ? 'Searching nearby...' : '—'}</b>
            </div>
          </div>
          {coords && (
            <div style={{ marginTop: '20px' }}>
              <a
                className="secondary-button"
                style={{ width: '100%', justifyContent: 'center' }}
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coords)}`}
                target="_blank"
                rel="noreferrer"
              >
                <MapPin size={16} /> Open in External Mapping App
              </a>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

// 3. Photo Upload Workspace
export function SurveyorPhotosView({ notify, assignmentId = '' }) {
  const { user, survey, isLoading, error: loadError, save } = useSurveyDraft(assignmentId)
  const [photos, setPhotos] = useState([])
  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')

  useEffect(() => {
    if (!survey?.id || !user?.uid) {
      return undefined
    }

    const savedPhotos = Array.isArray(survey.photos) ? survey.photos : []
    const savedById = new Map(savedPhotos.map((photo) => [photo.documentId, photo]))
    const embeddedPhotos = savedPhotos
      .filter((photo) => isSafeSurveyPhotoDataUrl(photo.dataUrl))
      .map((photo, index) => ({
        id: photo.documentId || `embedded-photo-${index}`,
        documentId: photo.documentId,
        name: photo.filename || photo.originalFilename || 'Survey photograph',
        tag: photo.category || 'Survey Evidence',
        caption: photo.caption || '',
        previewUrl: photo.dataUrl,
        storagePath: photo.storagePath,
        isRealtime: false,
      }))
    const unsubscribe = subscribeDocuments(
      { entityType: 'surveys', entityId: survey.id, currentUser: user },
      (liveDocs) => {
        const mapped = liveDocs.map((doc) => {
          const saved = savedById.get(doc.documentId || doc.id) || {}
          return {
            id: doc.documentId || doc.id,
            documentId: doc.documentId || doc.id,
            name: doc.filename || doc.originalFilename,
            tag: doc.category || 'Survey Evidence',
            caption: saved.caption ?? doc.description ?? '',
            previewUrl: typeof doc.downloadURL === 'string' && /^https:\/\//i.test(doc.downloadURL)
              ? doc.downloadURL
              : '',
            storagePath: doc.storagePath,
            isRealtime: true,
          }
        })
        const liveIds = new Set(mapped.map((photo) => photo.documentId))
        const savedStoragePhotos = savedPhotos
          .filter((photo) => !isSafeSurveyPhotoDataUrl(photo.dataUrl) && photo.downloadURL && !liveIds.has(photo.documentId))
          .map((photo, index) => ({
            id: photo.documentId || `saved-photo-${index}`,
            documentId: photo.documentId,
            name: photo.filename || photo.originalFilename || 'Survey photograph',
            tag: photo.category || 'Survey Evidence',
            caption: photo.caption || '',
            previewUrl: /^https:\/\//i.test(photo.downloadURL) ? photo.downloadURL : '',
            storagePath: photo.storagePath,
            isRealtime: Boolean(photo.storagePath && photo.documentId),
          }))
        setPhotos([...embeddedPhotos, ...mapped, ...savedStoragePhotos])
      },
      (err) => {
        console.error('[SurveyorPhotosView] Photo subscription error:', err)
        setPhotos(embeddedPhotos)
        setUploadError(err.message || 'Unable to load survey photographs from Firebase.')
      },
    )

    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [survey?.id, survey?.photos, user])

  const handleUpload = async (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    const currentPhotos = Array.isArray(survey?.photos) ? survey.photos : []
    if (currentPhotos.length + files.length > MAX_SURVEY_PHOTOS) {
      const message = `A survey can contain at most ${MAX_SURVEY_PHOTOS} photos. Remove a photo before adding more.`
      setUploadError(message)
      notify?.(message)
      e.target.value = ''
      return
    }

    setIsUploading(true)
    setUploadError('')
    const uploadedPhotos = []
    const failures = []

    try {
      let surveyRecord = survey
      if (!surveyRecord?.id) {
        surveyRecord = await save({})
      }

      for (const file of files) {
        try {
          const compressed = await compressSurveyPhoto(file)
          uploadedPhotos.push({
            documentId: `survey-photo-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
            filename: file.name,
            category: 'Survey Evidence',
            uploadedAt: Date.now(),
            uploadedBy: user.uid,
            dataUrl: compressed.dataUrl,
            mimeType: compressed.mimeType,
            fileSize: compressed.fileSize,
            caption: '',
          })
        } catch (error) {
          failures.push(`${file.name}: ${error.message || 'Upload failed.'}`)
        }
      }

      if (uploadedPhotos.length) {
        const existingPhotos = Array.isArray(surveyRecord.photos) ? surveyRecord.photos : []
        const existingEmbeddedBytes = existingPhotos.reduce((total, photo) => total + getEmbeddedSurveyPhotoBytes(photo), 0)
        const newEmbeddedBytes = uploadedPhotos.reduce((total, photo) => total + photo.fileSize, 0)
        if (existingEmbeddedBytes + newEmbeddedBytes > MAX_TOTAL_EMBEDDED_SURVEY_PHOTO_BYTES) {
          throw new Error('The survey photo storage limit is 6MB total. Remove an embedded photo before adding more.')
        }
        const photoMap = new Map(existingPhotos.map((photo) => [photo.documentId, photo]))
        for (const photo of uploadedPhotos) photoMap.set(photo.documentId, photo)
        await save({ photos: Array.from(photoMap.values()) })
      }

      if (failures.length) {
        const message = `${uploadedPhotos.length} photo(s) saved; ${failures.length} failed. ${failures.join(' ')}`
        setUploadError(message)
        notify?.(uploadedPhotos.length ? message : `Photo upload failed: ${failures.join(' ')}`)
      } else {
        notify?.(`${uploadedPhotos.length} photo(s) compressed and saved with the survey.`)
      }
    } catch (error) {
      console.error('[SurveyorPhotosView] Survey photo save failed:', error)
      const message = error.message || 'Unable to save photos to Firebase.'
      setUploadError(message)
      notify?.(`Photo upload failed: ${message}`)
    } finally {
      setIsUploading(false)
      e.target.value = ''
    }
  }

  const removePhoto = async (photo) => {
    try {
      const currentPhotos = Array.isArray(survey?.photos) ? survey.photos : []
      await save({ photos: currentPhotos.filter((item) => item.documentId !== photo.documentId) })
      if (photo.isRealtime) {
        await deleteDocument(photo.documentId, user)
        notify?.('Photo removed from Firebase.')
      } else {
        setPhotos((current) => current.filter((item) => item.id !== photo.id))
        notify?.('Photo reference removed from the survey.')
      }
    } catch (error) {
      console.error('[SurveyorPhotosView] Photo removal failed:', error)
      setUploadError(error.message || 'Unable to remove the photo from Firebase.')
      notify?.(`Photo was not removed: ${error.message || 'Database operation failed.'}`)
    }
  }

  const saveCaption = async (photo, caption) => {
    const updatedPhotos = photos.map((item) => item.id === photo.id ? { ...item, caption } : item)
    setPhotos(updatedPhotos)
    try {
      const refs = Array.isArray(survey?.photos) ? survey.photos : []
      const hasReference = refs.some((item) => item.documentId === photo.documentId)
      const updatedRefs = hasReference
        ? refs.map((item) => item.documentId === photo.documentId ? { ...item, caption } : item)
        : [...refs, {
            documentId: photo.documentId,
            filename: photo.name,
            storagePath: photo.storagePath,
            ...(isSafeSurveyPhotoDataUrl(photo.previewUrl)
              ? { dataUrl: photo.previewUrl }
              : { downloadURL: photo.previewUrl }),
            category: photo.tag,
            caption,
          }]
      await save({ photos: updatedRefs })
    } catch (error) {
      console.error('[SurveyorPhotosView] Photo caption save failed:', error)
      setUploadError(error.message || 'Unable to save the photo caption to Firebase.')
      notify?.(`Photo caption was not saved: ${error.message || 'Database write failed.'}`)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">GROUND PHOTOGRAPHIC EVIDENCE</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            Infrastructure Photographic Uploads ({photos.length} / 15)
          </h2>
          <p>Capture clear photographic evidence showing pole lean, foundation cracking, bare jumper joints, and tree overhangs.</p>
        </div>
      </div>

      {isLoading && <div className="detail-note">Loading saved survey photos…</div>}
      {(loadError || uploadError) && (
        <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
          {uploadError || loadError}
        </div>
      )}

      <section className="panel photo-panel" style={{ marginTop: '16px', padding: '24px' }}>
        <label className="upload-dropzone">
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handleUpload} disabled={isUploading || isLoading || !assignmentId} />
          <div className="upload-icon"><FilePlus2 size={24} /></div>
          <b>{isUploading ? 'Compressing and Saving Photos…' : 'Capture or Select Inspection Photographs'}</b>
          <small>JPG, PNG, WebP up to {Math.round(MAX_INPUT_SURVEY_PHOTO_BYTES / (1024 * 1024))}MB each · Compressed to at most {Math.round(MAX_EMBEDDED_SURVEY_PHOTO_BYTES / 1024)}KB per photo and saved with the survey</small>
          <span className="secondary-button" style={{ marginTop: '8px' }}>
            {isUploading ? 'Processing…' : 'Browse / Open Camera'}
          </span>
        </label>

        <div className="photo-grid" style={{ marginTop: '20px' }}>
          {photos.length === 0 ? (
            <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)' }}>
              No inspection photographs attached yet.
            </div>
          ) : (
            photos.map((p) => (
            <div key={p.id} className="photo-tile">
              <div style={{ height: '140px', background: '#e2e8f0', display: 'grid', placeItems: 'center', color: '#64748b', overflow: 'hidden' }}>
                {p.previewUrl ? (
                  <img src={p.previewUrl} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <Camera size={36} opacity={0.6} />
                )}
              </div>
              <div className="photo-tile-content">
                <span title={p.name} style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{p.name}</span>
                <span className="type-cell" style={{ margin: '4px 0', fontSize: '11.5px' }}>{p.tag}</span>
                <input
                  placeholder="Add caption / notes..."
                  value={p.caption}
                  onChange={(e) => setPhotos((current) => current.map((item) => item.id === p.id ? { ...item, caption: e.target.value } : item))}
                  onBlur={(e) => saveCaption(p, e.target.value)}
                />
              </div>
              <button type="button" className="photo-remove" aria-label="Remove photo" onClick={() => removePhoto(p)}>
                <X size={14} />
              </button>
            </div>
          )))}
        </div>
      </section>
    </div>
  )
}

// 4. Survey Submission & Condition Form (Master Form)
export function SurveyorSubmissionView({
  notify,
  assignmentId = '',
  onNavigate,
  subscription = null,
  subscriptionAccess = null,
  mode = 'submission',
}) {
  const { user, assignment, survey, isLoading, error: loadError, save } = useSurveyDraft(assignmentId)
  const isConditionAssessment = mode === 'condition'
  const isReadOnly = Boolean(subscriptionAccess?.isReadOnly)
  const isCompletedAssignment = getSurveyAssignmentAction(assignment?.status) === 'view'
  const isAssignmentReadOnly = isLoading || Boolean(loadError) || isCompletedAssignment
  const [editedDraft, setEditedDraft] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [lastSubmittedId, setLastSubmittedId] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isSavingDraft, setIsSavingDraft] = useState(false)
  const [submissionError, setSubmissionError] = useState('')
  const initialDraft = {
    ...(survey || {}),
    assignmentId,
    assetId: survey?.assetId || assignment?.assetId || '',
    area: survey?.area || assignment?.area || '',
    instructions: survey?.instructions || assignment?.instructions || '',
  }
  const isComplaintWorkOrder = Boolean(assignment?.complaintWorkOrder)
  const draft = { ...initialDraft, ...(editedDraft || {}) }

  const updateField = (key, val) => {
    if (isAssignmentReadOnly) return
    setEditedDraft((current) => ({ ...(current || {}), [key]: val }))
  }

  const handleSaveDraft = async () => {
    if (isAssignmentReadOnly) return
    setIsSavingDraft(true)
    setSubmissionError('')
    try {
      const saved = await save(draft)
      setEditedDraft({})
      notify?.(`Survey draft ${saved.id} saved to Firebase.`)
    } catch (error) {
      console.error('[SurveyorSubmissionView] Draft save failed:', error)
      setSubmissionError(error.message || 'Unable to save survey draft to Firebase.')
      notify?.(`Draft was not saved: ${error.message || 'Database write failed.'}`)
    } finally {
      setIsSavingDraft(false)
    }
  }

  const handleUrgentHazard = async () => {
    if (isAssignmentReadOnly) return
    const updatedDraft = { ...draft, safetyConcernFlag: true }
    setEditedDraft((current) => ({ ...(current || {}), safetyConcernFlag: true }))
    setIsSavingDraft(true)
    setSubmissionError('')
    try {
      await save(updatedDraft)
      setEditedDraft({})
      notify?.('Urgent safety concern saved to the survey draft in Firebase.')
    } catch (error) {
      console.error('[SurveyorSubmissionView] Safety concern save failed:', error)
      setSubmissionError(error.message || 'Unable to save the safety concern to Firebase.')
      notify?.(`Safety concern was not saved: ${error.message || 'Database write failed.'}`)
    } finally {
      setIsSavingDraft(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isConditionAssessment) {
      await handleSaveDraft()
      return
    }
    if (isCompletedAssignment) {
      notify?.('Completed surveys are read-only.')
      return
    }
    if (isAssignmentReadOnly) return
    if (isReadOnly) {
      notify?.('Survey submission unavailable in review mode: Organization subscription is awaiting administrative activation.')
      return
    }
    if ((!draft.assetId && !isComplaintWorkOrder) || !draft.area) {
      notify?.(isComplaintWorkOrder
        ? 'Please complete the required Area / Street Name.'
        : 'Please complete required fields: Asset ID and Area.')
      return
    }
    if (isComplaintWorkOrder && String(draft.observations || '').trim().length < 3) {
      const message = 'Add at least 3 characters of field observations before submitting the complaint survey.'
      setSubmissionError(message)
      notify?.(message)
      return
    }

    setIsSubmitting(true)
    setSubmissionError('')

    try {
      const userWithSub = { ...user, subscription }
      const result = await submitFieldSurvey({ ...draft, assignmentId }, userWithSub)
      setLastSubmittedId(result.id)
      setSubmitted(true)
      notify?.(`Survey ${result.id} submitted successfully to Firebase for engineering sign-off!`)
    } catch (err) {
      console.error('[SurveyorSubmissionView] Submission failed:', err)
      setSubmissionError(err.message || 'Unable to submit survey to Firebase. Your draft has been preserved.')
      notify?.(`Submission error: ${err.message || 'Database write failed. Draft retained.'}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      <div className="panel-heading" style={{ marginBottom: 0 }}>
        <div>
          <div className="eyebrow">{isConditionAssessment ? 'CONDITION ASSESSMENT' : 'FIELD SURVEY SUBMISSION PROTOCOL'}</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', color: 'var(--text-heading)', margin: '4px 0 0' }}>
            {isConditionAssessment ? 'Condition Assessment' : 'Comprehensive Field Survey Submission'}
          </h2>
          <p>{isConditionAssessment
            ? 'Record and save the condition assessment without submitting the overall survey.'
            : 'Collect street context, asset condition, underground indicators, and tree clearances in one structured report.'}</p>
        </div>
      </div>

      {isReadOnly && (
        <div style={{ padding: '16px 20px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', marginTop: '16px', color: '#92400e' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontWeight: 700, fontSize: '15px' }}>
            <ShieldAlert size={20} color="#d97706" />
            Organization Subscription Review Mode Active
          </div>
          <p style={{ margin: '6px 0 0', fontSize: '13.5px', lineHeight: 1.5, color: '#b45309' }}>
            Organization subscription is awaiting administrative activation. Platform is in review mode.
            You may inspect assigned work orders and draft field survey findings, but official survey transmissions
            are paused until the subscription plan is activated by Super Admin in the Subscriptions console.
          </p>
        </div>
      )}

      {isLoading && <div className="detail-note">Loading the assigned survey and saved draft from Firebase…</div>}
      {!isLoading && loadError && (
        <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444' }}>
          {loadError}
        </div>
      )}
      {!isLoading && !loadError && isCompletedAssignment && (
        <div className="detail-note" role="status">
          This completed assignment is view-only. Existing survey data has not been changed.
          {!survey && ' No saved survey record was found for this assignment.'}
        </div>
      )}

      {submitted ? (
        <section className="panel" style={{ padding: '36px', textAlign: 'center' }}>
          <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'rgba(22, 163, 74, 0.12)', color: '#16a34a', display: 'grid', placeItems: 'center', margin: '0 auto 16px' }}>
            <CheckCircle2 size={32} />
          </div>
          <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '21px', color: 'var(--text-heading)', margin: '0 0 8px' }}>
            Survey {lastSubmittedId || 'Record'} Submitted Successfully
          </h3>
          <p style={{ color: 'var(--text-muted)', fontSize: '14.5px', maxWidth: '540px', margin: '0 auto 20px' }}>
            Your condition records and telemetry have been persisted in Firebase and queued for engineering technical review.
          </p>
          <button type="button" className="primary-button" onClick={() => onNavigate?.('assignments')}>
            Return to Survey Assignments
          </button>
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="survey-layout" style={{ marginTop: '16px' }}>
          <div className="survey-form-column">
            {/* Section 1: Location & Asset ID */}
            <section className="panel structured-form" style={{ padding: '24px' }}>
              <div className="panel-heading">
                <div>
                  <h2>1. Location & Asset Identification</h2>
                  <p>Specify the electrical pole, transformer, or feeder line being inspected.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>
                    {isComplaintWorkOrder ? 'Linked Asset ID (optional)' : 'Asset ID'}
                    {!isComplaintWorkOrder && <i> Required</i>}
                  </span>
                  {isComplaintWorkOrder && !assignment?.assetId ? (
                    <span className="detail-note">No registered asset is linked to this complaint; the survey will be saved against its complaint reference.</span>
                  ) : (
                    <input
                      required={!isComplaintWorkOrder}
                      disabled={isAssignmentReadOnly || isComplaintWorkOrder}
                      placeholder="e.g. Asset identifier"
                      value={draft.assetId || ''}
                      onChange={(e) => updateField('assetId', e.target.value)}
                    />
                  )}
                </label>
                <label className="form-field">
                  <span>Area / Street Name <i>Required</i></span>
                  <input required disabled={isAssignmentReadOnly} placeholder="e.g. Area or Street name" value={draft.area || ''} onChange={(e) => updateField('area', e.target.value)} />
                </label>
                <label className="form-field">
                  <span>Infrastructure Type</span>
                  <select disabled={isAssignmentReadOnly} value={draft.assetType || 'Pole'} onChange={(e) => updateField('assetType', e.target.value)}>
                    <option value="Pole">Overhead Pole (11 kV / 33 kV)</option>
                    <option value="Transformer">Distribution Transformer Substation</option>
                    <option value="Electrical line">Feeder Conductor Span</option>
                    <option value="Underground cable">Underground Cable Route</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>GPS Coordinates</span>
                  <input disabled={isAssignmentReadOnly} placeholder="e.g. 18.5204, 73.8567" value={draft.coordinates || ''} onChange={(e) => updateField('coordinates', e.target.value)} />
                </label>
              </div>
            </section>

            {/* Section 2: Pole & Structure Condition */}
            <section className="panel structured-form" style={{ padding: '24px' }}>
              <div className="panel-heading">
                <div>
                  <h2>2. Physical & Mechanical Condition</h2>
                  <p>Check foundation cracks, tilt angle, base rust, and structural integrity.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>Pole Material</span>
                  <select disabled={isAssignmentReadOnly} value={draft.poleMaterial || 'Concrete'} onChange={(e) => updateField('poleMaterial', e.target.value)}>
                    <option value="Concrete">Reinforced Cement Concrete (RCC / PSC)</option>
                    <option value="Steel">Tubular Steel / Swaged Pole</option>
                    <option value="Lattice">Steel Lattice Tower</option>
                    <option value="Rail">Rail Pole</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Pole Lean / Tilt Angle</span>
                  <select disabled={isAssignmentReadOnly} value={draft.poleTilt || 'None'} onChange={(e) => updateField('poleTilt', e.target.value)}>
                    <option value="None">Vertical / Sound (&lt; 3°)</option>
                    <option value="Moderate">Moderate Tilt (3° – 8°)</option>
                    <option value="Severe">Severe Tilt (&gt; 10° towards roadway)</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Foundation Plinth Integrity</span>
                  <select disabled={isAssignmentReadOnly} value={draft.foundation || 'Intact'} onChange={(e) => updateField('foundation', e.target.value)}>
                    <option value="Intact">Intact / No visible cracks</option>
                    <option value="Cracked">Cracks observed near base</option>
                    <option value="Exposed">Foundation soil eroded / Exposed</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Base Corrosion / Spalling</span>
                  <select disabled={isAssignmentReadOnly} value={draft.corrosion || 'None'} onChange={(e) => updateField('corrosion', e.target.value)}>
                    <option value="None">None / Painted</option>
                    <option value="Surface">Surface rust</option>
                    <option value="Severe">Severe exfoliation corrosion</option>
                  </select>
                </label>
              </div>
            </section>

            {/* Section 3: Electrical & Clearances */}
            <section className="panel structured-form" style={{ padding: '24px' }}>
              <div className="panel-heading">
                <div>
                  <h2>3. Electrical Health & Environmental Clearances</h2>
                  <p>Check conductor sag, bare joints, vegetation clearance, and flood waterlogging.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="form-field">
                  <span>Conductor Type</span>
                  <select disabled={isAssignmentReadOnly} value={draft.conductorType || 'Bare'} onChange={(e) => updateField('conductorType', e.target.value)}>
                    <option value="Bare">Bare Aluminum (ACSR / AAAC)</option>
                    <option value="ABC">Aerial Bundled Cable (ABC)</option>
                    <option value="Covered">Covered Conductor (Tree-wire)</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Tree Encroachment Clearance</span>
                  <select disabled={isAssignmentReadOnly} value={draft.treeClearance || 'Sufficient'} onChange={(e) => updateField('treeClearance', e.target.value)}>
                    <option value="Sufficient">Clear (&gt; 2.5 meters clearance)</option>
                    <option value="Near">Branches within 1.0m of line</option>
                    <option value="Touching">Branches touching conductors (Urgent Trimming)</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Waterlogging / Flood Risk at Site</span>
                  <select disabled={isAssignmentReadOnly} value={draft.waterlogging || 'None'} onChange={(e) => updateField('waterlogging', e.target.value)}>
                    <option value="None">None / Well drained</option>
                    <option value="Ankle">Seasonal water accumulation (&lt; 15cm)</option>
                    <option value="Severe">Severe flood prone (&gt; 30cm waterlogging)</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Reported Field Risk Level</span>
                  <select disabled={isAssignmentReadOnly} value={draft.risk || 'Medium'} onChange={(e) => updateField('risk', e.target.value)}>
                    <option value="Low">Low Risk</option>
                    <option value="Medium">Medium Risk</option>
                    <option value="High">High Risk</option>
                    <option value="Critical">Critical Risk (Immediate Hazard)</option>
                  </select>
                </label>
                <label className="form-field full-width">
                  <span>
                    Field Observations & Urgent Safety Concerns
                    {isComplaintWorkOrder && <i> Required for complaint completion</i>}
                  </span>
                  <textarea
                    disabled={isAssignmentReadOnly}
                    rows={3}
                    minLength={isComplaintWorkOrder ? 3 : undefined}
                    placeholder="Describe inspection findings, action taken, and any remaining work..."
                    value={draft.observations || ''}
                    onChange={(e) => updateField('observations', e.target.value)}
                  />
                </label>
              </div>
            </section>

            {submissionError && (
              <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginBottom: '16px' }}>
                <b>Submission Error:</b> {submissionError}
              </div>
            )}

            <div className="form-actions">
              <span className="draft-status"><i /> {isCompletedAssignment ? 'Completed assignment is view-only' : 'Draft data is saved to Firebase when you save'}</span>
              {isConditionAssessment ? (
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleSaveDraft}
                  disabled={isSavingDraft || isSubmitting || isAssignmentReadOnly || !assignmentId}
                >
                  <CheckCircle2 size={16} /> {isSavingDraft ? 'Saving…' : 'Done'}
                </button>
              ) : (
                <>
                  <button type="button" className="secondary-button" onClick={handleSaveDraft} disabled={isSavingDraft || isSubmitting || isAssignmentReadOnly || !assignmentId}>
                    {isSavingDraft ? 'Saving…' : 'Save Draft'}
                  </button>
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={isSubmitting || isSavingDraft || isAssignmentReadOnly || isReadOnly || !assignmentId}
                    title={isCompletedAssignment ? 'Completed surveys are read-only.' : isReadOnly ? 'Survey transmission paused: Organization subscription is in review mode awaiting administrative activation.' : 'Submit survey report'}
                  >
                    <Send size={16} /> {isSubmitting ? 'Transmitting…' : isCompletedAssignment ? 'Completed (View Only)' : isReadOnly ? 'Submission Paused (Review Mode)' : 'Submit Survey Report'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Right Safety Column */}
          <aside className="survey-side-column">
            <section className="panel" style={{ padding: '24px', borderLeft: '4px solid #dc2626' }}>
              <div className="eyebrow" style={{ color: '#dc2626' }}>SAFETY PROTOCOL</div>
              <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '20px', margin: '4px 0 8px', color: 'var(--text-heading)' }}>
                Field Safety Warning
              </h3>
              <p style={{ fontSize: '14px', color: 'var(--text-muted)', lineHeight: '1.5', margin: 0 }}>
                Maintain minimum safe working distance of 3.0 meters from all 11 kV energized bare conductors.
                Always wear dielectric safety boots and helmet.
              </p>
              <button
                type="button"
                className="urgent-button"
                style={{ width: '100%', marginTop: '16px' }}
                onClick={handleUrgentHazard}
                disabled={isSavingDraft || isAssignmentReadOnly || !assignmentId}
              >
                <AlertTriangle size={16} /> {isSavingDraft && draft.safetyConcernFlag ? 'Saving Safety Concern…' : 'Flag Urgent Life Hazard'}
              </button>
            </section>

            <section className="panel" style={{ padding: '24px' }}>
              <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '20px', color: 'var(--text-heading)', marginBottom: '14px' }}>
                Survey Checklist
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: draft.assetId ? '#16a34a' : 'var(--text-muted)' }}>
                  <CheckCircle2 size={16} /> {isComplaintWorkOrder ? 'Complaint / Asset Reference' : 'Asset Identification'}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: draft.area ? '#16a34a' : 'var(--text-muted)' }}>
                  <CheckCircle2 size={16} /> Location & Street Details
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: draft.poleTilt ? '#16a34a' : 'var(--text-muted)' }}>
                  <CheckCircle2 size={16} /> Structural Inspection
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px', color: draft.risk ? '#16a34a' : 'var(--text-muted)' }}>
                  <CheckCircle2 size={16} /> Environmental & Risk Level
                </span>
              </div>
            </section>
          </aside>
        </form>
      )}
    </div>
  )
}
