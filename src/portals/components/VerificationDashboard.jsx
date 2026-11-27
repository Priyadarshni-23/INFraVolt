import { useState, useEffect, useMemo } from 'react'
import {
  Building2,
  GraduationCap,
  Briefcase,
  History,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Search,
  Eye,
  Download,
  ShieldCheck,
  FileText,
  AlertTriangle,
  X,
} from 'lucide-react'
import {
  VERIFICATION_STATUS,
  reviewOrganizationVerification,
  reviewEngineerVerification,
  subscribeVerificationAuditLogs,
  isPendingStatus,
  isVerifiedStatus,
  resolveEngineerOrganization,
} from '../../services/firebase/verificationService.js'
import {
  suspendUserProfile,
  reactivateUserProfile,
} from '../../services/firebase/profileService.js'

export default function VerificationDashboard({
  users = [],
  departments = [],
  currentUser,
  onRefresh,
}) {
  const [activeTab, setActiveTab] = useState('organizations') // 'organizations' | 'qualifications' | 'employment' | 'history'
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [categoryFilter, setCategoryFilter] = useState('ALL')
  const [selectedEntity, setSelectedEntity] = useState(null) // Entity currently inspected in dossier
  const [dossierType, setDossierType] = useState(null) // 'org' | 'qualification' | 'employment'
  const [auditLogs, setAuditLogs] = useState([])
  const [auditLoading, setAuditLoading] = useState(true)

  // Review action modal state
  const [reviewAction, setReviewAction] = useState(null) // 'approve' | 'reject' | 'request_info' | 'suspend'
  const [reviewReason, setReviewReason] = useState('')
  const [internalNotes, setInternalNotes] = useState('')
  const [isSubmittingReview, setIsSubmittingReview] = useState(false)
  const [actionError, setActionError] = useState('')
  const [actionSuccess, setActionSuccess] = useState('')

  // Document preview state
  const [previewDoc, setPreviewDoc] = useState(null)

  // Verification Checklist State (tracks check items for current dossier)
  const [checklist, setChecklist] = useState({})

  // Subscribe to live audit logs
  useEffect(() => {
    const unsubscribe = subscribeVerificationAuditLogs(
      (logs) => {
        setAuditLogs(logs || [])
        setAuditLoading(false)
      },
      (err) => {
        console.warn('[VerificationDashboard] Audit logs subscription error:', err)
        setAuditLoading(false)
      },
    )
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [])

  const openDossier = (entity, type) => {
    setSelectedEntity(entity)
    setDossierType(type)
    setChecklist({})
    setReviewReason('')
    setInternalNotes('')
    setActionError('')
    setActionSuccess('')
    setReviewAction(null)
  }

  // Count pending items for tabs
  const pendingOrgCount = useMemo(() => {
    return departments.filter((d) => {
      const status = d.verificationStatus || d.status || 'PENDING'
      return isPendingStatus(status)
    }).length
  }, [departments])

  const pendingQualCount = useMemo(() => {
    return users.filter((u) => {
      const v = u.verification || {}
      const qual = v.qualificationStatus || (u.qualification ? VERIFICATION_STATUS.PENDING : null)
      return isPendingStatus(qual)
    }).length
  }, [users])

  const pendingEmpCount = useMemo(() => {
    return users.filter((u) => {
      const v = u.verification || {}
      const emp = v.employmentStatus || (u.organizationId || u.departmentId ? VERIFICATION_STATUS.PENDING : null)
      return isPendingStatus(emp)
    }).length
  }, [users])

  // Filtered lists
  const filteredOrganizations = useMemo(() => {
    return departments.filter((dept) => {
      const status = dept.verificationStatus || dept.status || 'PENDING'
      const matchesSearch =
        !searchQuery ||
        (dept.name && dept.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (dept.registrationNumber && dept.registrationNumber.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (dept.state && dept.state.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (dept.authorizedRepresentativeName && dept.authorizedRepresentativeName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (dept.representative?.name && dept.representative.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (dept.representativeName && dept.representativeName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (dept.admin && dept.admin.toLowerCase().includes(searchQuery.toLowerCase()))

      const matchesStatus =
        statusFilter === 'ALL' ||
        status === statusFilter ||
        (statusFilter === 'PENDING' && isPendingStatus(status)) ||
        (statusFilter === 'APPROVED' && isVerifiedStatus(status)) ||
        (statusFilter === 'SUSPENDED' && ['SUSPENDED', 'Suspended'].includes(status))

      const matchesCategory =
        categoryFilter === 'ALL' ||
        dept.category === categoryFilter ||
        (categoryFilter === 'GOVERNMENT' && (!dept.category || dept.category === 'GOVERNMENT' || dept.category === 'electricity_department')) ||
        (categoryFilter === 'PRIVATE_UTILITY' && (dept.category === 'PRIVATE_UTILITY' || dept.category === 'private_organization'))

      return matchesSearch && matchesStatus && matchesCategory
    })
  }, [departments, searchQuery, statusFilter, categoryFilter])

  const filteredQualifications = useMemo(() => {
    return users.filter((u) => {
      const v = u.verification || {}
      const qualStatus = v.qualificationStatus || (u.qualification ? VERIFICATION_STATUS.PENDING : VERIFICATION_STATUS.NOT_SUBMITTED)
      const matchesSearch =
        !searchQuery ||
        (u.name && u.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.fullName && u.fullName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.email && u.email.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.degree && v.degree.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.qualification && v.qualification.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.branch && v.branch.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.institution && v.institution.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.collegeName && v.collegeName.toLowerCase().includes(searchQuery.toLowerCase()))

      const matchesStatus =
        statusFilter === 'ALL' ||
        qualStatus === statusFilter ||
        (statusFilter === 'PENDING' && isPendingStatus(qualStatus)) ||
        (statusFilter === 'APPROVED' && isVerifiedStatus(qualStatus)) ||
        (statusFilter === 'REJECTED' && String(qualStatus).toUpperCase() === 'REJECTED') ||
        (statusFilter === 'NEEDS_INFORMATION' && String(qualStatus).toUpperCase() === 'NEEDS_INFORMATION')

      return matchesSearch && matchesStatus
    })
  }, [users, searchQuery, statusFilter])

  const filteredEmployment = useMemo(() => {
    return users.filter((u) => {
      const v = u.verification || {}
      const empStatus = v.employmentStatus || (u.organizationId || u.departmentId ? VERIFICATION_STATUS.PENDING : VERIFICATION_STATUS.NOT_SUBMITTED)
      const matchesSearch =
        !searchQuery ||
        (u.name && u.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.fullName && u.fullName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.email && u.email.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.organizationName && v.organizationName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.organizationName && u.organizationName.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.department && u.department.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.designation && v.designation.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.employeeId && v.employeeId.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.roleTrack && v.roleTrack.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (v.verificationType && v.verificationType.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.intendedRole && u.intendedRole.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (u.role && u.role.toLowerCase().includes(searchQuery.toLowerCase()))

      const matchesStatus =
        statusFilter === 'ALL' ||
        empStatus === statusFilter ||
        (statusFilter === 'PENDING' && isPendingStatus(empStatus)) ||
        (statusFilter === 'APPROVED' && isVerifiedStatus(empStatus)) ||
        (statusFilter === 'REJECTED' && String(empStatus).toUpperCase() === 'REJECTED') ||
        (statusFilter === 'NEEDS_INFORMATION' && String(empStatus).toUpperCase() === 'NEEDS_INFORMATION')

      return matchesSearch && matchesStatus
    })
  }, [users, searchQuery, statusFilter])

  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (!searchQuery) return true
      const q = searchQuery.toLowerCase()
      return (
        (log.targetName && log.targetName.toLowerCase().includes(q)) ||
        (log.action && log.action.toLowerCase().includes(q)) ||
        (log.axis && log.axis.toLowerCase().includes(q)) ||
        (log.notes && log.notes.toLowerCase().includes(q)) ||
        (log.performedByEmail && log.performedByEmail.toLowerCase().includes(q))
      )
    })
  }, [auditLogs, searchQuery])

  // Handle Review Submission
  const handleExecuteReview = async () => {
    if (!selectedEntity || !reviewAction) return
    setActionError('')
    setActionSuccess('')

    if (reviewAction === 'reject' && !reviewReason.trim()) {
      setActionError('A mandatory rejection reason is required.')
      return
    }

    if (reviewAction === 'suspend' && !reviewReason.trim()) {
      setActionError('A mandatory suspension reason is required.')
      return
    }

    if (reviewAction === 'request_info' && !internalNotes.trim() && !reviewReason.trim()) {
      setActionError('Specify the additional documents or details required from the applicant.')
      return
    }

    setIsSubmittingReview(true)
    try {
      const targetId = selectedEntity.id || selectedEntity.departmentId || selectedEntity.uid

      if (dossierType === 'org') {
        let actionVal = 'APPROVE'
        if (reviewAction === 'reject') actionVal = 'REJECT'
        else if (reviewAction === 'request_info') actionVal = 'REQUEST_INFORMATION'
        else if (reviewAction === 'suspend') actionVal = 'SUSPEND'
        else if (reviewAction === 'reactivate') actionVal = 'APPROVE'

        await reviewOrganizationVerification(
          targetId,
          {
            action: actionVal,
            reason: reviewReason.trim(),
            internalNotes: internalNotes.trim(),
            checklist,
          },
          currentUser,
        )

        const successMsg = (reviewAction === 'approve' || reviewAction === 'reactivate')
          ? (reviewAction === 'reactivate' ? 'Organization reinstated and reactivated successfully.' : 'Organization approved successfully.')
          : reviewAction === 'suspend'
          ? 'Organization suspended successfully.'
          : reviewAction === 'reject'
          ? 'Organization application rejected.'
          : 'Additional information requested from organization.'
        setActionSuccess(successMsg)

        setSelectedEntity((prev) => {
          if (!prev) return null
          const nextStatus = (reviewAction === 'approve' || reviewAction === 'reactivate') ? 'Active' : reviewAction === 'suspend' ? 'Suspended' : 'Rejected'
          const nextVerif = (reviewAction === 'approve' || reviewAction === 'reactivate') ? 'APPROVED' : reviewAction === 'suspend' ? 'SUSPENDED' : 'REJECTED'
          return {
            ...prev,
            status: nextStatus,
            verificationStatus: nextVerif,
            isSuspended: reviewAction === 'suspend',
          }
        })
      } else if (dossierType === 'qualification' || dossierType === 'employment' || dossierType === 'identity') {
        const userUid = selectedEntity.uid || selectedEntity.id
        if (reviewAction === 'suspend') {
          await suspendUserProfile(userUid, { reason: reviewReason.trim() }, currentUser)
          setActionSuccess('Account suspended successfully.')
          setSelectedEntity((prev) => {
            if (!prev) return null
            return {
              ...prev,
              accountStatus: 'suspended',
              status: 'suspended',
              isSuspended: true,
              suspensionReason: reviewReason.trim(),
            }
          })
        } else if (reviewAction === 'reactivate') {
          await reactivateUserProfile(userUid, { notes: internalNotes.trim() || 'Reactivated by Super Admin' }, currentUser)
          setActionSuccess('Account reinstated and reactivated successfully.')
          setSelectedEntity((prev) => {
            if (!prev) return null
            return {
              ...prev,
              accountStatus: 'active',
              status: 'active',
              isSuspended: false,
              suspensionReason: null,
            }
          })
        } else {
          let statusVal = VERIFICATION_STATUS.VERIFIED
          if (reviewAction === 'reject') statusVal = VERIFICATION_STATUS.REJECTED
          else if (reviewAction === 'request_info') statusVal = VERIFICATION_STATUS.NEEDS_INFORMATION

          const axisKey = reviewAction === 'approve_identity'
            ? 'identityStatus'
            : dossierType === 'qualification'
            ? 'qualificationStatus'
            : dossierType === 'employment'
            ? 'employmentStatus'
            : 'identityStatus'

          const isSurveyor = selectedEntity?.role === 'field_surveyor'
            || selectedEntity?.role === 'surveyor'
            || selectedEntity?.intendedRole === 'surveyor'
            || selectedEntity?.intendedRole === 'field_surveyor'
            || selectedEntity?.verification?.verificationType === 'field_surveyor'
            || selectedEntity?.verification?.roleTrack === 'field-surveyor'

          const reviewPayload = {
            action: reviewAction === 'approve' ? 'APPROVE' : reviewAction === 'reject' ? 'REJECT' : reviewAction === 'request_info' ? 'REQUEST_INFORMATION' : undefined,
            [axisKey]: statusVal,
            rejectionReason: reviewAction === 'reject' ? reviewReason.trim() : null,
            internalNotes: internalNotes.trim(),
            checklist,
            roleTrack: isSurveyor ? 'field-surveyor' : undefined,
          }

          if (isSurveyor && reviewAction === 'approve') {
            reviewPayload.identityStatus = VERIFICATION_STATUS.VERIFIED
            reviewPayload.employmentStatus = VERIFICATION_STATUS.VERIFIED
          }

          const reviewResult = await reviewEngineerVerification(
            userUid,
            reviewPayload,
            currentUser,
          )

          const axisLabel = reviewAction === 'approve_identity' || axisKey === 'identityStatus'
            ? 'Identity credentials'
            : isSurveyor
            ? 'Field Surveyor credentials'
            : dossierType === 'qualification'
            ? 'Engineer qualifications'
            : 'Employment'

          const successMsg = (reviewAction === 'approve' || reviewAction === 'approve_identity')
            ? `${axisLabel} verified successfully.`
            : reviewAction === 'reject'
            ? `${axisLabel} verification rejected.`
            : 'Additional information requested from applicant.'
          setActionSuccess(successMsg)

          setSelectedEntity((prev) => {
            if (!prev) return null
            const updatedV = {
              ...(prev.verification || {}),
              [axisKey]: statusVal,
              ...(isSurveyor && reviewAction === 'approve'
                ? { identityStatus: VERIFICATION_STATUS.VERIFIED, employmentStatus: VERIFICATION_STATUS.VERIFIED }
                : {}),
            }
            return {
              ...prev,
              verification: updatedV,
              accountStatus: reviewResult?.accountStatus || prev.accountStatus,
              status: reviewResult?.accountStatus === 'active' ? 'Active' : prev.status,
              role: reviewResult?.role || prev.role,
              organizationId: reviewResult?.organizationId || prev.organizationId,
              departmentId: reviewResult?.departmentId || prev.departmentId,
            }
          })
        }
      }

      setReviewAction(null)
      setReviewReason('')
      setInternalNotes('')
      if (typeof onRefresh === 'function') onRefresh()
    } catch (err) {
      console.error('[VerificationDashboard] Review execution failed:', err)
      setActionError(err.message || 'Unable to complete this action. Please check permissions and try again.')
    } finally {
      setIsSubmittingReview(false)
    }
  }

  const renderStatusBadge = (status) => {
    const s = String(status || '').toUpperCase()
    if (['APPROVED', 'VERIFIED', 'ACTIVE'].includes(s)) {
      return (
        <span className="status-pill green">
          <i /> {s === 'ACTIVE' ? 'ACTIVE' : s === 'APPROVED' ? 'APPROVED' : 'VERIFIED'}
        </span>
      )
    }
    if (['PENDING', 'PENDING_VERIFICATION', 'UNDER_REVIEW'].includes(s)) {
      return (
        <span className="status-pill amber">
          <i /> {s.replace('_', ' ')}
        </span>
      )
    }
    if (['REJECTED', 'SUSPENDED'].includes(s)) {
      return (
        <span className="status-pill red">
          <i /> {s}
        </span>
      )
    }
    if (['NEEDS_INFORMATION', 'NEEDS_INFO', 'INFO_REQUESTED'].includes(s)) {
      return (
        <span className="status-pill blue">
          <i /> NEEDS INFO
        </span>
      )
    }
    return (
      <span className="status-pill neutral">
        <i /> {s || 'NOT SUBMITTED'}
      </span>
    )
  }

  return (
    <div className="verification-dashboard" style={{ padding: '24px 0' }}>
      {/* Top Banner / Header */}
      <div style={{ marginBottom: '24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldCheck size={28} color="#2563eb" />
            <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 700, color: 'var(--text-strong, #0f172a)' }}>
              Verification & Credential Dossier Console
            </h2>
          </div>
          <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: '14px' }}>
            Multi-axis verification: Organization existence, Engineering qualifications, and Verified employment.
          </p>
        </div>

        {/* Action Counters Summary */}
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--surface-card, #f8fafc)', border: '1px solid var(--border-subtle, #e2e8f0)', textAlign: 'center' }}>
            <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>Pending Orgs</span>
            <div style={{ fontSize: '18px', fontWeight: 700, color: pendingOrgCount > 0 ? '#d97706' : '#16a34a' }}>{pendingOrgCount}</div>
          </div>
          <div style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--surface-card, #f8fafc)', border: '1px solid var(--border-subtle, #e2e8f0)', textAlign: 'center' }}>
            <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>Pending Quals</span>
            <div style={{ fontSize: '18px', fontWeight: 700, color: pendingQualCount > 0 ? '#d97706' : '#16a34a' }}>{pendingQualCount}</div>
          </div>
          <div style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--surface-card, #f8fafc)', border: '1px solid var(--border-subtle, #e2e8f0)', textAlign: 'center' }}>
            <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>Pending Employment</span>
            <div style={{ fontSize: '18px', fontWeight: 700, color: pendingEmpCount > 0 ? '#d97706' : '#16a34a' }}>{pendingEmpCount}</div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '2px solid var(--border-subtle, #e2e8f0)', marginBottom: '20px' }}>
        <button
          type="button"
          onClick={() => { setActiveTab('organizations'); setSelectedEntity(null) }}
          style={{
            padding: '12px 18px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'organizations' ? '3px solid #2563eb' : '3px solid transparent',
            color: activeTab === 'organizations' ? '#2563eb' : 'var(--text-muted, #64748b)',
            fontWeight: activeTab === 'organizations' ? 600 : 500,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '14px',
          }}
        >
          <Building2 size={18} />
          Organization Verification
          {pendingOrgCount > 0 && (
            <span style={{ background: '#d97706', color: 'white', borderRadius: '10px', padding: '2px 7px', fontSize: '11px', fontWeight: 700 }}>
              {pendingOrgCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { setActiveTab('qualifications'); setSelectedEntity(null) }}
          style={{
            padding: '12px 18px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'qualifications' ? '3px solid #2563eb' : '3px solid transparent',
            color: activeTab === 'qualifications' ? '#2563eb' : 'var(--text-muted, #64748b)',
            fontWeight: activeTab === 'qualifications' ? 600 : 500,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '14px',
          }}
        >
          <GraduationCap size={18} />
          Engineer Qualification Verification
          {pendingQualCount > 0 && (
            <span style={{ background: '#d97706', color: 'white', borderRadius: '10px', padding: '2px 7px', fontSize: '11px', fontWeight: 700 }}>
              {pendingQualCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { setActiveTab('employment'); setSelectedEntity(null) }}
          style={{
            padding: '12px 18px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'employment' ? '3px solid #2563eb' : '3px solid transparent',
            color: activeTab === 'employment' ? '#2563eb' : 'var(--text-muted, #64748b)',
            fontWeight: activeTab === 'employment' ? 600 : 500,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '14px',
          }}
        >
          <Briefcase size={18} />
          Employment Verification
          {pendingEmpCount > 0 && (
            <span style={{ background: '#d97706', color: 'white', borderRadius: '10px', padding: '2px 7px', fontSize: '11px', fontWeight: 700 }}>
              {pendingEmpCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { setActiveTab('history'); setSelectedEntity(null) }}
          style={{
            padding: '12px 18px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'history' ? '3px solid #2563eb' : '3px solid transparent',
            color: activeTab === 'history' ? '#2563eb' : 'var(--text-muted, #64748b)',
            fontWeight: activeTab === 'history' ? 600 : 500,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '14px',
          }}
        >
          <History size={18} />
          Verification History & Audit Log
        </button>
      </div>

      {/* Filter / Search Bar */}
      <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '1', minWidth: '240px' }}>
          <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted, #94a3b8)' }} />
          <input
            type="text"
            placeholder={
              activeTab === 'organizations'
                ? 'Search organization, reg number, state, representative…'
                : activeTab === 'qualifications'
                ? 'Search engineer, degree, branch, university…'
                : activeTab === 'employment'
                ? 'Search employee, organization, ID, designation…'
                : 'Search audit trail…'
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              width: '100%',
              padding: '9px 12px 9px 36px',
              borderRadius: '8px',
              border: '1px solid var(--border-subtle, #cbd5e1)',
              background: 'var(--surface-card, #ffffff)',
              color: 'var(--text-strong, #0f172a)',
              fontSize: '14px',
            }}
          />
        </div>

        {activeTab !== 'history' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              padding: '9px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-subtle, #cbd5e1)',
              background: 'var(--surface-card, #ffffff)',
              color: 'var(--text-strong, #0f172a)',
              fontSize: '14px',
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending / Under Review</option>
            <option value="APPROVED">Approved / Verified</option>
            <option value="NEEDS_INFORMATION">Needs Information</option>
            <option value="REJECTED">Rejected</option>
            {activeTab === 'organizations' && <option value="SUSPENDED">Suspended</option>}
          </select>
        )}

        {activeTab === 'organizations' && (
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{
              padding: '9px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-subtle, #cbd5e1)',
              background: 'var(--surface-card, #ffffff)',
              color: 'var(--text-strong, #0f172a)',
              fontSize: '14px',
            }}
          >
            <option value="ALL">All Categories</option>
            <option value="GOVERNMENT">Government / Public Departments</option>
            <option value="PRIVATE_UTILITY">Private Electricity Companies</option>
          </select>
        )}
      </div>

      {/* SECTION 1: Organization Verification */}
      {activeTab === 'organizations' && (
        <div>
          {filteredOrganizations.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 16px', background: 'var(--surface-card, #f8fafc)', borderRadius: '12px', border: '1px dashed var(--border-subtle, #cbd5e1)' }}>
              <Building2 size={40} style={{ color: 'var(--text-muted, #94a3b8)', marginBottom: '12px' }} />
              <h4 style={{ margin: 0, color: 'var(--text-strong, #0f172a)' }}>No organization records match filter</h4>
              <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: '13px' }}>
                Try adjusting your search query or status filter.
              </p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'var(--surface-card, #ffffff)', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: 'var(--surface-subtle, #f8fafc)', borderBottom: '1px solid var(--border-subtle, #e2e8f0)', color: 'var(--text-muted, #64748b)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Organization Name</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Category</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Reg / ID #</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>State & District</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Representative</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrganizations.map((dept) => {
                    const status = dept.verificationStatus || dept.status || 'PENDING'
                    return (
                      <tr key={dept.id} style={{ borderBottom: '1px solid var(--border-subtle, #f1f5f9)' }}>
                        <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-strong, #0f172a)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Building2 size={16} color="#2563eb" />
                            {dept.name}
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <span style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '4px', background: dept.category === 'PRIVATE_UTILITY' ? 'rgba(147, 51, 234, 0.1)' : 'rgba(37, 99, 235, 0.1)', color: dept.category === 'PRIVATE_UTILITY' ? '#9333ea' : '#2563eb' }}>
                            {dept.category === 'PRIVATE_UTILITY' ? 'Private Utility' : 'Public / Govt'}
                          </span>
                        </td>
                        <td style={{ padding: '12px 16px', color: 'var(--text-muted, #64748b)', fontFamily: 'monospace' }}>
                          {dept.registrationNumber || dept.code || 'N/A'}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {dept.state ? `${dept.state}${dept.district ? `, ${dept.district}` : ''}` : dept.region || 'National'}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {dept.authorizedRepresentativeName || dept.representative?.name || dept.representativeName || dept.admin || 'Not Specified'}
                          {(dept.authorizedRepresentativeDesignation || dept.representative?.designation || dept.representativeDesignation || dept.adminDesignation) && (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)' }}>
                              {dept.authorizedRepresentativeDesignation || dept.representative?.designation || dept.representativeDesignation || dept.adminDesignation}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {renderStatusBadge(status)}
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                          <button
                            type="button"
                            onClick={() => openDossier(dept, 'org')}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '6px',
                              border: '1px solid #2563eb',
                              background: '#2563eb',
                              color: 'white',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <Eye size={14} /> Review Dossier
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: Engineer Qualification Verification */}
      {activeTab === 'qualifications' && (
        <div>
          {filteredQualifications.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 16px', background: 'var(--surface-card, #f8fafc)', borderRadius: '12px', border: '1px dashed var(--border-subtle, #cbd5e1)' }}>
              <GraduationCap size={40} style={{ color: 'var(--text-muted, #94a3b8)', marginBottom: '12px' }} />
              <h4 style={{ margin: 0, color: 'var(--text-strong, #0f172a)' }}>No qualification records found</h4>
              <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: '13px' }}>
                No applicants currently match the selected criteria.
              </p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'var(--surface-card, #ffffff)', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: 'var(--surface-subtle, #f8fafc)', borderBottom: '1px solid var(--border-subtle, #e2e8f0)', color: 'var(--text-muted, #64748b)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Engineer Name & Email</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Degree & Branch</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>University / College</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Year & Exp</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Qualification Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredQualifications.map((u) => {
                    const v = u.verification || {}
                    const qualStatus = v.qualificationStatus || 'NOT_SUBMITTED'
                    return (
                      <tr key={u.id || u.uid} style={{ borderBottom: '1px solid var(--border-subtle, #f1f5f9)' }}>
                        <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-strong, #0f172a)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <GraduationCap size={16} color="#2563eb" />
                            <div>
                              <div>{u.name || u.fullName}</div>
                              <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 400 }}>{u.email}</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ fontWeight: 600 }}>{v.qualification || v.degree || u.qualification || 'B.Tech / B.E.'}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)' }}>{v.branch || u.branch || 'Electrical Engineering'}</div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {v.collegeName || v.institution || u.collegeName || 'Accredited Institution'}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <div>Class of {v.graduationYear || u.graduationYear || '—'}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)' }}>{v.yearsOfExperience ?? u.yearsOfExperience ?? 0} years experience</div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {renderStatusBadge(qualStatus)}
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                          <button
                            type="button"
                            onClick={() => openDossier(u, 'qualification')}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '6px',
                              border: '1px solid #2563eb',
                              background: '#2563eb',
                              color: 'white',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <Eye size={14} /> Inspect Qualifications
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: Employment Verification */}
      {activeTab === 'employment' && (
        <div>
          {filteredEmployment.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 16px', background: 'var(--surface-card, #f8fafc)', borderRadius: '12px', border: '1px dashed var(--border-subtle, #cbd5e1)' }}>
              <Briefcase size={40} style={{ color: 'var(--text-muted, #94a3b8)', marginBottom: '12px' }} />
              <h4 style={{ margin: 0, color: 'var(--text-strong, #0f172a)' }}>No employment records found</h4>
              <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: '13px' }}>
                No active employment submissions match the filter.
              </p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'var(--surface-card, #ffffff)', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: 'var(--surface-subtle, #f8fafc)', borderBottom: '1px solid var(--border-subtle, #e2e8f0)', color: 'var(--text-muted, #64748b)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Employee Name</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Associated Organization</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Role Track</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Designation & ID</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Employment Status</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEmployment.map((u) => {
                    const v = u.verification || {}
                    const empStatus = v.employmentStatus || 'NOT_SUBMITTED'
                    const { organization: assignedOrg, isApproved: orgApproved, error: orgResolutionError } = resolveEngineerOrganization(u, departments)
                    const orgDisplayName = assignedOrg?.name || v.organizationName || u.organizationName || u.department || 'Not Assigned'

                    return (
                      <tr key={u.id || u.uid} style={{ borderBottom: '1px solid var(--border-subtle, #f1f5f9)' }}>
                        <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-strong, #0f172a)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Briefcase size={16} color="#2563eb" />
                            <div>
                              <div>{u.name || u.fullName}</div>
                              <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 400 }}>{u.email}</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ fontWeight: 600 }}>{orgDisplayName}</div>
                          <div style={{ fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                            {orgResolutionError ? (
                              <span style={{ color: '#dc2626' }}>⚠ {orgResolutionError}</span>
                            ) : orgApproved ? (
                              <span style={{ color: '#16a34a' }}>● Verified Org</span>
                            ) : (
                              <span style={{ color: '#d97706' }}>▲ Org Pending Approval</span>
                            )}
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {(() => {
                            const isSrv = v.roleTrack === 'field-surveyor' || v.verificationType === 'field_surveyor' || u.intendedRole === 'field_surveyor' || u.intendedRole === 'surveyor' || u.role === 'field_surveyor' || u.role === 'surveyor'
                            return (
                              <span style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '4px', background: isSrv ? 'rgba(217, 119, 6, 0.1)' : 'rgba(37, 99, 235, 0.1)', color: isSrv ? '#d97706' : '#2563eb', fontWeight: 600 }}>
                                {isSrv ? 'Field Surveyor' : 'Engineer'}
                              </span>
                            )
                          })()}
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <div>{v.designation || 'Technical Personnel'}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontFamily: 'monospace' }}>ID: {v.employeeId || 'N/A'}</div>
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          {renderStatusBadge(empStatus)}
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                          <button
                            type="button"
                            onClick={() => openDossier(u, 'employment')}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '6px',
                              border: '1px solid #2563eb',
                              background: '#2563eb',
                              color: 'white',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <Eye size={14} /> Review Employment
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: Verification History / Audit Log */}
      {activeTab === 'history' && (
        <div>
          {auditLoading ? (
            <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted, #64748b)' }}>Loading audit trail…</div>
          ) : filteredAuditLogs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 16px', background: 'var(--surface-card, #f8fafc)', borderRadius: '12px', border: '1px dashed var(--border-subtle, #cbd5e1)' }}>
              <History size={40} style={{ color: 'var(--text-muted, #94a3b8)', marginBottom: '12px' }} />
              <h4 style={{ margin: 0, color: 'var(--text-strong, #0f172a)' }}>No verification audit entries</h4>
              <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: '13px' }}>
                All verification actions and decisions will be immutably recorded here.
              </p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'var(--surface-card, #ffffff)', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: 'var(--surface-subtle, #f8fafc)', borderBottom: '1px solid var(--border-subtle, #e2e8f0)', color: 'var(--text-muted, #64748b)' }}>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Timestamp</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Target Entity</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Axis</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Action</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Reviewer</th>
                    <th style={{ padding: '12px 16px', fontWeight: 600 }}>Notes / Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAuditLogs.map((log) => (
                    <tr key={log.id} style={{ borderBottom: '1px solid var(--border-subtle, #f1f5f9)' }}>
                      <td style={{ padding: '12px 16px', whiteSpace: 'nowrap', color: 'var(--text-muted, #64748b)', fontSize: '12px' }}>
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-strong, #0f172a)' }}>
                        {log.targetName || log.targetId}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span style={{ fontSize: '11px', padding: '2px 6px', borderRadius: '4px', background: 'var(--surface-subtle, #f1f5f9)', color: 'var(--text-strong, #0f172a)', fontWeight: 600 }}>
                          {log.axis || 'GENERAL'}
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        {renderStatusBadge(log.action)}
                      </td>
                      <td style={{ padding: '12px 16px', fontSize: '12px' }}>
                        {log.performedByEmail || log.performedBy || 'System Admin'}
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted, #64748b)', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {log.rejectionReason ? `[Rejection Reason]: ${log.rejectionReason}` : log.notes || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* DOSSIER INSPECTION MODAL */}
      {selectedEntity && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px',
          }}
          onMouseDown={(e) => e.target === e.currentTarget && setSelectedEntity(null)}
        >
          <div
            className="portal-modal detail-modal"
            style={{
              background: 'var(--surface-card, #ffffff)',
              borderRadius: '16px',
              width: 'min(100%, 860px)',
              maxHeight: '92vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Modal Header */}
            <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border-subtle, #e2e8f0)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {dossierType === 'org' ? <Building2 color="#2563eb" /> : dossierType === 'qualification' ? <GraduationCap color="#2563eb" /> : <Briefcase color="#2563eb" />}
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: 'var(--text-strong, #0f172a)' }}>
                    {dossierType === 'org' ? 'Organization Dossier Review' : dossierType === 'qualification' ? 'Engineering Qualification Dossier' : 'Employment Verification Dossier'}
                  </h3>
                </div>
                <div style={{ fontSize: '13px', color: 'var(--text-muted, #64748b)', marginTop: '4px' }}>
                  ID: {selectedEntity.id || selectedEntity.uid} • Submitted: {selectedEntity.createdAt ? new Date(selectedEntity.createdAt).toLocaleDateString() : 'Active Record'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntity(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted, #64748b)' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Content */}
            <div style={{ padding: '24px', flex: '1' }}>
              {/* Messages */}
              {actionError && (
                <div style={{ padding: '12px 16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#dc2626', marginBottom: '16px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <AlertCircle size={16} />
                  {actionError}
                </div>
              )}
              {actionSuccess && (
                <div style={{ padding: '12px 16px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', color: '#16a34a', marginBottom: '16px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <CheckCircle2 size={16} />
                  {actionSuccess}
                </div>
              )}

              {/* ORGANIZATION DOSSIER DETAILS */}
              {dossierType === 'org' && (
                <div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                    <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>ORGANIZATION NAME</div>
                      <div style={{ fontWeight: 700, fontSize: '15px', color: 'var(--text-strong, #0f172a)' }}>{selectedEntity.name}</div>
                    </div>
                    <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>CATEGORY</div>
                      <div style={{ fontWeight: 600, fontSize: '14px', color: '#2563eb' }}>
                        {selectedEntity.category === 'PRIVATE_UTILITY' ? 'Private Electricity Company' : 'Government / Public Electricity Dept'}
                      </div>
                    </div>
                    <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>REGISTRATION / ID NUMBER</div>
                      <div style={{ fontWeight: 600, fontSize: '14px', fontFamily: 'monospace' }}>{selectedEntity.registrationNumber || selectedEntity.code || 'N/A'}</div>
                    </div>
                    <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>OFFICIAL CONTACT</div>
                      <div style={{ fontSize: '13px' }}>{selectedEntity.email || selectedEntity.contactEmail || 'N/A'}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>{selectedEntity.phone || selectedEntity.contactPhone || 'N/A'}</div>
                    </div>
                    <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>STATE & DISTRICT</div>
                      <div style={{ fontSize: '13px' }}>{selectedEntity.state || 'N/A'}, {selectedEntity.district || 'N/A'}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)' }}>{selectedEntity.officeAddress || selectedEntity.region || ''}</div>
                    </div>
                    <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>AUTHORIZED REPRESENTATIVE</div>
                      <div style={{ fontWeight: 600, fontSize: '14px' }}>
                        {selectedEntity.authorizedRepresentativeName || selectedEntity.representative?.name || selectedEntity.representativeName || selectedEntity.admin || 'Not Listed'}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>
                        {selectedEntity.authorizedRepresentativeDesignation || selectedEntity.representative?.designation || selectedEntity.representativeDesignation || selectedEntity.adminDesignation || ''}
                        {(selectedEntity.representative?.employeeId || selectedEntity.adminEmployeeId) ? ` (Emp ID: ${selectedEntity.representative?.employeeId || selectedEntity.adminEmployeeId})` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Verification Checklist */}
                  <div style={{ padding: '16px', background: 'rgba(37, 99, 235, 0.04)', border: '1px solid rgba(37, 99, 235, 0.15)', borderRadius: '10px', marginBottom: '24px' }}>
                    <div style={{ fontWeight: 700, fontSize: '14px', color: '#1e40af', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CheckCircle2 size={16} /> Official Verification Audit Checklist
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '8px', fontSize: '13px' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checklist.legalExistence || false}
                          onChange={(e) => setChecklist((c) => ({ ...c, legalExistence: e.target.checked }))}
                        />
                        Legal organization existence confirmed
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checklist.registrationProof || false}
                          onChange={(e) => setChecklist((c) => ({ ...c, registrationProof: e.target.checked }))}
                        />
                        Establishment / Registration certificate verified
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checklist.repAuth || false}
                          onChange={(e) => setChecklist((c) => ({ ...c, repAuth: e.target.checked }))}
                        />
                        Representative authorization letter authenticated
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checklist.officialContact || false}
                          onChange={(e) => setChecklist((c) => ({ ...c, officialContact: e.target.checked }))}
                        />
                        Official email domain & contact verified
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* QUALIFICATION DOSSIER DETAILS */}
              {dossierType === 'qualification' && (
                <div>
                  {(() => {
                    const v = selectedEntity.verification || {}
                    return (
                      <>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>APPLICANT NAME</div>
                            <div style={{ fontWeight: 700, fontSize: '15px' }}>{selectedEntity.name || selectedEntity.fullName}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>{selectedEntity.email}</div>
                          </div>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>ENGINEERING DEGREE</div>
                            <div style={{ fontWeight: 700, fontSize: '15px', color: '#2563eb' }}>{v.qualification || v.degree || selectedEntity.qualification || 'B.E. / B.Tech'}</div>
                            <div style={{ fontSize: '13px' }}>Branch: {v.branch || selectedEntity.branch || 'Electrical Engineering'}</div>
                          </div>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>COLLEGE / UNIVERSITY</div>
                            <div style={{ fontWeight: 600, fontSize: '14px' }}>{v.collegeName || v.institution || selectedEntity.collegeName || 'Accredited Institution'}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>Graduation Year: {v.graduationYear || selectedEntity.graduationYear || '—'}</div>
                          </div>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>TECHNICAL EXPERIENCE</div>
                            <div style={{ fontWeight: 600, fontSize: '14px' }}>{v.yearsOfExperience ?? selectedEntity.yearsOfExperience ?? 0} Years in Electrical Domain</div>
                          </div>
                          {v.registrationNumber && (
                            <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                              <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>PROFESSIONAL LICENCE / REG</div>
                              <div style={{ fontWeight: 600, fontSize: '14px', fontFamily: 'monospace' }}>{v.registrationNumber}</div>
                              <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)' }}>Authority: {v.registrationAuthority || 'State Licensing Board'}</div>
                            </div>
                          )}
                        </div>

                        {/* Checklist */}
                        <div style={{ padding: '16px', background: 'rgba(37, 99, 235, 0.04)', border: '1px solid rgba(37, 99, 235, 0.15)', borderRadius: '10px', marginBottom: '24px' }}>
                          <div style={{ fontWeight: 700, fontSize: '14px', color: '#1e40af', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <CheckCircle2 size={16} /> Engineering Qualification Verification Checklist
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '8px', fontSize: '13px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.degreeCert || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, degreeCert: e.target.checked }))}
                              />
                              Degree certificate authenticity inspected
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.marksheets || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, marksheets: e.target.checked }))}
                              />
                              Academic transcripts / marksheets verified
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.institutionRecognized || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, institutionRecognized: e.target.checked }))}
                              />
                              University / College accreditation verified
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.disciplineMatch || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, disciplineMatch: e.target.checked }))}
                              />
                              Discipline matches electrical engineering requirements
                            </label>
                          </div>
                        </div>
                      </>
                    )
                  })()}
                </div>
              )}

              {/* EMPLOYMENT DOSSIER DETAILS */}
              {dossierType === 'employment' && (
                <div>
                  {(() => {
                    const v = selectedEntity.verification || {}
                    const isSrvEntity = v.roleTrack === 'field-surveyor' || v.verificationType === 'field_surveyor' || selectedEntity.intendedRole === 'field_surveyor' || selectedEntity.intendedRole === 'surveyor' || selectedEntity.role === 'field_surveyor' || selectedEntity.role === 'surveyor'
                    const { orgId, organization: assignedOrg, isApproved: orgIsApproved, error: orgResolutionError } = resolveEngineerOrganization(selectedEntity, departments)
                    const orgDisplayName = assignedOrg?.name || v.organizationName || selectedEntity.organizationName || selectedEntity.department || 'Not Assigned'

                    return (
                      <>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>EMPLOYEE NAME</div>
                            <div style={{ fontWeight: 700, fontSize: '15px' }}>{selectedEntity.name || selectedEntity.fullName}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>{selectedEntity.email}</div>
                          </div>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>AFFILIATED ORGANIZATION</div>
                            <div style={{ fontWeight: 700, fontSize: '15px', color: '#2563eb' }}>{orgDisplayName}</div>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontFamily: 'monospace', marginTop: '2px' }}>
                              Org ID: {orgId || 'None'}
                            </div>
                            <div style={{ fontSize: '12px', marginTop: '4px' }}>
                              {orgResolutionError ? (
                                <span style={{ color: '#dc2626', fontWeight: 600 }}>⚠ {orgResolutionError}</span>
                              ) : orgIsApproved ? (
                                <span style={{ color: '#16a34a', fontWeight: 600 }}>✓ Organization is Approved & Active</span>
                              ) : (
                                <span style={{ color: '#d97706', fontWeight: 600 }}>▲ Organization is NOT Yet Approved (Status: {assignedOrg?.verificationStatus || assignedOrg?.status || 'PENDING'})</span>
                              )}
                            </div>
                          </div>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>ROLE TRACK & DESIGNATION</div>
                            <div style={{ fontWeight: 600, fontSize: '14px' }}>{v.designation || selectedEntity.designation || (isSrvEntity ? 'Field Surveyor' : 'Staff Engineer')}</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>Track: {isSrvEntity ? 'Field Surveyor' : 'Engineer'}</div>
                          </div>
                          <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>EMPLOYEE IDENTIFIER</div>
                            <div style={{ fontWeight: 600, fontSize: '14px', fontFamily: 'monospace' }}>{v.employeeId || selectedEntity.employeeId || 'N/A'}</div>
                          </div>
                          {v.identityDocType && (
                            <div style={{ padding: '12px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px' }}>
                              <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', fontWeight: 600 }}>IDENTITY VERIFICATION</div>
                              <div style={{ fontWeight: 600, fontSize: '14px' }}>{v.identityDocType}</div>
                              <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>
                                Identity Status: {v.identityStatus || 'PENDING'}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Checklist */}
                        <div style={{ padding: '16px', background: 'rgba(37, 99, 235, 0.04)', border: '1px solid rgba(37, 99, 235, 0.15)', borderRadius: '10px', marginBottom: '24px' }}>
                          <div style={{ fontWeight: 700, fontSize: '14px', color: '#1e40af', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <CheckCircle2 size={16} /> Employment Verification Checklist
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '8px', fontSize: '13px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.orgApproved || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, orgApproved: e.target.checked }))}
                              />
                              Affiliated organization is active and verified
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.empIdMatch || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, empIdMatch: e.target.checked }))}
                              />
                              Employee ID & designation validated
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.empEvidence || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, empEvidence: e.target.checked }))}
                              />
                              Employment card / appointment letter verified
                            </label>
                            {isSrvEntity && (
                              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={checklist.identityDocVerified || false}
                                  onChange={(e) => setChecklist((c) => ({ ...c, identityDocVerified: e.target.checked }))}
                                />
                                Government photo identity proof validated
                              </label>
                            )}
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={checklist.directConfirm || false}
                                onChange={(e) => setChecklist((c) => ({ ...c, directConfirm: e.target.checked }))}
                              />
                              Direct confirmation with department head / HR
                            </label>
                          </div>
                        </div>
                      </>
                    )
                  })()}
                </div>
              )}

              {/* UPLOADED SUPPORTING DOCUMENTS */}
              <div style={{ marginBottom: '24px' }}>
                <h4 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 700, color: 'var(--text-strong, #0f172a)' }}>
                  Submitted Credentials & Evidentiary Documents
                </h4>
                {(() => {
                  const docs =
                    dossierType === 'org'
                      ? selectedEntity.documents || []
                      : selectedEntity.verification?.documents || selectedEntity.documents || []

                  if (!docs || docs.length === 0) {
                    return (
                      <div style={{ padding: '16px', background: 'var(--surface-subtle, #f8fafc)', borderRadius: '8px', color: 'var(--text-muted, #64748b)', fontSize: '13px', textAlign: 'center' }}>
                        No evidentiary documents attached to this dossier yet.
                      </div>
                    )
                  }

                  return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                      {docs.map((doc, idx) => (
                        <div
                          key={doc.id || idx}
                          style={{
                            padding: '12px',
                            background: 'var(--surface-card, #ffffff)',
                            border: '1px solid var(--border-subtle, #e2e8f0)',
                            borderRadius: '8px',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                              <FileText size={16} color="#2563eb" />
                              <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-strong, #0f172a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {doc.name}
                              </span>
                            </div>
                            <div style={{ fontSize: '11px', color: 'var(--text-muted, #64748b)', marginBottom: '8px' }}>
                              Type: {doc.category || 'General'} • {doc.size ? `${(doc.size / 1024).toFixed(1)} KB` : 'Attached'}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                            {doc.dataUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewDoc(doc)}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '4px',
                                  border: '1px solid var(--border-subtle, #cbd5e1)',
                                  background: 'var(--surface-subtle, #f1f5f9)',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                <Eye size={12} /> Preview
                              </button>
                            )}
                            {doc.dataUrl && (
                              <a
                                href={doc.dataUrl}
                                download={doc.name}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '4px',
                                  border: '1px solid var(--border-subtle, #cbd5e1)',
                                  background: 'var(--surface-subtle, #f1f5f9)',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  color: 'inherit',
                                  textDecoration: 'none',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                <Download size={12} /> Download
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>

              {/* REVIEW ACTION SELECTION OR PROMPT */}
              <div style={{ background: 'var(--surface-subtle, #f8fafc)', padding: '16px', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
                <h4 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 700, color: 'var(--text-strong, #0f172a)' }}>
                  Administrator Verification Action
                </h4>

                {(() => {
                  const isEntitySuspended = dossierType === 'org'
                    ? (String(selectedEntity.verificationStatus).toUpperCase() === 'SUSPENDED' || String(selectedEntity.status).toUpperCase() === 'SUSPENDED' || selectedEntity.isSuspended === true)
                    : (String(selectedEntity.accountStatus).toLowerCase() === 'suspended' || String(selectedEntity.status).toLowerCase() === 'suspended' || selectedEntity.isSuspended === true)

                  if (!reviewAction) {
                    if (isEntitySuspended) {
                      return (
                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => setReviewAction('reactivate')}
                            style={{
                              padding: '10px 18px',
                              borderRadius: '8px',
                              background: '#16a34a',
                              color: 'white',
                              border: 'none',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <CheckCircle2 size={16} /> Reinstate & Reactivate {dossierType === 'org' ? 'Organization' : 'Account'}
                          </button>
                        </div>
                      )
                    }

                    return (
                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => setReviewAction('approve')}
                          style={{
                            padding: '10px 18px',
                            borderRadius: '8px',
                            background: '#16a34a',
                            color: 'white',
                            border: 'none',
                            fontWeight: 600,
                            fontSize: '13px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <CheckCircle2 size={16} /> {dossierType === 'org' ? 'Approve Organization' : (selectedEntity.verification?.roleTrack === 'field-surveyor' || selectedEntity.verification?.verificationType === 'field_surveyor' || selectedEntity.intendedRole === 'field_surveyor' || selectedEntity.role === 'field_surveyor' || selectedEntity.role === 'surveyor') ? 'Approve Field Surveyor' : dossierType === 'qualification' ? 'Approve Qualifications' : 'Approve Employment'}
                        </button>
                        {dossierType !== 'org' && selectedEntity.verification?.identityStatus !== 'VERIFIED' && (
                          <button
                            type="button"
                            onClick={() => setReviewAction('approve_identity')}
                            style={{
                              padding: '10px 18px',
                              borderRadius: '8px',
                              background: '#0d9488',
                              color: 'white',
                              border: 'none',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <ShieldCheck size={16} /> Verify Identity Proof
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReviewAction('request_info')}
                          style={{
                            padding: '10px 18px',
                            borderRadius: '8px',
                            background: '#2563eb',
                            color: 'white',
                            border: 'none',
                            fontWeight: 600,
                            fontSize: '13px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <AlertCircle size={16} /> Request Additional Information
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewAction('reject')}
                          style={{
                            padding: '10px 18px',
                            borderRadius: '8px',
                            background: '#dc2626',
                            color: 'white',
                            border: 'none',
                            fontWeight: 600,
                            fontSize: '13px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <XCircle size={16} /> Reject Dossier
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewAction('suspend')}
                          style={{
                            padding: '10px 18px',
                            borderRadius: '8px',
                            background: '#7c3aed',
                            color: 'white',
                            border: 'none',
                            fontWeight: 600,
                            fontSize: '13px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <AlertTriangle size={16} /> {dossierType === 'org' ? 'Suspend Organization' : 'Suspend Account'}
                        </button>
                      </div>
                    )
                  }

                  return (
                    <div>
                      <div
                        style={{
                          marginBottom: '12px',
                          fontWeight: 700,
                          fontSize: '13px',
                          color:
                            reviewAction === 'approve' || reviewAction === 'reactivate'
                              ? '#16a34a'
                              : reviewAction === 'reject'
                              ? '#dc2626'
                              : reviewAction === 'suspend'
                              ? '#7c3aed'
                              : '#2563eb',
                        }}
                      >
                        Selected Action: {reviewAction === 'reactivate' ? 'REINSTATE & REACTIVATE' : reviewAction === 'approve_identity' ? 'VERIFY IDENTITY CREDENTIALS' : reviewAction.toUpperCase().replace('_', ' ')}
                      </div>

                      {reviewAction === 'suspend' && (
                        <div style={{ marginBottom: '14px' }}>
                          <div
                            style={{
                              padding: '10px 14px',
                              borderRadius: '8px',
                              background: '#f5f3ff',
                              border: '1px solid #ddd6fe',
                              color: '#5b21b6',
                              fontSize: '12px',
                              lineHeight: '1.4',
                              marginBottom: '10px',
                            }}
                          >
                            <strong>Non-Destructive Suspension Notice:</strong> Suspension immediately restricts operational login and write capabilities while strictly preserving all existing account records, dossier documents, organization entities, and infrastructure data. Reinstatement can be performed at any time.
                          </div>
                          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#7c3aed', marginBottom: '4px' }}>
                            Mandatory Suspension Reason *
                          </label>
                          <textarea
                            rows={3}
                            placeholder="State the administrative or compliance grounds for suspension..."
                            value={reviewReason}
                            onChange={(e) => setReviewReason(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '10px',
                              borderRadius: '8px',
                              border: '1px solid #c4b5fd',
                              fontSize: '13px',
                              background: '#fff',
                            }}
                          />
                        </div>
                      )}

                      {reviewAction === 'reactivate' && (
                        <div style={{ marginBottom: '14px' }}>
                          <div
                            style={{
                              padding: '10px 14px',
                              borderRadius: '8px',
                              background: '#ecfdf5',
                              border: '1px solid #a7f3d0',
                              color: '#065f46',
                              fontSize: '12px',
                              lineHeight: '1.4',
                              marginBottom: '10px',
                            }}
                          >
                            <strong>Reinstatement Notice:</strong> This action restores active platform authorization and re-enables normal operations for this entity. All preserved data and records remain intact.
                          </div>
                          <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#059669', marginBottom: '4px' }}>
                            Reinstatement Notes (Optional)
                          </label>
                          <textarea
                            rows={2}
                            placeholder="Document the resolution or conditions for reinstating this entity..."
                            value={internalNotes}
                            onChange={(e) => setInternalNotes(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '10px',
                              borderRadius: '8px',
                              border: '1px solid #a7f3d0',
                              fontSize: '13px',
                              background: '#fff',
                            }}
                          />
                        </div>
                      )}

                      {reviewAction === 'reject' && (
                        <div style={{ marginBottom: '14px' }}>
                          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#dc2626', marginBottom: '4px' }}>
                            Mandatory Rejection Reason *
                          </label>
                          <textarea
                            rows={3}
                            placeholder="Provide specific, factual grounds for rejection (e.g. invalid credentials, unverified authority, forged ID)..."
                            value={reviewReason}
                            onChange={(e) => setReviewReason(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '10px',
                              borderRadius: '8px',
                              border: '1px solid #f87171',
                              fontSize: '13px',
                              background: '#fff',
                            }}
                          />
                        </div>
                      )}

                      {reviewAction === 'request_info' && (
                        <div style={{ marginBottom: '14px' }}>
                          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#2563eb', marginBottom: '4px' }}>
                            Information / Documents Requested from Applicant *
                          </label>
                          <textarea
                            rows={3}
                            placeholder="List exact documents or clarifications required (e.g. please upload valid authorization letter with official stamp)..."
                            value={reviewReason}
                            onChange={(e) => setReviewReason(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '10px',
                              borderRadius: '8px',
                              border: '1px solid #93c5fd',
                              fontSize: '13px',
                              background: '#fff',
                            }}
                          />
                        </div>
                      )}

                      {reviewAction !== 'reactivate' && (
                        <div style={{ marginBottom: '14px' }}>
                          <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-muted, #64748b)', marginBottom: '4px' }}>
                            Internal Administrative Notes (Private to Super Admin)
                          </label>
                          <textarea
                            rows={2}
                            placeholder="Optional internal remarks for the verification audit record..."
                            value={internalNotes}
                            onChange={(e) => setInternalNotes(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '10px',
                              borderRadius: '8px',
                              border: '1px solid var(--border-subtle, #cbd5e1)',
                              fontSize: '13px',
                              background: '#fff',
                            }}
                          />
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button
                          type="button"
                          onClick={handleExecuteReview}
                          disabled={isSubmittingReview}
                          style={{
                            padding: '10px 20px',
                            borderRadius: '8px',
                            background:
                              reviewAction === 'approve' || reviewAction === 'reactivate'
                                ? '#16a34a'
                                : reviewAction === 'approve_identity'
                                ? '#0d9488'
                                : reviewAction === 'reject'
                                ? '#dc2626'
                                : reviewAction === 'suspend'
                                ? '#7c3aed'
                                : '#2563eb',
                            color: 'white',
                            border: 'none',
                            fontWeight: 700,
                            fontSize: '13px',
                            cursor: isSubmittingReview ? 'not-allowed' : 'pointer',
                            opacity: isSubmittingReview ? 0.7 : 1,
                          }}
                        >
                          {isSubmittingReview
                            ? 'Executing Decision…'
                            : reviewAction === 'suspend'
                            ? 'Confirm & Suspend'
                            : reviewAction === 'reactivate'
                            ? 'Confirm & Reinstate'
                            : reviewAction === 'reject'
                            ? 'Confirm & Reject'
                            : reviewAction === 'request_info'
                            ? 'Send Request'
                            : reviewAction === 'approve_identity'
                            ? 'Confirm & Verify Identity'
                            : 'Confirm & Approve'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewAction(null)
                            setReviewReason('')
                            setInternalNotes('')
                          }}
                          disabled={isSubmittingReview}
                          style={{
                            padding: '10px 16px',
                            borderRadius: '8px',
                            background: 'none',
                            border: '1px solid var(--border-subtle, #cbd5e1)',
                            color: 'var(--text-muted, #64748b)',
                            fontWeight: 600,
                            fontSize: '13px',
                            cursor: isSubmittingReview ? 'not-allowed' : 'pointer',
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DOCUMENT PREVIEW MODAL */}
      {previewDoc && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '24px',
          }}
          onMouseDown={(e) => e.target === e.currentTarget && setPreviewDoc(null)}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '16px',
              maxWidth: '900px',
              width: '100%',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            }}
          >
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileText color="#2563eb" />
                <span style={{ fontWeight: 700, fontSize: '15px', color: '#0f172a' }}>{previewDoc.name}</span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <a
                  href={previewDoc.dataUrl}
                  download={previewDoc.name}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    background: '#2563eb',
                    color: '#fff',
                    textDecoration: 'none',
                    fontSize: '12px',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <Download size={14} /> Download
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div style={{ padding: '20px', flex: '1', overflowY: 'auto', display: 'flex', justifyContent: 'center', alignItems: 'center', background: '#f8fafc' }}>
              {previewDoc.type?.startsWith('image/') || previewDoc.name?.match(/\.(jpg|jpeg|png)$/i) ? (
                <img
                  src={previewDoc.dataUrl}
                  alt={previewDoc.name}
                  style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                />
              ) : previewDoc.type === 'application/pdf' || previewDoc.name?.endsWith('.pdf') ? (
                <iframe
                  src={previewDoc.dataUrl}
                  title={previewDoc.name}
                  style={{ width: '100%', height: '70vh', border: 'none', borderRadius: '8px' }}
                />
              ) : (
                <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
                  <FileText size={48} style={{ color: '#94a3b8', marginBottom: '12px' }} />
                  <div>Inline preview not supported for this file format.</div>
                  <div style={{ marginTop: '8px' }}>
                    <a href={previewDoc.dataUrl} download={previewDoc.name} style={{ color: '#2563eb', fontWeight: 600 }}>
                      Download file to view
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
