import { useState } from 'react'
import { CheckCircle2, Clock3, Image as ImageIcon, Info, MapPin } from 'lucide-react'
import ComplaintLocationMap from '../../pages/CitizenPortal/ComplaintLocationMap.jsx'
import { COMPLAINT_STATUSES } from '../../services/firebase/citizenComplaintService.js'
import {
  formatComplaintAddress,
  getComplaintStatusTone,
} from '../../utils/complaintFormatters.js'
import {
  FALLBACK_REFERENCE_IMAGE,
  REFERENCE_IMAGE_DISCLAIMER,
  getComplaintReferenceImage,
} from '../../utils/complaintReferenceImages.js'

export function ComplaintReferencePreview({
  category,
  referenceImageId,
  compact = false,
}) {
  const reference = getComplaintReferenceImage(referenceImageId || category)
  const [failedSrc, setFailedSrc] = useState('')
  const activeSrc = failedSrc === reference.src
    ? (reference.fallbackSrc || FALLBACK_REFERENCE_IMAGE.src)
    : reference.src

  return (
    <div style={{
      border: '1px solid var(--border-line, #e1e4dc)',
      borderRadius: '12px',
      overflow: 'hidden',
      background: 'var(--surface-subtle, #f7f8f5)',
      display: 'grid',
      gridTemplateColumns: compact ? '1fr' : 'minmax(220px, 320px) 1fr',
      gap: 0,
    }}>
      <div style={{
        background: '#edf3ec',
        display: 'grid',
        placeItems: 'center',
        padding: '10px',
        minHeight: compact ? '170px' : '185px',
      }}>
        <img
          src={activeSrc}
          alt={reference.alt}
          onError={() => setFailedSrc(reference.src)}
          style={{
            width: '100%',
            maxHeight: compact ? '195px' : '210px',
            objectFit: 'contain',
            display: 'block',
            borderRadius: '8px',
          }}
        />
      </div>
      <div style={{
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: '8px',
      }}>
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '12px',
          fontWeight: 700,
          color: '#29483b',
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
        }}>
          <ImageIcon size={14} /> Category Reference Illustration
        </div>
        <div style={{ fontWeight: 700, fontSize: '15px', color: 'var(--text-heading, #203a30)' }}>
          {reference.title}
        </div>
        <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--text-muted, #5d665f)', lineHeight: 1.5 }}>
          {reference.description}
        </p>
        <div
          role="note"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            padding: '8px 10px',
            borderRadius: '8px',
            background: '#fffbeb',
            border: '1px solid #fde68a',
            color: '#92400e',
            fontSize: '12.5px',
            fontWeight: 600,
            lineHeight: 1.4,
          }}
        >
          <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{reference.disclaimer || REFERENCE_IMAGE_DISCLAIMER}</span>
        </div>
      </div>
    </div>
  )
}

export function ComplaintLocationPreview({ complaint }) {
  const lat = complaint?.coordinates?.latitude
  const lng = complaint?.coordinates?.longitude

  return (
    <div style={{ display: 'grid', gap: '10px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '13.5px', color: 'var(--text-muted)' }}>
        <span><MapPin size={14} style={{ verticalAlign: 'text-bottom' }} /> <strong>Address:</strong> {formatComplaintAddress(complaint?.address) || '—'}</span>
        <span><strong>Coordinates:</strong> {lat ?? '—'}, {lng ?? '—'}</span>
      </div>
      <ComplaintLocationMap
        latitude={lat}
        longitude={lng}
        interactive={false}
        height="240px"
        label={complaint?.referenceNumber || 'Complaint Location'}
      />
    </div>
  )
}

export function ComplaintStatusBadge({ status }) {
  const tone = getComplaintStatusTone(status)
  return (
    <span className={`status-pill ${tone}`}>
      {status === COMPLAINT_STATUSES.RESOLVED ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}
      {status}
    </span>
  )
}
