import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  ORGANIZATION_VERIFICATION_STATUS,
  VERIFICATION_STATUS,
  ORGANIZATION_CATEGORIES,
  ENGINEERING_BRANCHES,
  SUPPORTED_QUALIFICATIONS,
  validateVerificationFile,
  validateMagicBytes,
  evaluateEngineerVerificationGate,
  evaluateSurveyorVerificationGate,
  isOrganizationApproved,
  normalizeVerificationStatus,
  isPendingStatus,
  isVerifiedStatus,
  resolveEngineerOrganization,
  reviewOrganizationVerification,
  reviewSurveyorVerification,
  submitSurveyorVerification,
  IDENTITY_DOCUMENT_TYPES,
} from '../services/firebase/verificationService.js'
import { mapPlatformUsers } from '../services/firebase/profileService.js'

// ============================================================================
// INFRAVOLT — VERIFICATION SYSTEM UNIT & INTEGRATION TESTS
// ============================================================================

test('Verification System: Status & Category Models', async (t) => {
  await t.test('Organization verification statuses contain all required states', () => {
    assert.equal(ORGANIZATION_VERIFICATION_STATUS.PENDING, 'PENDING')
    assert.equal(ORGANIZATION_VERIFICATION_STATUS.UNDER_REVIEW, 'UNDER_REVIEW')
    assert.equal(ORGANIZATION_VERIFICATION_STATUS.NEEDS_INFORMATION, 'NEEDS_INFORMATION')
    assert.equal(ORGANIZATION_VERIFICATION_STATUS.APPROVED, 'APPROVED')
    assert.equal(ORGANIZATION_VERIFICATION_STATUS.REJECTED, 'REJECTED')
    assert.equal(ORGANIZATION_VERIFICATION_STATUS.SUSPENDED, 'SUSPENDED')
  })

  await t.test('Multi-axis verification statuses contain all required states', () => {
    assert.equal(VERIFICATION_STATUS.NOT_SUBMITTED, 'NOT_SUBMITTED')
    assert.equal(VERIFICATION_STATUS.PENDING_VERIFICATION, 'PENDING_VERIFICATION')
    assert.equal(VERIFICATION_STATUS.UNDER_REVIEW, 'UNDER_REVIEW')
    assert.equal(VERIFICATION_STATUS.NEEDS_INFORMATION, 'NEEDS_INFORMATION')
    assert.equal(VERIFICATION_STATUS.VERIFIED, 'VERIFIED')
    assert.equal(VERIFICATION_STATUS.REJECTED, 'REJECTED')
  })

  await t.test('Organization categories support public and private electricity entities', () => {
    assert.equal(ORGANIZATION_CATEGORIES.GOVERNMENT, 'GOVERNMENT')
    assert.equal(ORGANIZATION_CATEGORIES.PRIVATE_UTILITY, 'PRIVATE_UTILITY')
  })

  await t.test('Supported engineering branches cover electrical and grid disciplines', () => {
    assert.ok(ENGINEERING_BRANCHES.includes('Electrical Engineering'))
    assert.ok(ENGINEERING_BRANCHES.includes('Electrical & Electronics Engineering (EEE)'))
    assert.ok(ENGINEERING_BRANCHES.includes('Power Engineering'))
    assert.ok(ENGINEERING_BRANCHES.includes('Civil Engineering (Substation & Transmission Infrastructure)'))
  })

  await t.test('Supported engineering qualifications cover recognized technical degrees', () => {
    assert.ok(SUPPORTED_QUALIFICATIONS.includes('B.E. (Bachelor of Engineering)'))
    assert.ok(SUPPORTED_QUALIFICATIONS.includes('B.Tech (Bachelor of Technology)'))
    assert.ok(SUPPORTED_QUALIFICATIONS.includes('M.E. (Master of Engineering)'))
    assert.ok(SUPPORTED_QUALIFICATIONS.includes('M.Tech (Master of Technology)'))
    assert.ok(SUPPORTED_QUALIFICATIONS.includes('Diploma in Engineering (Polytechnic)'))
  })
})

test('Verification System: File Validation & Content Integrity Checks', async (t) => {
  await t.test('Accepts valid PDF document within size limits', () => {
    const validPdf = {
      name: 'degree_certificate.pdf',
      size: 2 * 1024 * 1024, // 2MB
      type: 'application/pdf',
    }
    const result = validateVerificationFile(validPdf)
    assert.equal(result.isValid, true)
    assert.equal(result.error, null)
  })

  await t.test('Accepts valid JPG/PNG image credentials', () => {
    const validJpg = {
      name: 'employee_id.jpg',
      size: 1 * 1024 * 1024,
      type: 'image/jpeg',
    }
    const validPng = {
      name: 'transcript.png',
      size: 3 * 1024 * 1024,
      type: 'image/png',
    }
    assert.equal(validateVerificationFile(validJpg).isValid, true)
    assert.equal(validateVerificationFile(validPng).isValid, true)
  })

  await t.test('Rejects file exceeding 15MB limit', () => {
    const oversizedFile = {
      name: 'huge_portfolio.pdf',
      size: 16 * 1024 * 1024, // 16MB
      type: 'application/pdf',
    }
    assert.throws(() => validateVerificationFile(oversizedFile), /exceeds maximum allowed limit/i)
  })

  await t.test('Rejects empty 0-byte file', () => {
    const emptyFile = {
      name: 'empty.pdf',
      size: 0,
      type: 'application/pdf',
    }
    assert.throws(() => validateVerificationFile(emptyFile), /empty/i)
  })

  await t.test('Rejects disallowed executable and script extensions', () => {
    const exeFile = { name: 'malware.exe', size: 1024, type: 'application/x-msdownload' }
    const scriptFile = { name: 'script.js', size: 1024, type: 'text/javascript' }
    const zipFile = { name: 'archive.zip', size: 1024, type: 'application/zip' }

    assert.throws(() => validateVerificationFile(exeFile), /unsupported document file format/i)
    assert.throws(() => validateVerificationFile(scriptFile), /unsupported document file format/i)
    assert.throws(() => validateVerificationFile(zipFile), /unsupported document file format/i)
  })

  await t.test('Validates magic byte signatures for PDF, PNG, and JPEG', () => {
    // PDF magic bytes: %PDF-
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])
    assert.equal(validateMagicBytes(pdfBytes, 'document.pdf'), true)

    // PNG magic bytes: \x89PNG\r\n\x1a\n
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    assert.equal(validateMagicBytes(pngBytes, 'photo.png'), true)

    // JPEG magic bytes: \xFF\xD8\xFF
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    assert.equal(validateMagicBytes(jpegBytes, 'scan.jpg'), true)

    // Invalid bytes for PDF (corrupted/spoofed)
    const spoofedBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]) // MZ header
    assert.equal(validateMagicBytes(spoofedBytes, 'spoofed.pdf'), false)
  })
})

test('Verification System: Multi-Axis Engineer Verification Gate', async (t) => {
  const approvedOrg = {
    id: 'dept-001',
    name: 'State Electricity Board',
    status: 'Active',
    verificationStatus: 'APPROVED',
  }

  const pendingOrg = {
    id: 'dept-002',
    name: 'Unverified Private Grid',
    status: 'Pending',
    verificationStatus: 'PENDING',
  }

  await t.test('Engineer Gate blocks user when identity is pending', () => {
    const userProfile = {
      uid: 'eng-1',
      role: 'applicant',
      accountStatus: 'pending',
      verification: {
        identityStatus: 'PENDING_VERIFICATION',
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'dept-001',
      },
    }
    const gate = evaluateEngineerVerificationGate(userProfile, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.match(gate.reason, /identity/i)
  })

  await t.test('Engineer Gate blocks user when qualification is unverified or rejected', () => {
    const userProfile = {
      uid: 'eng-2',
      role: 'applicant',
      accountStatus: 'pending',
      verification: {
        identityStatus: 'VERIFIED',
        qualificationStatus: 'REJECTED',
        employmentStatus: 'VERIFIED',
        organizationId: 'dept-001',
      },
    }
    const gate = evaluateEngineerVerificationGate(userProfile, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.match(gate.reason, /qualification/i)
  })

  await t.test('Engineer Gate blocks user when employment is unverified', () => {
    const userProfile = {
      uid: 'eng-3',
      role: 'applicant',
      accountStatus: 'pending',
      verification: {
        identityStatus: 'VERIFIED',
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'PENDING_VERIFICATION',
        organizationId: 'dept-001',
      },
    }
    const gate = evaluateEngineerVerificationGate(userProfile, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.match(gate.reason, /employment/i)
  })

  await t.test('Engineer Gate blocks user when associated organization is NOT approved', () => {
    const userProfile = {
      uid: 'eng-4',
      role: 'applicant',
      accountStatus: 'pending',
      verification: {
        identityStatus: 'VERIFIED',
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'dept-002',
      },
    }
    const gate = evaluateEngineerVerificationGate(userProfile, pendingOrg)
    assert.equal(gate.isAllowed, false)
    assert.match(gate.reason, /not.*approved/i)
  })

  await t.test('Engineer Gate grants access ONLY when identity, qualification, employment are VERIFIED and organization is APPROVED', () => {
    const userProfile = {
      uid: 'eng-5',
      role: 'engineer',
      accountStatus: 'active',
      verification: {
        identityStatus: 'VERIFIED',
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'dept-001',
      },
    }
    const gate = evaluateEngineerVerificationGate(userProfile, approvedOrg)
    assert.equal(gate.isAllowed, true)
    assert.equal(gate.reason, null)
  })
})

test('Verification System: Field Surveyor Verification Gate (Degree Exemption)', async (t) => {
  const approvedOrg = {
    id: 'dept-001',
    name: 'State Electricity Board',
    status: 'Active',
    verificationStatus: 'APPROVED',
  }

  await t.test('Surveyor Gate verifies identity and employment WITHOUT requiring engineering degree', () => {
    const surveyorProfile = {
      uid: 'surv-1',
      role: 'field_surveyor',
      accountStatus: 'active',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'dept-001',
        qualificationStatus: 'NOT_SUBMITTED', // No degree required!
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyorProfile, approvedOrg)
    assert.equal(gate.isAllowed, true)
    assert.equal(gate.reason, null)
  })

  await t.test('Surveyor Gate blocks access if employment is unverified', () => {
    const surveyorProfile = {
      uid: 'surv-2',
      role: 'applicant',
      accountStatus: 'pending',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'PENDING_VERIFICATION',
        organizationId: 'dept-001',
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyorProfile, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.match(gate.reason, /employment/i)
  })
})

test('Verification System: Organization Approval Status Checks', async (t) => {
  await t.test('isOrganizationApproved returns true for APPROVED or Active status', () => {
    assert.equal(isOrganizationApproved({ verificationStatus: 'APPROVED' }), true)
    assert.equal(isOrganizationApproved({ status: 'Active', verificationStatus: 'APPROVED' }), true)
  })

  await t.test('isOrganizationApproved returns false for PENDING, REJECTED, SUSPENDED', () => {
    assert.equal(isOrganizationApproved({ verificationStatus: 'PENDING' }), false)
    assert.equal(isOrganizationApproved({ verificationStatus: 'REJECTED' }), false)
    assert.equal(isOrganizationApproved({ verificationStatus: 'SUSPENDED' }), false)
    assert.equal(isOrganizationApproved({ verificationStatus: 'NEEDS_INFORMATION' }), false)
    assert.equal(isOrganizationApproved(null), false)
  })
})

test('Verification System: Security Rules Configuration Verification', async (t) => {
  await t.test('database.rules.json contains verification_audit_logs with role checks', () => {
    const rulesPath = path.resolve('database.rules.json')
    const rulesContent = fs.readFileSync(rulesPath, 'utf8')
    const rules = JSON.parse(rulesContent)

    assert.ok(rules.rules.verification_audit_logs, 'verification_audit_logs node must exist')
    assert.ok(rules.rules.departments, 'departments node must exist')
    assert.ok(rules.rules.users, 'users node must exist')

    // Ensure applicant cannot self-approve role or status in users rule
    const userWriteRule = rules.rules.users.$uid['.write']
    assert.ok(userWriteRule.includes("newData.child('role').val() === 'applicant'"))
    assert.ok(userWriteRule.includes("newData.child('accountStatus').val() === 'pending'"))
  })

  await t.test('storage.rules protects verification documents by userId and super_admin', () => {
    const storagePath = path.resolve('storage.rules')
    const storageContent = fs.readFileSync(storagePath, 'utf8')

    assert.ok(
      storageContent.includes('/verification_documents/{userId}/{documentId}/{filename}'),
      'Must contain /verification_documents rule',
    )
    assert.ok(
      storageContent.includes('request.auth.uid == userId || isSuperAdmin()'),
      'Must enforce owner or super_admin access on verification documents',
    )
  })
})

test('Verification System: Super Admin Workspace & Pending Screen Integration', async (t) => {
  await t.test('PortalWorkspace renders VerificationDashboard for super-admin approvals', () => {
    const workspacePath = path.resolve('src/portals/PortalWorkspace.jsx')
    const workspaceContent = fs.readFileSync(workspacePath, 'utf8')

    assert.ok(
      workspaceContent.includes("import VerificationDashboard from './components/VerificationDashboard.jsx'"),
      'PortalWorkspace must import VerificationDashboard',
    )
    assert.ok(
      workspaceContent.includes("role === 'super-admin' && currentModule === 'approvals'"),
      'PortalWorkspace must render VerificationDashboard for super-admin approvals',
    )
    assert.ok(
      workspaceContent.includes("currentModule !== 'approvals'"),
      'PortalWorkspace must exclude approvals from generic DataTable',
    )
  })

  await t.test('AppRoutes wires PendingVerification at /pending-approval', () => {
    const routesPath = path.resolve('src/routes/AppRoutes.jsx')
    const routesContent = fs.readFileSync(routesPath, 'utf8')

    assert.ok(
      routesContent.includes("import('../pages/Auth/PendingVerification.jsx')"),
      'AppRoutes must import PendingVerification',
    )
    assert.ok(
      routesContent.includes('<Route path="/pending-approval" element={<PendingVerification />} />'),
      'AppRoutes must mount PendingVerification at /pending-approval',
    )
  })
})

test('Verification System: Super Admin Verification & Suspension Operations', async (t) => {
  const { reviewOrganizationVerification, reviewEngineerVerification } = await import('../services/firebase/verificationService.js')
  const { suspendUserProfile, reactivateUserProfile } = await import('../services/firebase/profileService.js')

  await t.test('reviewOrganizationVerification requires authenticated reviewer context', async () => {
    await assert.rejects(
      async () => {
        await reviewOrganizationVerification('dept-1', { action: 'APPROVE' }, null)
      },
      /Authentication required|Missing authenticated user context|caller/i,
    )
  })

  await t.test('reviewOrganizationVerification requires a valid review action', async () => {
    const adminUser = { uid: 'admin-1', role: 'super_admin' }
    await assert.rejects(
      async () => {
        await reviewOrganizationVerification('dept-1', { action: '' }, adminUser)
      },
      /Unknown review action/i,
    )
  })

  await t.test('reviewOrganizationVerification requires reason when suspending an organization', async () => {
    const adminUser = { uid: 'admin-1', role: 'super_admin' }
    await assert.rejects(
      async () => {
        await reviewOrganizationVerification('dept-1', { action: 'SUSPEND', reason: '' }, adminUser)
      },
      /A mandatory reason is required when suspending|A reason is required when suspending/i,
    )
  })

  await t.test('reviewOrganizationVerification requires reason when rejecting an organization', async () => {
    const adminUser = { uid: 'admin-1', role: 'super_admin' }
    await assert.rejects(
      async () => {
        await reviewOrganizationVerification('dept-1', { action: 'REJECT', reason: '' }, adminUser)
      },
      /A mandatory reason is required when rejecting|A rejection reason is required/i,
    )
  })

  await t.test('suspendUserProfile requires a non-empty suspension reason', async () => {
    const adminUser = { uid: 'admin-1', role: 'super_admin' }
    await assert.rejects(
      async () => {
        await suspendUserProfile('user-1', { reason: '   ' }, adminUser)
      },
      /A mandatory suspension reason is required/i,
    )
  })

  await t.test('suspendUserProfile strictly requires Super Admin authority', async () => {
    const regularUser = { uid: 'user-2', role: 'engineer' }
    await assert.rejects(
      async () => {
        await suspendUserProfile('user-1', { reason: 'Regulatory audit failed' }, regularUser)
      },
      /Only Super Administrators can suspend accounts/i,
    )
  })

  await t.test('reactivateUserProfile strictly requires Super Admin authority', async () => {
    const regularUser = { uid: 'user-2', role: 'engineer' }
    await assert.rejects(
      async () => {
        await reactivateUserProfile('user-1', { notes: 'Cleared' }, regularUser)
      },
      /Only Super Administrators can reactivate accounts/i,
    )
  })

  await t.test('reviewEngineerVerification requires authenticated reviewer context', async () => {
    await assert.rejects(
      async () => {
        await reviewEngineerVerification('user-1', { qualificationStatus: 'VERIFIED' }, null)
      },
      /Authentication required|Missing authenticated user context|caller/i,
    )
  })

  await t.test('submitOrganizationVerification strictly requires representative name and designation', async () => {
    const { submitOrganizationVerification } = await import('../services/firebase/verificationService.js')
    const applicantUser = { uid: 'applicant-1', email: 'officer@mseb.gov.in', displayName: 'Officer' }

    // Missing representative name and designation
    await assert.rejects(
      async () => {
        await submitOrganizationVerification({
          organizationName: 'Maharashtra State Electricity Board',
          category: 'electricity_department',
          officialEmail: 'officer@mseb.gov.in',
          officeAddress: 'Prakashgad, Bandra East',
          state: 'Maharashtra',
          district: 'Mumbai Suburban',
          authorizedRepresentativeName: '',
          authorizedRepresentativeDesignation: '',
          representativeName: '',
          representativeDesignation: '',
        }, [], applicantUser)
      },
      /Authorized representative name and designation are required/i,
    )

    // Missing representative designation only
    await assert.rejects(
      async () => {
        await submitOrganizationVerification({
          organizationName: 'Maharashtra State Electricity Board',
          category: 'electricity_department',
          officialEmail: 'officer@mseb.gov.in',
          officeAddress: 'Prakashgad, Bandra East',
          state: 'Maharashtra',
          district: 'Mumbai Suburban',
          authorizedRepresentativeName: 'Rajesh Sharma',
          authorizedRepresentativeDesignation: '',
          representativeName: 'Rajesh Sharma',
          representativeDesignation: '',
        }, [], applicantUser)
      },
      /Authorized representative name and designation are required/i,
    )
  })

  await t.test('PendingVerification.jsx includes inputs and validation for representative name and designation', () => {
    const pendingPath = path.resolve('src/pages/Auth/PendingVerification.jsx')
    const pendingContent = fs.readFileSync(pendingPath, 'utf8')

    assert.ok(
      pendingContent.includes('authorizedRepresentativeName'),
      'PendingVerification must contain authorizedRepresentativeName in state and inputs',
    )
    assert.ok(
      pendingContent.includes('authorizedRepresentativeDesignation'),
      'PendingVerification must contain authorizedRepresentativeDesignation in state and inputs',
    )
    assert.ok(
      pendingContent.includes('Authorized Representative Name *'),
      'PendingVerification must render required label for Authorized Representative Name',
    )
    assert.ok(
      pendingContent.includes('Authorized Representative Designation *'),
      'PendingVerification must render required label for Authorized Representative Designation',
    )
    assert.ok(
      pendingContent.includes('Authorized representative name and designation are required.'),
      'PendingVerification must validate representative name and designation before submission',
    )
  })

  await t.test('VerificationDashboard.jsx displays authorized representative name and designation in dossier and table', () => {
    const dashPath = path.resolve('src/portals/components/VerificationDashboard.jsx')
    const dashContent = fs.readFileSync(dashPath, 'utf8')

    assert.ok(
      dashContent.includes('authorizedRepresentativeName'),
      'VerificationDashboard must bind authorizedRepresentativeName',
    )
    assert.ok(
      dashContent.includes('authorizedRepresentativeDesignation'),
      'VerificationDashboard must bind authorizedRepresentativeDesignation',
    )
    assert.ok(
      dashContent.includes('AUTHORIZED REPRESENTATIVE'),
      'VerificationDashboard must render AUTHORIZED REPRESENTATIVE section in dossier',
    )
  })
})

// ============================================================================
// REGRESSION SUITE: ENGINEER QUALIFICATION & EMPLOYMENT APPROVAL WORKFLOWS
// ============================================================================

test('Verification System: Engineer Qualification & Employment Approval Workflows (Regression Suite)', async (t) => {
  // 1. Engineer user mapping preserves verification and organization IDs
  await t.test('1. Engineer user mapping preserves verification, organizationId, departmentId, and credentials', () => {
    const rawUsersMap = {
      'eng-user-1': {
        uid: 'eng-user-1',
        email: 'engineer@infravolt.gov.in',
        fullName: 'Aarav Patel',
        role: 'applicant',
        accountStatus: 'pending',
        organizationId: 'dept-maharashtra',
        departmentId: 'dept-maharashtra',
        organizationName: 'Maharashtra State Electricity Board',
        designation: 'Executive Electrical Engineer',
        employeeId: 'EMP-9081',
        qualification: 'B.Tech Electrical & Electronics',
        branch: 'Electrical & Electronics Engineering (EEE)',
        collegeName: 'Pune College of Engineering',
        graduationYear: 2021,
        yearsOfExperience: 4,
        verification: {
          qualificationStatus: 'PENDING',
          employmentStatus: 'PENDING',
          identityStatus: 'PENDING',
          qualification: 'B.Tech Electrical & Electronics',
          branch: 'Electrical & Electronics Engineering (EEE)',
          collegeName: 'Pune College of Engineering',
          graduationYear: 2021,
          yearsOfExperience: 4,
          organizationId: 'dept-maharashtra',
          organizationName: 'Maharashtra State Electricity Board',
          designation: 'Executive Electrical Engineer',
          employeeId: 'EMP-9081',
          documents: [
            { id: 'DOC-1', name: 'Degree_Certificate.pdf', type: 'application/pdf', category: 'Qualification' },
            { id: 'DOC-2', name: 'Appointment_Letter.pdf', type: 'application/pdf', category: 'Employment' },
          ],
        },
      },
    }

    const mapped = mapPlatformUsers(rawUsersMap)
    assert.equal(mapped.length, 1)
    const eng = mapped[0]

    assert.equal(eng.uid, 'eng-user-1')
    assert.equal(eng.name, 'Aarav Patel')
    assert.equal(eng.organizationId, 'dept-maharashtra')
    assert.equal(eng.departmentId, 'dept-maharashtra')
    assert.equal(eng.accountStatus, 'pending')
    assert.equal(eng.qualification, 'B.Tech Electrical & Electronics')
    assert.equal(eng.employeeId, 'EMP-9081')
    assert.ok(eng.verification, 'verification dossier must be preserved')
    assert.equal(eng.verification.qualificationStatus, 'PENDING')
    assert.equal(eng.verification.employmentStatus, 'PENDING')
    assert.equal(eng.verification.identityStatus, 'PENDING')
    assert.equal(eng.verification.organizationId, 'dept-maharashtra')
    assert.equal(eng.verification.documents.length, 2)
  })

  // 2. PENDING appears in pending filters and counts
  await t.test('2. PENDING status is recognized in pending status checks, counts, and filters', () => {
    assert.equal(isPendingStatus('PENDING'), true)
    assert.equal(isPendingStatus('PENDING_VERIFICATION'), true)
    assert.equal(isPendingStatus('UNDER_REVIEW'), true)
    assert.equal(isPendingStatus('VERIFIED'), false)
    assert.equal(isPendingStatus('APPROVED'), false)
    assert.equal(isPendingStatus('REJECTED'), false)
    assert.equal(isVerifiedStatus('VERIFIED'), true)
    assert.equal(isVerifiedStatus('PENDING'), false)

    assert.equal(normalizeVerificationStatus('PENDING'), VERIFICATION_STATUS.PENDING)
    assert.equal(normalizeVerificationStatus('PENDING_VERIFICATION'), VERIFICATION_STATUS.PENDING)
    assert.equal(normalizeVerificationStatus('UNDER_REVIEW'), VERIFICATION_STATUS.UNDER_REVIEW)
    assert.equal(normalizeVerificationStatus('VERIFIED'), VERIFICATION_STATUS.VERIFIED)

    const testUsers = [
      { id: 'u1', verification: { qualificationStatus: 'PENDING', employmentStatus: 'VERIFIED' } },
      { id: 'u2', verification: { qualificationStatus: 'PENDING_VERIFICATION', employmentStatus: 'PENDING' } },
      { id: 'u3', verification: { qualificationStatus: 'UNDER_REVIEW', employmentStatus: 'UNDER_REVIEW' } },
      { id: 'u4', verification: { qualificationStatus: 'VERIFIED', employmentStatus: 'VERIFIED' } },
    ]

    const pendingQualCount = testUsers.filter((u) => isPendingStatus(u.verification?.qualificationStatus)).length
    const pendingEmpCount = testUsers.filter((u) => isPendingStatus(u.verification?.employmentStatus)).length

    assert.equal(pendingQualCount, 3, 'All 3 pending variations (PENDING, PENDING_VERIFICATION, UNDER_REVIEW) must count toward pending qualifications')
    assert.equal(pendingEmpCount, 2, 'PENDING and UNDER_REVIEW must count toward pending employment')
  })

  // 3. Qualification approval persists after a Firebase snapshot refresh
  await t.test('3. Qualification approval persists after a Firebase snapshot refresh', () => {
    // Initial state before review
    const initialProfile = {
      uid: 'eng-42',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-mumbai',
      verification: {
        identityStatus: 'PENDING',
        qualificationStatus: 'PENDING',
        employmentStatus: 'PENDING',
        qualification: 'B.Tech Electrical',
        organizationId: 'org-mumbai',
      },
    }

    // Qualification approved
    const updatedProfile = {
      ...initialProfile,
      verification: {
        ...initialProfile.verification,
        qualificationStatus: 'VERIFIED',
      },
      updatedAt: Date.now(),
    }

    // Snapshot refresh simulation: mapPlatformUsers receives new RTDB snapshot
    const refreshedUsers = mapPlatformUsers({ 'eng-42': updatedProfile })
    assert.equal(refreshedUsers.length, 1)
    const refreshed = refreshedUsers[0]

    assert.equal(refreshed.verification.qualificationStatus, 'VERIFIED', 'Qualification status must remain VERIFIED after RTDB snapshot refresh')
    assert.equal(refreshed.verification.employmentStatus, 'PENDING', 'Employment status must remain PENDING')
    assert.equal(refreshed.verification.identityStatus, 'PENDING', 'Identity status must remain PENDING')
    assert.equal(refreshed.accountStatus, 'pending', 'Account must remain pending until all verifications are satisfied')
  })

  // 4. Employment approval persists after a Firebase snapshot refresh
  await t.test('4. Employment approval persists after a Firebase snapshot refresh', () => {
    const existingProfile = {
      uid: 'eng-42',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-mumbai',
      verification: {
        identityStatus: 'PENDING',
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'PENDING',
        qualification: 'B.Tech Electrical',
        organizationId: 'org-mumbai',
      },
    }

    // Employment approved
    const updatedProfile = {
      ...existingProfile,
      verification: {
        ...existingProfile.verification,
        employmentStatus: 'VERIFIED',
      },
      updatedAt: Date.now(),
    }

    const refreshedUsers = mapPlatformUsers({ 'eng-42': updatedProfile })
    const refreshed = refreshedUsers[0]

    assert.equal(refreshed.verification.qualificationStatus, 'VERIFIED', 'Qualification status must remain VERIFIED')
    assert.equal(refreshed.verification.employmentStatus, 'VERIFIED', 'Employment status must remain VERIFIED after snapshot refresh')
  })

  // 5. Approved organization resolves correctly in Employment Dossier
  await t.test('5. Approved organization resolves correctly in Employment Dossier using authoritative ID', () => {
    const mockDepartments = [
      {
        id: 'dept-western-01',
        departmentId: 'dept-western-01',
        name: 'Western Regional Electricity Grid',
        verificationStatus: 'APPROVED',
        status: 'Active',
      },
      {
        id: 'dept-pending-02',
        departmentId: 'dept-pending-02',
        name: 'Southern Power Distribution',
        verificationStatus: 'PENDING',
        status: 'Pending',
      },
    ]

    // Engineer associated with approved organization
    const engineerWithApprovedOrg = {
      uid: 'eng-1',
      organizationId: 'dept-western-01',
      verification: {
        organizationId: 'dept-western-01',
      },
    }

    const res1 = resolveEngineerOrganization(engineerWithApprovedOrg, mockDepartments)
    assert.equal(res1.orgId, 'dept-western-01')
    assert.equal(res1.organization.name, 'Western Regional Electricity Grid')
    assert.equal(res1.isApproved, true)
    assert.equal(res1.error, null)

    // Engineer associated with pending organization
    const engineerWithPendingOrg = {
      uid: 'eng-2',
      organizationId: 'dept-pending-02',
    }

    const res2 = resolveEngineerOrganization(engineerWithPendingOrg, mockDepartments)
    assert.equal(res2.orgId, 'dept-pending-02')
    assert.equal(res2.isApproved, false)
    assert.equal(res2.error, null)

    // Engineer with unresolvable organization ID shows diagnostic message
    const engineerWithMissingOrg = {
      uid: 'eng-3',
      organizationId: 'dept-non-existent-999',
    }

    const res3 = resolveEngineerOrganization(engineerWithMissingOrg, mockDepartments)
    assert.equal(res3.orgId, 'dept-non-existent-999')
    assert.equal(res3.organization, null)
    assert.equal(res3.isApproved, false)
    assert.match(res3.error, /was not found in the approved organization registry/)
  })

  // 6. Qualification approval alone does not incorrectly activate an engineer
  await t.test('6. Qualification approval alone does not incorrectly activate an engineer', () => {
    const approvedOrg = { id: 'org-1', name: 'Power Corp', verificationStatus: 'APPROVED', status: 'Active' }
    const engineerProfile = {
      uid: 'eng-101',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-1',
      verification: {
        identityStatus: 'PENDING',
        qualificationStatus: 'VERIFIED', // Qualification is approved
        employmentStatus: 'PENDING',    // Employment is still pending
      },
    }

    const gate = evaluateEngineerVerificationGate(engineerProfile, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.equal(gate.isEligible, false)
    assert.ok(gate.missingRequirements.some((r) => r.includes('Identity')), 'Gate must report pending identity')
    assert.ok(gate.missingRequirements.some((r) => r.includes('employment')), 'Gate must report pending employment')
  })

  // 7. Employment approval alone does not incorrectly activate an engineer
  await t.test('7. Employment approval alone does not incorrectly activate an engineer', () => {
    const approvedOrg = { id: 'org-1', name: 'Power Corp', verificationStatus: 'APPROVED', status: 'Active' }
    const engineerProfile = {
      uid: 'eng-102',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-1',
      verification: {
        identityStatus: 'PENDING',       // Identity is still pending
        qualificationStatus: 'PENDING', // Qualification is still pending
        employmentStatus: 'VERIFIED',   // Employment is approved
      },
    }

    const gate = evaluateEngineerVerificationGate(engineerProfile, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.equal(gate.isEligible, false)
    assert.ok(gate.missingRequirements.some((r) => r.includes('Identity')), 'Gate must report pending identity')
    assert.ok(gate.missingRequirements.some((r) => r.includes('qualification')), 'Gate must report pending qualification')
  })

  // 8. Full activation occurs only when every legitimate required verification is satisfied
  await t.test('8. Full activation occurs only when every legitimate required verification is satisfied', () => {
    const approvedOrg = { id: 'org-1', name: 'Power Corp', verificationStatus: 'APPROVED', status: 'Active' }
    const unapprovedOrg = { id: 'org-1', name: 'Power Corp', verificationStatus: 'PENDING', status: 'Pending' }

    // Fully satisfied engineer profile
    const fullyVerifiedProfile = {
      uid: 'eng-103',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-1',
      verification: {
        identityStatus: 'VERIFIED',
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    }

    // Case 8A: All 3 axes verified AND organization is approved -> SUCCESS
    const gatePassed = evaluateEngineerVerificationGate(fullyVerifiedProfile, approvedOrg)
    assert.equal(gatePassed.isAllowed, true)
    assert.equal(gatePassed.missingRequirements.length, 0)

    // Case 8B: All 3 axes verified BUT organization is unapproved -> BLOCKED
    const gateBlockedByOrg = evaluateEngineerVerificationGate(fullyVerifiedProfile, unapprovedOrg)
    assert.equal(gateBlockedByOrg.isAllowed, false)
    assert.ok(gateBlockedByOrg.missingRequirements.some((r) => r.includes('not yet verified and approved')))

    // Case 8C: Suspended account -> BLOCKED even if all verifications exist
    const suspendedProfile = { ...fullyVerifiedProfile, accountStatus: 'suspended' }
    const gateBlockedBySuspension = evaluateEngineerVerificationGate(suspendedProfile, approvedOrg)
    assert.equal(gateBlockedBySuspension.isAllowed, false)
    assert.match(gateBlockedBySuspension.reason, /suspended/)
  })

  // 9. Identity verification cannot be bypassed through email verification
  await t.test('9. Identity verification cannot be bypassed through email verification', () => {
    const approvedOrg = { id: 'org-1', name: 'Power Corp', verificationStatus: 'APPROVED', status: 'Active' }

    const userWithVerifiedEmailOnly = {
      uid: 'eng-104',
      emailVerified: true, // Auth email is verified!
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-1',
      verification: {
        identityStatus: 'PENDING', // Identity credential has NOT been verified
        qualificationStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
      },
    }

    const gate = evaluateEngineerVerificationGate(userWithVerifiedEmailOnly, approvedOrg)
    assert.equal(gate.isAllowed, false, 'emailVerified: true must NOT bypass the identity verification requirement')
    assert.ok(gate.missingRequirements.some((r) => r.includes('Identity verification is pending approval')))
  })

  // 10. Organization Verification continues working exactly as before
  await t.test('10. Organization Verification continues working exactly as before', async () => {
    // Status evaluation contracts
    assert.equal(isOrganizationApproved({ verificationStatus: 'APPROVED' }), true)
    assert.equal(isOrganizationApproved({ status: 'active' }), true)
    assert.equal(isOrganizationApproved({ verificationStatus: 'PENDING' }), false)
    assert.equal(isOrganizationApproved({ verificationStatus: 'REJECTED' }), false)
    assert.equal(isOrganizationApproved({ verificationStatus: 'SUSPENDED' }), false)
    assert.equal(isOrganizationApproved({ status: 'suspended' }), false)

    // Rejection requires reason
    await assert.rejects(
      async () => {
        await reviewOrganizationVerification('dept-1', { action: 'REJECT', reason: '' }, { uid: 'admin', role: 'super_admin' })
      },
      /mandatory reason is required/,
    )

    // Suspension requires reason
    await assert.rejects(
      async () => {
        await reviewOrganizationVerification('dept-1', { action: 'SUSPEND', reason: '' }, { uid: 'admin', role: 'super_admin' })
      },
      /mandatory reason is required/,
    )
  })
})

test('Verification System: Field Surveyor Professional Verification & Dispatch Integration', async (t) => {
  const approvedOrg = { id: 'org-mh-1', name: 'Maharashtra State Electricity Distribution', verificationStatus: 'APPROVED', status: 'Active' }
  const unapprovedOrg = { id: 'org-mh-2', name: 'Unapproved Power Ltd', verificationStatus: 'PENDING', status: 'Pending' }

  await t.test('1. Identity document types provide recognized photo identification formats', () => {
    assert.ok(Array.isArray(IDENTITY_DOCUMENT_TYPES))
    assert.ok(IDENTITY_DOCUMENT_TYPES.length >= 4)
    assert.ok(IDENTITY_DOCUMENT_TYPES.some((d) => d.includes('National ID') || d.includes('Aadhaar')))
    assert.ok(IDENTITY_DOCUMENT_TYPES.some((d) => d.includes('Voter ID')))
    assert.ok(IDENTITY_DOCUMENT_TYPES.some((d) => d.includes('Passport')))
    assert.ok(IDENTITY_DOCUMENT_TYPES.some((d) => d.includes('Licence') || d.includes('License')))
  })

  await t.test('2. Degree exemption: Field Surveyor gate verifies identity and employment without degree', () => {
    const surveyor = {
      uid: 'srv-101',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'org-mh-1',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        qualificationStatus: 'NOT_SUBMITTED', // Degree exempt
        organizationId: 'org-mh-1',
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyor, approvedOrg)
    assert.equal(gate.isAllowed, true)
    assert.equal(gate.isEligible, true)
    assert.equal(gate.missingRequirements.length, 0)
  })

  await t.test('3. Gate blocks Field Surveyor when identity is unverified or pending', () => {
    const surveyor = {
      uid: 'srv-102',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-mh-1',
      verification: {
        identityStatus: 'PENDING',
        employmentStatus: 'VERIFIED',
        organizationId: 'org-mh-1',
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyor, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.ok(gate.missingRequirements.some((r) => r.toLowerCase().includes('identity')))
  })

  await t.test('4. Gate blocks Field Surveyor when employment authorization is unverified or pending', () => {
    const surveyor = {
      uid: 'srv-103',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-mh-1',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'PENDING',
        organizationId: 'org-mh-1',
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyor, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.ok(gate.missingRequirements.some((r) => r.toLowerCase().includes('employment')))
  })

  await t.test('5. Gate blocks Field Surveyor when associated organization is not approved', () => {
    const surveyor = {
      uid: 'srv-104',
      role: 'applicant',
      accountStatus: 'pending',
      organizationId: 'org-mh-2',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'org-mh-2',
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyor, unapprovedOrg)
    assert.equal(gate.isAllowed, false)
    assert.ok(gate.missingRequirements.some((r) => r.toLowerCase().includes('organization')))
  })

  await t.test('6. Gate blocks suspended Field Surveyor regardless of verification flags', () => {
    const surveyor = {
      uid: 'srv-105',
      role: 'field_surveyor',
      accountStatus: 'suspended',
      organizationId: 'org-mh-1',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'org-mh-1',
      },
    }
    const gate = evaluateSurveyorVerificationGate(surveyor, approvedOrg)
    assert.equal(gate.isAllowed, false)
    assert.match(gate.reason, /suspended/i)
  })

  await t.test('7. submitSurveyorVerification enforces authenticated caller and validation constraints', async () => {
    // Unauthenticated caller
    await assert.rejects(
      async () => {
        await submitSurveyorVerification({ fullName: 'John Doe', organizationId: 'org-mh-1' }, [], null)
      },
      /Authentication required|Missing authenticated user context/i,
    )

    // Missing full name
    await assert.rejects(
      async () => {
        await submitSurveyorVerification({ fullName: '', organizationId: 'org-mh-1' }, [], { uid: 'u1' })
      },
      /Full legal name is required/i,
    )

    // Missing organization ID
    await assert.rejects(
      async () => {
        await submitSurveyorVerification({ fullName: 'John Doe', organizationId: '' }, [], { uid: 'u1' })
      },
      /approved Electricity Department or Private Electricity Organization must be selected/i,
    )
  })

  await t.test('8. reviewSurveyorVerification strictly requires Super Admin authority', async () => {
    await assert.rejects(
      async () => {
        await reviewSurveyorVerification('srv-1', { action: 'APPROVE' }, { uid: 'eng-1', role: 'engineer' })
      },
      /Only Super Admin can perform full engineering qualification reviews|Unauthorized/i,
    )
  })

  await t.test('9. reviewSurveyorVerification rejection strictly requires mandatory reason', async () => {
    await assert.rejects(
      async () => {
        await reviewSurveyorVerification('srv-1', { action: 'REJECT', rejectionReason: '' }, { uid: 'admin', role: 'super_admin' })
      },
      /mandatory reason is required/i,
    )
  })

  await t.test('10. PendingVerification.jsx renders all 3 options and Field Surveyor steps', () => {
    const pendingPath = path.resolve('src/pages/Auth/PendingVerification.jsx')
    const content = fs.readFileSync(pendingPath, 'utf8')

    // All three options must be available on the same page
    assert.ok(content.includes('Engineer Verification'), 'Option 1 must exist')
    assert.ok(content.includes('Organization / Department Verification'), 'Option 2 must exist')
    assert.ok(content.includes('Field Surveyor Verification'), 'Option 3 must exist')
    assert.ok(content.includes('surveyor_form'), 'surveyor_form tab must exist')

    // Field Surveyor Form: Step 1, Step 2, Step 3
    assert.ok(content.includes('Step 1: Organization Association & Employment'), 'Step 1 must be present')
    assert.ok(content.includes('Official Designation'), 'Official designation field must be present')
    assert.ok(content.includes('Employee ID / Badge Number'), 'Employee ID field must be present')
    assert.ok(content.includes('Employment Proof Document'), 'Employment proof upload must be present')

    assert.ok(content.includes('Step 2: Identity Verification'), 'Step 2 must be present')
    assert.ok(content.includes('Full Name'), 'Full name field must be present')
    assert.ok(content.includes('Identity Document Type'), 'Identity document type field must be present')
    assert.ok(content.includes('Identity Document Upload'), 'Identity document upload must be present')

    assert.ok(content.includes('Step 3: Verification Summary & Submission'), 'Step 3 must be present')
    assert.ok(content.includes('Submit Field Surveyor Verification Dossier'), 'Submit button must be present')
  })

  await t.test('11. VerificationDashboard.jsx supports Field Surveyor review and role track badge', () => {
    const dashboardPath = path.resolve('src/portals/components/VerificationDashboard.jsx')
    const content = fs.readFileSync(dashboardPath, 'utf8')

    assert.ok(content.includes('Field Surveyor'), 'Field Surveyor label must exist in dashboard')
    assert.ok(content.includes('Approve Field Surveyor'), 'Approve Field Surveyor action must exist')
    assert.ok(content.includes('identityDocType'), 'Identity document type must be displayed in dossier')
    assert.ok(content.includes('identityDocVerified'), 'Identity proof checklist item must exist')
  })

  await t.test('12. Existing Engineer and Organization Verification continue working unmodified', () => {
    const pendingPath = path.resolve('src/pages/Auth/PendingVerification.jsx')
    const content = fs.readFileSync(pendingPath, 'utf8')

    // Engineer verification components
    assert.ok(content.includes('submitEngineerVerification'), 'submitEngineerVerification must be preserved')
    assert.ok(content.includes('handleSubmitEngineerDossier'), 'handleSubmitEngineerDossier must be preserved')
    assert.ok(content.includes('ENGINEERING_BRANCHES'), 'ENGINEERING_BRANCHES must be preserved')
    assert.ok(content.includes('QUALIFICATION_TYPES'), 'QUALIFICATION_TYPES must be preserved')

    // Organization verification components
    assert.ok(content.includes('submitOrganizationVerification'), 'submitOrganizationVerification must be preserved')
    assert.ok(content.includes('handleSubmitOrganizationDossier'), 'handleSubmitOrganizationDossier must be preserved')
    assert.ok(content.includes('ORGANIZATION_CATEGORIES'), 'ORGANIZATION_CATEGORIES must be preserved')
  })
})
