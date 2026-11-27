import { useEffect, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileText,
  HardHat,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/useAuth.js'
import { ROLE_WORKSPACE_PATHS } from '../../utils/constants.js'
import {
  ENGINEERING_BRANCHES,
  IDENTITY_DOCUMENT_TYPES,
  ORGANIZATION_CATEGORIES,
  ORGANIZATION_VERIFICATION_STATUS,
  QUALIFICATION_TYPES,
  getApprovedOrganizations,
  submitEngineerVerification,
  submitOrganizationVerification,
  submitSurveyorVerification,
  validateVerificationFile,
} from '../../services/firebase/verificationService.js'
import { child, get, onValue, ref, update } from 'firebase/database'
import { database } from '../../services/firebase/firebaseConfig.js'
import ThemeToggle from '../../components/common/ThemeToggle.jsx'
import './CreateAccount.css'

function PendingVerification() {
  const { user, logout, refreshSession } = useAuth()
  const navigate = useNavigate()

  const [liveProfile, setLiveProfile] = useState(null)
  const [liveOrg, setLiveOrg] = useState(null)
  const [approvedOrgs, setApprovedOrgs] = useState([])
  const [activeTab, setActiveTab] = useState('status') // 'status' | 'engineer_form' | 'org_form'
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [formSuccess, setFormSuccess] = useState('')

  // Resubmit / Additional document state
  const [additionalDocFile, setAdditionalDocFile] = useState(null)
  const [additionalDocType, setAdditionalDocType] = useState('supporting_document')
  const [additionalDocDesc, setAdditionalDocDesc] = useState('')
  const [isUploadingDoc, setIsUploadingDoc] = useState(false)

  // Engineer verification form state
  const [engForm, setEngForm] = useState({
    fullName: user?.displayName || '',
    phoneNumber: user?.phoneNumber || '',
    organizationId: '',
    branch: ENGINEERING_BRANCHES[0],
    qualification: QUALIFICATION_TYPES[0],
    collegeName: '',
    graduationYear: new Date().getFullYear(),
    designation: 'Electrical Engineer',
    employeeId: '',
    experienceYears: 0,
    licenceNumber: '',
  })
  const [engFiles, setEngFiles] = useState({})

  // Field Surveyor verification form state
  const [surveyorForm, setSurveyorForm] = useState({
    fullName: user?.displayName || '',
    organizationId: '',
    designation: 'Field Surveyor',
    employeeId: '',
    identityDocType: IDENTITY_DOCUMENT_TYPES[0],
    phoneNumber: user?.phoneNumber || '',
  })
  const [surveyorFiles, setSurveyorFiles] = useState({})

  // Organization verification form state
  const [orgForm, setOrgForm] = useState({
    organizationName: '',
    category: ORGANIZATION_CATEGORIES.ELECTRICITY_DEPARTMENT,
    registrationNumber: '',
    officialEmail: user?.email || '',
    contactPhone: '',
    officeAddress: '',
    state: '',
    district: '',
    authorizedRepresentativeName: user?.displayName || '',
    authorizedRepresentativeDesignation: 'Executive Engineer / Authorized Officer',
    representativeName: user?.displayName || '',
    representativeDesignation: 'Executive Engineer / Authorized Officer',
    employeeId: '',
  })
  const [orgFiles, setOrgFiles] = useState({})

  // Subscribe to live user profile
  useEffect(() => {
    if (!user?.uid || !database) return
    const userRef = child(ref(database), `users/${user.uid}`)
    const unsub = onValue(userRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val()
        setLiveProfile(val)

        // If active, redirect immediately to target workspace
        if (val.accountStatus === 'active') {
          const path = ROLE_WORKSPACE_PATHS[val.role]
          if (path) navigate(path, { replace: true })
        }
      }
    })
    return () => unsub()
  }, [user, navigate])

  // Load approved organizations
  useEffect(() => {
    getApprovedOrganizations()
      .then((orgs) => {
        setApprovedOrgs(orgs)
        if (orgs.length > 0) {
          setEngForm((prev) => (prev.organizationId ? prev : { ...prev, organizationId: orgs[0].id }))
          setSurveyorForm((prev) => (prev.organizationId ? prev : { ...prev, organizationId: orgs[0].id }))
        }
      })
      .catch((err) => console.warn('Could not fetch approved organizations:', err))
  }, [])

  // Subscribe to associated organization if present
  useEffect(() => {
    const orgId = liveProfile?.organizationId || liveProfile?.departmentId
    if (!orgId || !database) return
    const orgRef = child(ref(database), `departments/${orgId}`)
    const unsub = onValue(orgRef, (snap) => {
      if (snap.exists()) setLiveOrg(snap.val())
    })
    return () => unsub()
  }, [liveProfile])

  // Periodic or manual check
  const handleCheckStatus = async () => {
    setIsRefreshing(true)
    setFormError('')
    setFormSuccess('')
    try {
      const session = await refreshSession({ allowMissingProfile: true })
      const status = session?.claims?.accountStatus || liveProfile?.accountStatus
      const role = session?.claims?.role || liveProfile?.role

      if (status === 'active') {
        const dest = ROLE_WORKSPACE_PATHS[role]
        if (dest) {
          navigate(dest, { replace: true })
          return
        }
        navigate('/access-denied', { replace: true })
      } else if (status === 'rejected') {
        setFormError('Your verification request has been rejected. Please review the reason below.')
      } else if (status === 'suspended') {
        navigate('/access-denied', { replace: true })
      } else {
        setFormSuccess('Status refreshed: Your dossier is under administrative review.')
      }
    } catch (err) {
      setFormError(err?.message || 'Unable to refresh session.')
    } finally {
      setIsRefreshing(false)
    }
  }

  // Engineer verification submission
  const handleSubmitEngineerDossier = async (e) => {
    e.preventDefault()
    setFormError('')
    setFormSuccess('')

    if (!engForm.fullName.trim()) return setFormError('Enter your full legal name.')
    if (!engForm.collegeName.trim()) return setFormError('Enter your college or university name.')
    if (!engForm.organizationId) return setFormError('Select an approved electricity organization.')

    setIsSubmitting(true)
    try {
      // Process uploaded files into metadata descriptors
      const documentsList = Object.entries(engFiles).map(([docType, file]) => {
        const validated = validateVerificationFile(file)
        return {
          id: `DOC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          docType,
          name: validated.sanitizedFilename,
          mimeType: validated.mimeType,
          fileSize: validated.fileSize,
          uploadedAt: Date.now(),
          status: 'PENDING',
        }
      })

      await submitEngineerVerification(engForm, documentsList, user)
      setFormSuccess('Engineer qualification & employment verification dossier submitted successfully!')
      setActiveTab('status')
    } catch (err) {
      setFormError(err.message || 'Failed to submit verification dossier.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // Field Surveyor verification submission
  const handleSubmitSurveyorDossier = async (e) => {
    e.preventDefault()
    setFormError('')
    setFormSuccess('')

    if (!surveyorForm.fullName.trim()) return setFormError('Enter your full legal name.')
    if (!surveyorForm.organizationId) return setFormError('Select an approved electricity organization.')
    if (!surveyorFiles.employment_proof) return setFormError('Upload an employment proof document (e.g. appointment letter, badge, or employee ID).')
    if (!surveyorFiles.identity_proof) return setFormError('Upload an identity verification document.')

    setIsSubmitting(true)
    try {
      const documentsList = Object.entries(surveyorFiles).map(([docType, file]) => {
        const validated = validateVerificationFile(file)
        return {
          id: `DOC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          docType,
          name: validated.sanitizedFilename,
          mimeType: validated.mimeType,
          fileSize: validated.fileSize,
          uploadedAt: Date.now(),
          status: 'PENDING',
        }
      })

      await submitSurveyorVerification(surveyorForm, documentsList, user)
      setFormSuccess('Field Surveyor employment & identity verification dossier submitted successfully!')
      setActiveTab('status')
    } catch (err) {
      setFormError(err.message || 'Failed to submit Field Surveyor verification dossier.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // Organization verification submission
  const handleSubmitOrganizationDossier = async (e) => {
    e.preventDefault()
    setFormError('')
    setFormSuccess('')

    const repName = (orgForm.authorizedRepresentativeName || orgForm.representativeName || '').trim()
    const repDesig = (orgForm.authorizedRepresentativeDesignation || orgForm.representativeDesignation || '').trim()

    if (!orgForm.organizationName.trim()) return setFormError('Enter official organization name.')
    if (!orgForm.officeAddress.trim()) return setFormError('Enter official office address.')
    if (!orgForm.state.trim() || !orgForm.district.trim()) return setFormError('Enter state and district.')
    if (!repName || !repDesig) return setFormError('Authorized representative name and designation are required.')

    setIsSubmitting(true)
    try {
      const documentsList = Object.entries(orgFiles).map(([docType, file]) => {
        const validated = validateVerificationFile(file)
        return {
          id: `DOC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          docType,
          name: validated.sanitizedFilename,
          mimeType: validated.mimeType,
          fileSize: validated.fileSize,
          uploadedAt: Date.now(),
          status: 'PENDING',
        }
      })

      await submitOrganizationVerification(orgForm, documentsList, user)
      setFormSuccess('Organization verification dossier submitted successfully!')
      setActiveTab('status')
    } catch (err) {
      setFormError(err.message || 'Failed to submit organization dossier.')
    } finally {
      setIsSubmitting(false)
    }
  }

  // Additional document submission (e.g. when NEEDS_INFORMATION)
  const handleUploadAdditionalDoc = async (e) => {
    e.preventDefault()
    if (!additionalDocFile) return setFormError('Please select a file to upload.')
    setFormError('')
    setIsUploadingDoc(true)

    try {
      const validated = validateVerificationFile(additionalDocFile)
      const newDoc = {
        id: `DOC-SUPP-${Date.now()}`,
        docType: additionalDocType,
        name: validated.sanitizedFilename,
        description: additionalDocDesc.trim(),
        mimeType: validated.mimeType,
        fileSize: validated.fileSize,
        uploadedAt: Date.now(),
        status: 'PENDING',
      }

      // If user has verification dossier, append to user profile
      if (liveProfile?.verification) {
        const curDocs = Array.isArray(liveProfile.verification.documents) ? liveProfile.verification.documents : []
        const userRef = child(ref(database), `users/${user.uid}/verification`)
        await update(userRef, {
          documents: [...curDocs, newDoc],
          updatedAt: Date.now(),
        })
      }

      // If user is org representative, also append to department documents
      if (liveProfile?.organizationId) {
        const deptRef = child(ref(database), `departments/${liveProfile.organizationId}`)
        const snap = await get(deptRef)
        if (snap.exists()) {
          const curDocs = Array.isArray(snap.val().documents) ? snap.val().documents : []
          await update(deptRef, {
            documents: [...curDocs, newDoc],
            verificationStatus: ORGANIZATION_VERIFICATION_STATUS.PENDING_VERIFICATION,
            updatedAt: Date.now(),
          })
        }
      }

      setAdditionalDocFile(null)
      setAdditionalDocDesc('')
      setFormSuccess('Additional document uploaded and attached to your dossier.')
    } catch (err) {
      setFormError(err.message || 'Failed to attach additional document.')
    } finally {
      setIsUploadingDoc(false)
    }
  }

  const verification = liveProfile?.verification || null
  const hasSubmitted = Boolean(verification || (liveOrg && liveOrg.verificationStatus))
  const isOrgApplicant = Boolean(liveProfile?.intendedRole === 'department' || liveProfile?.organizationCategory || liveProfile?.role === 'department' || sessionStorage.getItem('infravolt-registration-type') === 'organization')
  const isSurveyorApplicant = Boolean(
    liveProfile?.intendedRole === 'field_surveyor' ||
    liveProfile?.intendedRole === 'surveyor' ||
    liveProfile?.role === 'field_surveyor' ||
    liveProfile?.role === 'surveyor' ||
    verification?.verificationType === 'field_surveyor' ||
    verification?.roleTrack === 'field-surveyor' ||
    sessionStorage.getItem('infravolt-registration-type') === 'field_surveyor' ||
    sessionStorage.getItem('infravolt-registration-type') === 'surveyor'
  )

  // Auto-fill and default tab based on user profile and intended role
  useEffect(() => {
    if (!liveProfile) return
    const isOrg = liveProfile.intendedRole === 'department'
      || liveProfile.organizationCategory
      || liveProfile.role === 'department'
      || sessionStorage.getItem('infravolt-registration-type') === 'organization'
    const isSurveyor = liveProfile.intendedRole === 'field_surveyor'
      || liveProfile.intendedRole === 'surveyor'
      || liveProfile.role === 'field_surveyor'
      || liveProfile.role === 'surveyor'
      || sessionStorage.getItem('infravolt-registration-type') === 'field_surveyor'
      || sessionStorage.getItem('infravolt-registration-type') === 'surveyor'

    if (isOrg) {
      const repName = liveProfile.authorizedRepresentativeName || liveProfile.representativeName || liveProfile.name || user?.displayName || ''
      const repDesig = liveProfile.authorizedRepresentativeDesignation || liveProfile.representativeDesignation || liveProfile.designation || 'Executive Engineer / Authorized Officer'
      const timer = setTimeout(() => {
        setOrgForm((prev) => ({
          ...prev,
          organizationName: prev.organizationName || liveProfile.organizationName || sessionStorage.getItem('infravolt-organization-name') || '',
          category: prev.category || liveProfile.organizationCategory || ORGANIZATION_CATEGORIES.ELECTRICITY_DEPARTMENT,
          state: prev.state || liveProfile.state || sessionStorage.getItem('infravolt-state') || '',
          district: prev.district || liveProfile.district || sessionStorage.getItem('infravolt-district') || '',
          contactPhone: prev.contactPhone || liveProfile.phoneNumber || sessionStorage.getItem('infravolt-phone-number') || '',
          authorizedRepresentativeName: prev.authorizedRepresentativeName || repName,
          authorizedRepresentativeDesignation: prev.authorizedRepresentativeDesignation || repDesig,
          representativeName: prev.representativeName || repName,
          representativeDesignation: prev.representativeDesignation || repDesig,
        }))
      }, 0)
      return () => clearTimeout(timer)
    }

    if (isSurveyor) {
      const surveyorName = liveProfile.fullName || liveProfile.name || user?.displayName || ''
      const surveyorDesig = liveProfile.designation || 'Field Surveyor'
      const timer = setTimeout(() => {
        setSurveyorForm((prev) => ({
          ...prev,
          fullName: prev.fullName || surveyorName,
          designation: prev.designation || surveyorDesig,
          employeeId: prev.employeeId || liveProfile.employeeId || '',
          phoneNumber: prev.phoneNumber || liveProfile.phoneNumber || '',
        }))
      }, 0)
      return () => clearTimeout(timer)
    }
  }, [liveProfile, user])

  useEffect(() => {
    if (!hasSubmitted && liveProfile) {
      const isOrg = liveProfile.intendedRole === 'department'
        || liveProfile.organizationCategory
        || liveProfile.role === 'department'
        || sessionStorage.getItem('infravolt-registration-type') === 'organization'
      const isSurveyor = liveProfile.intendedRole === 'field_surveyor'
        || liveProfile.intendedRole === 'surveyor'
        || liveProfile.role === 'field_surveyor'
        || liveProfile.role === 'surveyor'
        || sessionStorage.getItem('infravolt-registration-type') === 'field_surveyor'
        || sessionStorage.getItem('infravolt-registration-type') === 'surveyor'
      const timer = setTimeout(() => {
        setActiveTab(isOrg ? 'org_form' : isSurveyor ? 'surveyor_form' : 'engineer_form')
      }, 0)
      return () => clearTimeout(timer)
    }
  }, [hasSubmitted, liveProfile])
  const isRejected = liveProfile?.accountStatus === 'rejected' || liveOrg?.verificationStatus === 'REJECTED'
  const needsInfo = verification?.identityStatus === 'NEEDS_INFORMATION'
    || verification?.qualificationStatus === 'NEEDS_INFORMATION'
    || verification?.employmentStatus === 'NEEDS_INFORMATION'
    || liveOrg?.verificationStatus === 'NEEDS_INFORMATION'

  const rejectionReason = liveProfile?.decisionNotes || liveProfile?.rejectionReason || verification?.rejectionReason || liveOrg?.rejectionReason

  const getStatusBadge = (status) => {
    const s = String(status || '').toUpperCase()
    if (s === 'VERIFIED' || s === 'APPROVED' || s === 'ACTIVE') {
      return <span style={{ color: '#16a34a', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}><CheckCircle2 size={15} /> Verified</span>
    }
    if (s === 'REJECTED') {
      return <span style={{ color: '#dc2626', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}><AlertCircle size={15} /> Rejected</span>
    }
    if (s === 'NEEDS_INFORMATION') {
      return <span style={{ color: '#d97706', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}><AlertTriangle size={15} /> Needs Information</span>
    }
    if (s === 'UNDER_REVIEW') {
      return <span style={{ color: '#2563eb', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Clock size={15} /> Under Review</span>
    }
    return <span style={{ color: '#6e766f', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Clock size={15} /> Pending Verification</span>
  }

  return (
    <main className="login-page" style={{ padding: '32px 16px' }}>
      <div style={{ maxWidth: '880px', width: '100%', margin: '0 auto', background: 'var(--app-surface, #fff)', border: '1px solid var(--app-border, #e5e5de)', borderRadius: '14px', boxShadow: '0 8px 30px rgba(0,0,0,0.06)', overflow: 'hidden' }}>

        {/* Header Bar */}
        <header style={{ padding: '24px 32px', borderBottom: '1px solid var(--app-border, #e5e5de)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--app-subtle, #f1f1ea)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <img src="/infravolt-logo.png" alt="INFraVolt" style={{ height: '36px', width: 'auto' }} />
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: 'var(--theme-forest, #29483b)' }}>Verification & Credentialing Console</h2>
              <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--app-muted, #6e766f)' }}>Multi-Axis Identity, Engineering & Organization Verification</p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <ThemeToggle />
            <button type="button" onClick={() => logout().then(() => navigate('/login'))} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', border: '1px solid var(--app-border)', borderRadius: '6px', background: 'transparent', fontSize: '13px', cursor: 'pointer' }}>
              <LogOut size={15} /> Sign Out
            </button>
          </div>
        </header>

        {/* Content Body */}
        <div style={{ padding: '32px' }}>

          {/* Status Alerts */}
          {formError && (
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', padding: '14px 18px', borderRadius: '8px', marginBottom: '20px', display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
              <AlertCircle size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <b style={{ display: 'block', fontSize: '14px' }}>Attention Required</b>
                <span style={{ fontSize: '13.5px' }}>{formError}</span>
              </div>
            </div>
          )}

          {formSuccess && (
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', padding: '14px 18px', borderRadius: '8px', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '12px' }}>
              <CheckCircle2 size={20} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: '13.5px' }}>{formSuccess}</span>
            </div>
          )}

          {isRejected && rejectionReason && (
            <div style={{ background: '#fef2f2', border: '1px solid #ef4444', color: '#7f1d1d', padding: '16px 20px', borderRadius: '8px', marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <ShieldAlert size={18} color="#dc2626" />
                <strong style={{ fontSize: '15px' }}>Reason for Decision:</strong>
              </div>
              <p style={{ margin: 0, fontSize: '14px', lineHeight: 1.5 }}>{rejectionReason}</p>
            </div>
          )}

          {needsInfo && (
            <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', padding: '16px 20px', borderRadius: '8px', marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <AlertTriangle size={18} color="#d97706" />
                <strong style={{ fontSize: '15px' }}>Additional Information / Documents Required:</strong>
              </div>
              <p style={{ margin: '0 0 12px', fontSize: '14px' }}>
                {liveProfile?.verification?.internalNotes || liveOrg?.requestNotes || 'The administration team has requested additional proof. Please submit the requested document below.'}
              </p>
            </div>
          )}

          {/* Dossier Submitted View */}
          {hasSubmitted && activeTab === 'status' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '20px', color: 'var(--app-heading, #29483b)' }}>Verification Status Dossier</h3>
                  <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: 'var(--app-muted, #6e766f)' }}>
                    Application ID: <code>{user?.uid?.slice(0, 10)}</code> · Submitted for review
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCheckStatus}
                  disabled={isRefreshing}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 18px', background: 'var(--theme-forest, #29483b)', color: '#fff', border: 0, borderRadius: '8px', fontWeight: 600, fontSize: '13.5px', cursor: 'pointer' }}
                >
                  <RefreshCw size={16} className={isRefreshing ? 'spin' : ''} />
                  {isRefreshing ? 'Checking…' : 'Check Approval Status'}
                </button>
              </div>

              {/* Status Metric Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '32px' }}>
                {/* 1. Identity */}
                <div style={{ padding: '18px', border: '1px solid var(--app-border)', borderRadius: '10px', background: 'var(--app-surface)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <UserCheck size={18} color="var(--theme-forest)" />
                    <span style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--app-muted)' }}>1. Identity</span>
                  </div>
                  <div>{getStatusBadge(verification?.identityStatus || (liveProfile?.accountStatus === 'active' ? 'VERIFIED' : 'PENDING'))}</div>
                </div>

                {/* 2. Qualification (Engineers) */}
                {!isOrgApplicant && !isSurveyorApplicant && (
                  <div style={{ padding: '18px', border: '1px solid var(--app-border)', borderRadius: '10px', background: 'var(--app-surface)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                      <HardHat size={18} color="var(--theme-forest)" />
                      <span style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--app-muted)' }}>2. Engineering Degree</span>
                    </div>
                    <div>{getStatusBadge(verification?.qualificationStatus || (liveProfile?.accountStatus === 'active' ? 'VERIFIED' : 'PENDING'))}</div>
                  </div>
                )}

                {/* 3. Employment / Organization Link */}
                <div style={{ padding: '18px', border: '1px solid var(--app-border)', borderRadius: '10px', background: 'var(--app-surface)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <FileCheck2 size={18} color="var(--theme-forest)" />
                    <span style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--app-muted)' }}>3. Employment Proof</span>
                  </div>
                  <div>{getStatusBadge(verification?.employmentStatus || (liveProfile?.accountStatus === 'active' ? 'VERIFIED' : 'PENDING'))}</div>
                </div>

                {/* 4. Organization Approval */}
                <div style={{ padding: '18px', border: '1px solid var(--app-border)', borderRadius: '10px', background: 'var(--app-surface)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <Building2 size={18} color="var(--theme-forest)" />
                    <span style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--app-muted)' }}>4. Organization Approval</span>
                  </div>
                  <div>{getStatusBadge(liveOrg?.verificationStatus || (liveProfile?.organizationId ? 'APPROVED' : 'PENDING_VERIFICATION'))}</div>
                </div>
              </div>

              {/* Submitted Information Summary */}
              <div style={{ border: '1px solid var(--app-border)', borderRadius: '10px', padding: '24px', marginBottom: '28px', background: 'var(--app-subtle)' }}>
                <h4 style={{ margin: '0 0 16px', fontSize: '15px', color: 'var(--app-heading)' }}>Submitted Verification Particulars</h4>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', fontSize: '13.5px' }}>
                  <div>
                    <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Applicant Name</span>
                    <strong>{liveProfile?.fullName || liveProfile?.name || user?.displayName || '—'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Official Email</span>
                    <strong>{user?.email || '—'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Role Track</span>
                    <strong>{isSurveyorApplicant ? 'Field Surveyor' : isOrgApplicant ? 'Electricity Organization' : 'Electrical Engineer'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Official Designation</span>
                    <strong>{verification?.designation || liveProfile?.designation || (isSurveyorApplicant ? 'Field Surveyor' : 'Electrical Engineer')}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Associated Organization</span>
                    <strong>{liveOrg?.name || liveProfile?.organizationName || liveProfile?.department || 'Pending selection'}</strong>
                  </div>
                  {verification?.identityDocType && (
                    <div>
                      <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Identity Document Type</span>
                      <strong>{verification.identityDocType}</strong>
                    </div>
                  )}
                  {verification?.qualification && (
                    <div>
                      <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Degree / Qualification</span>
                      <strong>{verification.qualification} ({verification.branch})</strong>
                    </div>
                  )}
                  {verification?.collegeName && (
                    <div>
                      <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>University / College</span>
                      <strong>{verification.collegeName} (Graduated {verification.graduationYear})</strong>
                    </div>
                  )}
                  {verification?.employeeId && (
                    <div>
                      <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '12px' }}>Employee / Badge ID</span>
                      <strong>{verification.employeeId}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* Submitted Documents List */}
              <div style={{ marginBottom: '28px' }}>
                <h4 style={{ margin: '0 0 12px', fontSize: '15px', color: 'var(--app-heading)' }}>Uploaded Supporting Evidence</h4>
                {((verification?.documents?.length || 0) + (liveOrg?.documents?.length || 0)) === 0 ? (
                  <p style={{ fontSize: '13.5px', color: 'var(--app-muted)' }}>No document files attached yet.</p>
                ) : (
                  <div style={{ display: 'grid', gap: '10px' }}>
                    {[...(verification?.documents || []), ...(liveOrg?.documents || [])].map((doc, idx) => (
                      <div key={doc.id || idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', border: '1px solid var(--app-border)', borderRadius: '8px', background: 'var(--app-surface)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <FileText size={18} color="var(--theme-forest)" />
                          <div>
                            <strong style={{ fontSize: '13.5px', display: 'block' }}>{doc.name || 'Document File'}</strong>
                            <span style={{ fontSize: '12px', color: 'var(--app-muted)' }}>{doc.docType || 'Verification Evidence'} · {(doc.fileSize / 1024).toFixed(0)} KB</span>
                          </div>
                        </div>
                        <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--theme-forest)' }}>Submitted</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Resubmit / Upload Additional Document Box */}
              {(needsInfo || isRejected) && (
                <form onSubmit={handleUploadAdditionalDoc} style={{ border: '2px dashed var(--app-border)', borderRadius: '10px', padding: '24px', background: 'var(--app-surface)' }}>
                  <h4 style={{ margin: '0 0 8px', fontSize: '15px', color: 'var(--app-heading)' }}>Submit Additional Evidence / Corrected Document</h4>
                  <p style={{ margin: '0 0 16px', fontSize: '13px', color: 'var(--app-muted)' }}>Supported: PDF, JPG, PNG, WEBP up to 15MB.</p>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '16px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Document Category</label>
                      <select
                        value={additionalDocType}
                        onChange={(e) => setAdditionalDocType(e.target.value)}
                        style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '13.5px' }}
                      >
                        <option value="degree_certificate">Degree / Qualification Certificate</option>
                        <option value="academic_marksheets">Academic Mark Sheets</option>
                        <option value="employment_evidence">Employment Evidence / Appointment Letter</option>
                        <option value="identity_proof">Government-Issued ID Proof</option>
                        <option value="authorization_letter">Authorization Letter</option>
                        <option value="establishment_proof">Establishment Proof</option>
                        <option value="supporting_document">Other Supporting Document</option>
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Select File</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp"
                        onChange={(e) => setAdditionalDocFile(e.target.files[0])}
                        style={{ width: '100%', fontSize: '13px' }}
                      />
                    </div>
                  </div>

                  <div style={{ marginBottom: '16px' }}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Clarification Remarks (Optional)</label>
                    <input
                      type="text"
                      placeholder="Notes regarding this upload..."
                      value={additionalDocDesc}
                      onChange={(e) => setAdditionalDocDesc(e.target.value)}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '13.5px' }}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isUploadingDoc || !additionalDocFile}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 20px', background: 'var(--theme-forest)', color: '#fff', border: 0, borderRadius: '8px', fontWeight: 600, fontSize: '13.5px', cursor: 'pointer' }}
                  >
                    <Upload size={16} />
                    {isUploadingDoc ? 'Uploading…' : 'Attach & Submit to Super Admin'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Form Tabs when Dossier Not Yet Submitted */}
          {!hasSubmitted && (
            <div>
              <div style={{ textAlign: 'center', marginBottom: '28px' }}>
                <ShieldCheck size={40} color="var(--theme-forest, #29483b)" style={{ margin: '0 auto 12px' }} />
                <h3 style={{ margin: '0 0 6px', fontSize: '22px', color: 'var(--app-heading)' }}>Complete Your Professional Verification</h3>
                <p style={{ margin: 0, fontSize: '14px', color: 'var(--app-muted)' }}>
                  INFraVolt enforces rigorous credential and organization verification before granting access to electrical infrastructure controls.
                </p>
              </div>

              {/* Path Switcher */}
              <div style={{ display: 'flex', gap: '12px', marginBottom: '28px', borderBottom: '1px solid var(--app-border)', paddingBottom: '16px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('engineer_form')}
                  style={{ flex: 1, minWidth: '220px', padding: '12px', borderRadius: '8px', border: activeTab === 'engineer_form' ? '2px solid var(--theme-forest)' : '1px solid var(--app-border)', background: activeTab === 'engineer_form' ? 'var(--app-subtle)' : '#fff', fontWeight: 600, cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: '12px' }}
                >
                  <HardHat size={22} color="var(--theme-forest)" />
                  <div>
                    <div style={{ fontSize: '14px' }}>Engineer Verification</div>
                    <small style={{ color: 'var(--app-muted)', fontSize: '12px' }}>Verify engineering degree & department employment</small>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('org_form')}
                  style={{ flex: 1, minWidth: '220px', padding: '12px', borderRadius: '8px', border: activeTab === 'org_form' ? '2px solid var(--theme-forest)' : '1px solid var(--app-border)', background: activeTab === 'org_form' ? 'var(--app-subtle)' : '#fff', fontWeight: 600, cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: '12px' }}
                >
                  <Building2 size={22} color="var(--theme-forest)" />
                  <div>
                    <div style={{ fontSize: '14px' }}>Organization / Department Verification</div>
                    <small style={{ color: 'var(--app-muted)', fontSize: '12px' }}>Register an authorized electricity utility</small>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('surveyor_form')}
                  style={{ flex: 1, minWidth: '220px', padding: '12px', borderRadius: '8px', border: activeTab === 'surveyor_form' ? '2px solid var(--theme-forest)' : '1px solid var(--app-border)', background: activeTab === 'surveyor_form' ? 'var(--app-subtle)' : '#fff', fontWeight: 600, cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: '12px' }}
                >
                  <ClipboardCheck size={22} color="var(--theme-forest)" />
                  <div>
                    <div style={{ fontSize: '14px' }}>Field Surveyor Verification</div>
                    <small style={{ color: 'var(--app-muted)', fontSize: '12px' }}>Verify identity & organization employment</small>
                  </div>
                </button>
              </div>

              {/* Engineer Form */}
              {activeTab === 'engineer_form' && (
                <form onSubmit={handleSubmitEngineerDossier}>
                  <h4 style={{ margin: '0 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Step 1: Organization Association & Employment</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Selected Approved Organization *</label>
                      <select
                        value={engForm.organizationId}
                        onChange={(e) => setEngForm({ ...engForm, organizationId: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      >
                        {approvedOrgs.length === 0 ? (
                          <option value="">No approved organizations found (Contact Admin)</option>
                        ) : (
                          approvedOrgs.map((org) => (
                            <option key={org.id} value={org.id}>
                              {org.name || org.departmentName} ({org.region || 'Active'})
                            </option>
                          ))
                        )}
                      </select>
                      <small style={{ color: 'var(--app-muted)', display: 'block', marginTop: '4px', fontSize: '11.5px' }}>
                        Engineers may only associate with verified, approved electricity organizations.
                      </small>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Official Designation *</label>
                      <input
                        type="text"
                        value={engForm.designation}
                        onChange={(e) => setEngForm({ ...engForm, designation: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Employee ID / Badge No.</label>
                      <input
                        type="text"
                        placeholder="e.g. EMP-9921"
                        value={engForm.employeeId}
                        onChange={(e) => setEngForm({ ...engForm, employeeId: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>
                  </div>

                  <h4 style={{ margin: '24px 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Step 2: Engineering Qualifications</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Engineering Branch *</label>
                      <select
                        value={engForm.branch}
                        onChange={(e) => setEngForm({ ...engForm, branch: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      >
                        {ENGINEERING_BRANCHES.map((b) => <option key={b}>{b}</option>)}
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Qualification *</label>
                      <select
                        value={engForm.qualification}
                        onChange={(e) => setEngForm({ ...engForm, qualification: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      >
                        {QUALIFICATION_TYPES.map((q) => <option key={q}>{q}</option>)}
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>College / University Name *</label>
                      <input
                        type="text"
                        placeholder="e.g. Pune Institute of Engineering"
                        value={engForm.collegeName}
                        onChange={(e) => setEngForm({ ...engForm, collegeName: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Graduation Year *</label>
                      <input
                        type="number"
                        min="1960"
                        max="2030"
                        value={engForm.graduationYear}
                        onChange={(e) => setEngForm({ ...engForm, graduationYear: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Years of Experience</label>
                      <input
                        type="number"
                        min="0"
                        max="50"
                        value={engForm.experienceYears}
                        onChange={(e) => setEngForm({ ...engForm, experienceYears: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Chartered / Licence No. (Optional)</label>
                      <input
                        type="text"
                        placeholder="e.g. IEI / CEA Licence"
                        value={engForm.licenceNumber}
                        onChange={(e) => setEngForm({ ...engForm, licenceNumber: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>
                  </div>

                  <h4 style={{ margin: '24px 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Step 3: Verification Documents</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '28px' }}>
                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Degree Certificate (PDF/Image)</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setEngFiles({ ...engFiles, degree_certificate: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Academic Mark Sheets</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setEngFiles({ ...engFiles, academic_marksheets: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Government ID Proof</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setEngFiles({ ...engFiles, identity_proof: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Employment ID / Offer Letter</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setEngFiles({ ...engFiles, employment_evidence: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    style={{ padding: '12px 28px', background: 'var(--theme-forest)', color: '#fff', border: 0, borderRadius: '8px', fontSize: '14px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    {isSubmitting ? 'Submitting Dossier…' : 'Submit Engineering Verification Dossier'}
                  </button>
                </form>
              )}

              {/* Organization Form */}
              {activeTab === 'org_form' && (
                <form onSubmit={handleSubmitOrganizationDossier}>
                  <h4 style={{ margin: '0 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Organization Particulars</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Organization Name *</label>
                      <input
                        type="text"
                        placeholder="e.g. Maharashtra State Electricity Distribution"
                        value={orgForm.organizationName}
                        onChange={(e) => setOrgForm({ ...orgForm, organizationName: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Organization Category *</label>
                      <select
                        value={orgForm.category}
                        onChange={(e) => setOrgForm({ ...orgForm, category: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      >
                        <option value={ORGANIZATION_CATEGORIES.ELECTRICITY_DEPARTMENT}>Government / Public Electricity Department</option>
                        <option value={ORGANIZATION_CATEGORIES.PRIVATE_ORGANIZATION}>Private Electricity Company / Organization</option>
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Registration / CIN Number</label>
                      <input
                        type="text"
                        placeholder="e.g. U40108MH2005SGC153645"
                        value={orgForm.registrationNumber}
                        onChange={(e) => setOrgForm({ ...orgForm, registrationNumber: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Official Contact Number *</label>
                      <input
                        type="text"
                        placeholder="+91 20 2561 2000"
                        value={orgForm.contactPhone}
                        onChange={(e) => setOrgForm({ ...orgForm, contactPhone: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Office Address *</label>
                      <input
                        type="text"
                        placeholder="Prakashgad, Bandra East"
                        value={orgForm.officeAddress}
                        onChange={(e) => setOrgForm({ ...orgForm, officeAddress: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>State *</label>
                      <input
                        type="text"
                        placeholder="e.g. Maharashtra"
                        value={orgForm.state}
                        onChange={(e) => setOrgForm({ ...orgForm, state: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>District *</label>
                      <input
                        type="text"
                        placeholder="e.g. Pune"
                        value={orgForm.district}
                        onChange={(e) => setOrgForm({ ...orgForm, district: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Authorized Representative Name *</label>
                      <input
                        type="text"
                        placeholder="e.g. Rajesh Sharma"
                        value={orgForm.authorizedRepresentativeName || orgForm.representativeName || ''}
                        onChange={(e) => setOrgForm({ ...orgForm, authorizedRepresentativeName: e.target.value, representativeName: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Authorized Representative Designation *</label>
                      <input
                        type="text"
                        placeholder="e.g. Executive Engineer / Authorized Officer"
                        value={orgForm.authorizedRepresentativeDesignation || orgForm.representativeDesignation || ''}
                        onChange={(e) => setOrgForm({ ...orgForm, authorizedRepresentativeDesignation: e.target.value, representativeDesignation: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>
                  </div>

                  <h4 style={{ margin: '24px 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Official Supporting Documents</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '28px' }}>
                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Establishment / Incorporation Proof</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setOrgFiles({ ...orgFiles, establishment_proof: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Authorization Letter for Officer</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setOrgFiles({ ...orgFiles, authorization_letter: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Officer Official Identity Card</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={(e) => setOrgFiles({ ...orgFiles, employee_id_card: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    style={{ padding: '12px 28px', background: 'var(--theme-forest)', color: '#fff', border: 0, borderRadius: '8px', fontSize: '14px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    {isSubmitting ? 'Submitting Organization…' : 'Submit Organization Verification'}
                  </button>
                </form>
              )}

              {/* Field Surveyor Form */}
              {activeTab === 'surveyor_form' && (
                <form onSubmit={handleSubmitSurveyorDossier}>
                  {/* Step 1: Organization Association & Employment */}
                  <h4 style={{ margin: '0 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Step 1: Organization Association & Employment</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Selected Approved Organization *</label>
                      <select
                        value={surveyorForm.organizationId}
                        onChange={(e) => setSurveyorForm({ ...surveyorForm, organizationId: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      >
                        {approvedOrgs.length === 0 ? (
                          <option value="">No approved organizations found (Contact Admin)</option>
                        ) : (
                          approvedOrgs.map((org) => (
                            <option key={org.id} value={org.id}>
                              {org.name || org.departmentName} ({org.region || 'Active'})
                            </option>
                          ))
                        )}
                      </select>
                      <small style={{ color: 'var(--app-muted)', display: 'block', marginTop: '4px', fontSize: '11.5px' }}>
                        Field Surveyors may only associate with verified, approved electricity organizations.
                      </small>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Official Designation *</label>
                      <input
                        type="text"
                        value={surveyorForm.designation}
                        onChange={(e) => setSurveyorForm({ ...surveyorForm, designation: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Employee ID / Badge Number</label>
                      <input
                        type="text"
                        placeholder="e.g. SRV-9012"
                        value={surveyorForm.employeeId}
                        onChange={(e) => setSurveyorForm({ ...surveyorForm, employeeId: e.target.value })}
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Employment Proof Document *</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp"
                        required
                        onChange={(e) => setSurveyorFiles({ ...surveyorFiles, employment_proof: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                      <small style={{ color: 'var(--app-muted)', display: 'block', marginTop: '4px', fontSize: '11.5px' }}>
                        Appointment letter, official ID card, or badge verification (PDF/Image, max 15MB).
                      </small>
                    </div>
                  </div>

                  {/* Step 2: Identity Verification */}
                  <h4 style={{ margin: '24px 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Step 2: Identity Verification</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Full Name *</label>
                      <input
                        type="text"
                        placeholder="e.g. Rajesh Patil"
                        value={surveyorForm.fullName}
                        onChange={(e) => setSurveyorForm({ ...surveyorForm, fullName: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Identity Document Type *</label>
                      <select
                        value={surveyorForm.identityDocType}
                        onChange={(e) => setSurveyorForm({ ...surveyorForm, identityDocType: e.target.value })}
                        required
                        style={{ width: '100%', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--app-border)', fontSize: '14px' }}
                      >
                        {IDENTITY_DOCUMENT_TYPES.map((type) => (
                          <option key={type} value={type}>{type}</option>
                        ))}
                      </select>
                    </div>

                    <div style={{ padding: '14px', border: '1px solid var(--app-border)', borderRadius: '8px' }}>
                      <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Identity Document Upload *</label>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp"
                        required
                        onChange={(e) => setSurveyorFiles({ ...surveyorFiles, identity_proof: e.target.files[0] })}
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                      <small style={{ color: 'var(--app-muted)', display: 'block', marginTop: '4px', fontSize: '11.5px' }}>
                        Government-issued photo identification (PDF/Image, max 15MB).
                      </small>
                    </div>
                  </div>

                  {/* Step 3: Submission & Summary */}
                  <h4 style={{ margin: '24px 0 16px', fontSize: '16px', color: 'var(--app-heading)' }}>Step 3: Verification Summary & Submission</h4>
                  <div style={{ border: '1px solid var(--app-border)', borderRadius: '10px', padding: '20px', marginBottom: '24px', background: 'var(--app-subtle)' }}>
                    <h5 style={{ margin: '0 0 12px', fontSize: '14px', color: 'var(--app-heading)' }}>Application Particulars Summary</h5>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', fontSize: '13px' }}>
                      <div>
                        <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '11.5px' }}>Applicant Legal Name</span>
                        <strong>{surveyorForm.fullName || '—'}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '11.5px' }}>Official Designation</span>
                        <strong>{surveyorForm.designation || 'Field Surveyor'}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '11.5px' }}>Associated Electricity Organization</span>
                        <strong>
                          {approvedOrgs.find((o) => o.id === surveyorForm.organizationId)?.name || 'Please select an organization'}
                        </strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '11.5px' }}>Employee ID / Badge Number</span>
                        <strong>{surveyorForm.employeeId || 'Not provided'}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '11.5px' }}>Identity Document Type</span>
                        <strong>{surveyorForm.identityDocType}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--app-muted)', display: 'block', fontSize: '11.5px' }}>Attached Supporting Documents</span>
                        <strong>
                          {[
                            surveyorFiles.employment_proof ? `Employment Proof (${surveyorFiles.employment_proof.name})` : null,
                            surveyorFiles.identity_proof ? `Identity Proof (${surveyorFiles.identity_proof.name})` : null,
                          ].filter(Boolean).join(', ') || 'No files selected yet'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    style={{ padding: '12px 28px', background: 'var(--theme-forest)', color: '#fff', border: 0, borderRadius: '8px', fontSize: '14px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    {isSubmitting ? 'Submitting Dossier…' : 'Submit Field Surveyor Verification Dossier'}
                  </button>
                </form>
              )}
            </div>
          )}

        </div>

      </div>
    </main>
  )
}

export default PendingVerification
