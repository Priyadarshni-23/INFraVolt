import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
  canUserDeleteDocument,
  canUserReadDocument,
  canUserUploadDocument,
  checkDocumentPermission,
  classifyStorageError,
  filterDocuments,
  generateDocumentId,
  generateStoragePath,
  MAX_DOCUMENT_FILE_SIZE_BYTES,
  uploadDocument,
  validateDocumentFile,
  validateDocumentMetadata,
} from '../services/firebase/documentService.js'

test('1. Document File Validation: accepts all permitted MIME types and extensions', () => {
  const testFiles = [
    { name: 'technical-spec.pdf', type: 'application/pdf', size: 1024 * 500 },
    { name: 'pole-photo.jpg', type: 'image/jpeg', size: 1024 * 1024 },
    { name: 'ground-inspection.jpeg', type: 'image/jpeg', size: 1024 * 200 },
    { name: 'transformer-bushing.png', type: 'image/png', size: 1024 * 800 },
    { name: 'thermal-scan.webp', type: 'image/webp', size: 1024 * 350 },
    { name: 'legacy-clearance.doc', type: 'application/msword', size: 1024 * 120 },
    { name: 'design-proposal.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 1024 * 250 },
    { name: 'rates-sheet.xls', type: 'application/vnd.ms-excel', size: 1024 * 80 },
    { name: 'boq-estimate.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 1024 * 320 },
  ]

  for (const f of testFiles) {
    const res = validateDocumentFile(f)
    assert.equal(res.isValid, true)
    assert.equal(res.sanitizedFilename, f.name)
    assert.equal(res.fileSize, f.size)
  }
})

test('2. Document File Validation: rejects unsupported formats and empty files', () => {
  // Reject unsupported extension
  assert.throws(() => {
    validateDocumentFile({ name: 'script.exe', type: 'application/x-msdownload', size: 1000 })
  }, /Unsupported file format "\.exe"/)

  assert.throws(() => {
    validateDocumentFile({ name: 'archive.zip', type: 'application/zip', size: 5000 })
  }, /Unsupported file format "\.zip"/)

  // Reject empty file
  assert.throws(() => {
    validateDocumentFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 })
  }, /Uploaded file cannot be empty/)

  // Reject missing file or filename
  assert.throws(() => {
    validateDocumentFile(null)
  }, /file object is required/)

  assert.throws(() => {
    validateDocumentFile({ name: '', size: 500 })
  }, /valid filename/)
})

test('3. Document File Validation: enforces 15MB file size limit', () => {
  const exactLimit = { name: 'large-drawing.pdf', type: 'application/pdf', size: MAX_DOCUMENT_FILE_SIZE_BYTES }
  const valid = validateDocumentFile(exactLimit)
  assert.equal(valid.isValid, true)

  const overLimit = { name: 'huge-video.pdf', type: 'application/pdf', size: MAX_DOCUMENT_FILE_SIZE_BYTES + 1024 }
  assert.throws(() => {
    validateDocumentFile(overLimit)
  }, /exceeds maximum allowed limit of 15 MB/)
})

test('4. Document File Validation: detects and prevents MIME type spoofing', () => {
  // Extension says .pdf but MIME says image/jpeg
  assert.throws(() => {
    validateDocumentFile({ name: 'malicious.pdf', type: 'image/jpeg', size: 1024 })
  }, /MIME type mismatch/)

  // Extension says .png but MIME says application/pdf
  assert.throws(() => {
    validateDocumentFile({ name: 'fake-image.png', type: 'application/pdf', size: 1024 })
  }, /MIME type mismatch/)
})

test('5. Document File Validation: sanitizes path traversals and illegal characters', () => {
  const dirty = { name: '../../etc/passwd.pdf', type: 'application/pdf', size: 1024 }
  const res = validateDocumentFile(dirty)
  assert.equal(res.sanitizedFilename, '____etc_passwd.pdf')
  assert.ok(!res.sanitizedFilename.includes('../'))
  assert.ok(!res.sanitizedFilename.includes('/'))
})

test('6. Document Metadata Validation: enforces valid entity and recognized categories', () => {
  const validMeta = {
    relatedEntityType: 'infrastructure',
    relatedEntityId: 'MH-P-10482',
    category: 'Infrastructure Documents',
    description: 'Foundation concrete testing report',
  }
  const result = validateDocumentMetadata(validMeta)
  assert.equal(result.entityType, 'infrastructure')
  assert.equal(result.entityId, 'MH-P-10482')
  assert.equal(result.category, 'Infrastructure Documents')

  // Reject missing entity type
  assert.throws(() => {
    validateDocumentMetadata({ relatedEntityId: 'MH-P-10482', category: 'Infrastructure Documents' })
  }, /Related entity type.*is required/)

  // Reject missing entity ID
  assert.throws(() => {
    validateDocumentMetadata({ relatedEntityType: 'projects', category: 'Project Documents' })
  }, /Related entity ID.*is required/)

  // Reject unrecognized category
  assert.throws(() => {
    validateDocumentMetadata({ relatedEntityType: 'infrastructure', relatedEntityId: 'MH-P-10482', category: 'Random Fake Category' })
  }, /Invalid category/)
})

test('7. Storage path and Document ID generation: enforces canonical hierarchy', () => {
  const docId = generateDocumentId()
  assert.ok(docId.startsWith('DOC-'))
  assert.ok(docId.length > 15)

  const pathResult = generateStoragePath('infrastructure', 'MH-P-10482', docId, 'pole-lean-photo.jpg')
  assert.equal(pathResult, `documents/infrastructure/MH-P-10482/${docId}/pole-lean-photo.jpg`)

  const surveyPhotoPath = generateStoragePath('surveys', 'SVY-ASG-0881', docId, 'street-evidence.jpg')
  assert.equal(surveyPhotoPath, `documents/surveys/SVY-ASG-0881/${docId}/street-evidence.jpg`)

  // Sanitizes special characters in entityId and filename
  const dirtyPath = generateStoragePath('projects', 'PRJ/2401', 'DOC-123', 'sub/draw..ing.pdf')
  assert.equal(dirtyPath, 'documents/projects/PRJ_2401/DOC-123/sub_draw_ing.pdf')
})

test('8. Authorization: verifies upload permissions by role and account status', () => {
  const superAdmin = { uid: 'USR-SA', role: 'Super Admin', accountStatus: 'active' }
  const deptAdmin = { uid: 'USR-DA', role: 'Department admin', accountStatus: 'active', departmentId: 'ED-01' }
  const engineer = { uid: 'USR-ENG', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }
  const surveyor = { uid: 'USR-SRV', role: 'Field surveyor', accountStatus: 'active', departmentId: 'ED-01' }
  const suspendedUser = { uid: 'USR-SUS', role: 'Engineer', accountStatus: 'suspended' }
  const pendingUser = { uid: 'USR-PND', role: 'Applicant', accountStatus: 'pending' }

  // Super Admin can upload for any entity
  assert.equal(canUserUploadDocument(superAdmin, 'infrastructure'), true)
  assert.equal(canUserUploadDocument(superAdmin, 'projects'), true)
  assert.equal(canUserUploadDocument(superAdmin, 'surveys'), true)

  // Department Admin can upload for departmental entities
  assert.equal(canUserUploadDocument(deptAdmin, 'infrastructure'), true)
  assert.equal(canUserUploadDocument(deptAdmin, 'projects'), true)

  // Engineer can upload for engineering and infrastructure
  assert.equal(canUserUploadDocument(engineer, 'infrastructure'), true)
  assert.equal(canUserUploadDocument(engineer, 'projects'), true)
  assert.equal(canUserUploadDocument(engineer, 'feasibility'), true)

  // Surveyor can ONLY upload for surveys and assignments
  assert.equal(canUserUploadDocument(surveyor, 'surveys'), true)
  assert.equal(canUserUploadDocument(surveyor, 'assignments'), true)
  assert.equal(canUserUploadDocument(surveyor, 'infrastructure'), false)
  assert.equal(canUserUploadDocument(surveyor, 'projects'), false)

  // Inactive or suspended accounts cannot upload anything
  assert.equal(canUserUploadDocument(suspendedUser, 'infrastructure'), false)
  assert.equal(canUserUploadDocument(pendingUser, 'surveys'), false)
  assert.equal(canUserUploadDocument(null, 'surveys'), false)
})

test('9. Authorization: verifies delete permissions by role and ownership', () => {
  const superAdmin = { uid: 'USR-SA', role: 'Super Admin', accountStatus: 'active' }
  const deptAdmin = { uid: 'USR-DA', role: 'Department admin', accountStatus: 'active', departmentId: 'ED-01' }
  const engineerUploader = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }
  const otherEngineer = { uid: 'USR-ENG-2', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-02' }

  const doc = {
    documentId: 'DOC-101',
    uploadedBy: 'USR-ENG-1',
    departmentId: 'ED-01',
    relatedEntityType: 'infrastructure',
    relatedEntityId: 'MH-P-10482',
  }

  // Super Admin and Dept Admin can delete
  assert.equal(canUserDeleteDocument(doc, superAdmin), true)
  assert.equal(canUserDeleteDocument(doc, deptAdmin), true)

  // Uploader can delete their own document
  assert.equal(canUserDeleteDocument(doc, engineerUploader), true)

  // Other engineer cannot delete another user's document
  assert.equal(canUserDeleteDocument(doc, otherEngineer), false)
})

test('10. Client-side filtering: supports query search, category, and entity matching', () => {
  const sampleDocs = [
    { documentId: 'D1', filename: 'pole-inspection.pdf', category: 'Infrastructure Documents', relatedEntityType: 'infrastructure', relatedEntityId: 'MH-P-10482', description: 'Visual check' },
    { documentId: 'D2', filename: 'boq-estimate.xlsx', category: 'Project Documents', relatedEntityType: 'projects', relatedEntityId: 'PRJ-2401', description: 'Bill of quantities' },
    { documentId: 'D3', filename: 'ground-photo.jpg', category: 'Survey Evidence', relatedEntityType: 'surveys', relatedEntityId: 'SVY-4108', description: 'Lean angle' },
  ]

  // Filter by search query
  const bySearch = filterDocuments(sampleDocs, { search: 'estimate' })
  assert.equal(bySearch.length, 1)
  assert.equal(bySearch[0].documentId, 'D2')

  // Filter by category
  const byCat = filterDocuments(sampleDocs, { category: 'Infrastructure Documents' })
  assert.equal(byCat.length, 1)
  assert.equal(byCat[0].documentId, 'D1')

  // Filter by entity
  const byEntity = filterDocuments(sampleDocs, { entityType: 'surveys', entityId: 'SVY-4108' })
  assert.equal(byEntity.length, 1)
  assert.equal(byEntity[0].documentId, 'D3')
})

test('11. Static AST analysis of database.rules.json for /documents security schema', () => {
  const rulesPath = path.resolve(process.cwd(), 'database.rules.json')
  assert.ok(fs.existsSync(rulesPath), 'database.rules.json must exist')

  const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const docRules = parsed.rules.documents

  assert.ok(docRules, 'documents root rule must exist')
  assert.ok(docRules['.read'].includes("accountStatus').val() === 'active'"), 'Enforces active account on read')
  assert.ok(Array.isArray(docRules['.indexOn']), 'Must define indexes')
  assert.ok(docRules['.indexOn'].includes('relatedEntityType'), 'Index on relatedEntityType')
  assert.ok(docRules['.indexOn'].includes('relatedEntityId'), 'Index on relatedEntityId')
  assert.ok(docRules['.indexOn'].includes('uploadedBy'), 'Index on uploadedBy')

  const childRule = docRules.$documentId
  assert.ok(childRule['.write'].includes('uploadedBy'), 'Enforces uploadedBy on write')
  assert.ok(childRule['.validate'].includes('hasChildren'), 'Enforces required schema children')
})

test('12. Static validation of storage.rules for path restrictions and file size limit', () => {
  const storagePath = path.resolve(process.cwd(), 'storage.rules')
  assert.ok(fs.existsSync(storagePath), 'storage.rules must exist')

  const rulesText = fs.readFileSync(storagePath, 'utf8')
  assert.ok(rulesText.includes('service firebase.storage'), 'Storage service definition')
  assert.ok(rulesText.includes('/documents/{entityType}/{entityId}/{documentId}/{filename}'), 'Matches organized storage path')
  assert.ok(rulesText.includes('15 * 1024 * 1024'), 'Enforces 15MB file size limit')
  assert.ok(rulesText.includes('application/pdf'), 'Allows PDF')
  assert.ok(rulesText.includes('image/jpeg'), 'Allows JPEG')
  assert.ok(rulesText.includes('image/png'), 'Allows PNG')
  assert.ok(rulesText.includes('application/vnd.openxmlformats-officedocument'), 'Allows Office formats')
})

test('13. Read Authorization: enforces entity-scoped read access across all 4 roles and denies inactive accounts', () => {
  const superAdmin = { uid: 'USR-SA', role: 'Super Admin', accountStatus: 'active' }
  const deptAdmin = { uid: 'USR-DA', role: 'Department admin', accountStatus: 'active', departmentId: 'ED-01' }
  const engineer = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }
  const surveyor = { uid: 'USR-SRV-1', role: 'Field surveyor', accountStatus: 'active', departmentId: 'ED-01' }
  const applicant = { uid: 'USR-APP', role: 'Applicant', accountStatus: 'pending' }
  const suspendedUser = { uid: 'USR-SUS', role: 'Engineer', accountStatus: 'suspended' }

  const infraDoc = { documentId: 'D-INF', relatedEntityType: 'infrastructure', relatedEntityId: 'INF-1', uploadedBy: 'USR-ENG-1', departmentId: 'ED-01' }
  const projDoc = { documentId: 'D-PRJ', relatedEntityType: 'projects', relatedEntityId: 'PRJ-1', uploadedBy: 'USR-ENG-2', departmentId: 'ED-01' }
  const deptDoc = { documentId: 'D-DPT', relatedEntityType: 'departments', relatedEntityId: 'ED-1', uploadedBy: 'USR-DA', departmentId: 'ED-01' }
  const surveyDoc = { documentId: 'D-SVY', relatedEntityType: 'surveys', relatedEntityId: 'SVY-1', uploadedBy: 'USR-SRV-1', departmentId: 'ED-01' }
  const otherSurveyDoc = { documentId: 'D-SVY-2', relatedEntityType: 'surveys', relatedEntityId: 'SVY-2', uploadedBy: 'USR-SRV-2', departmentId: 'ED-02' }

  // Super Admin can read all entity documents
  assert.equal(canUserReadDocument(infraDoc, superAdmin), true)
  assert.equal(canUserReadDocument(projDoc, superAdmin), true)
  assert.equal(canUserReadDocument(deptDoc, superAdmin), true)
  assert.equal(canUserReadDocument(surveyDoc, superAdmin), true)

  // Department Admin can read all departmental and operational records
  assert.equal(canUserReadDocument(infraDoc, deptAdmin), true)
  assert.equal(canUserReadDocument(projDoc, deptAdmin), true)
  assert.equal(canUserReadDocument(deptDoc, deptAdmin), true)
  assert.equal(canUserReadDocument(surveyDoc, deptAdmin), true)

  // Engineer can read infrastructure, projects, and surveys, but NOT private department documents
  assert.equal(canUserReadDocument(infraDoc, engineer), true)
  assert.equal(canUserReadDocument(projDoc, engineer), true)
  assert.equal(canUserReadDocument(surveyDoc, engineer), true)
  assert.equal(canUserReadDocument(deptDoc, engineer), false)

  // Field Surveyor can read surveys and their own uploads, but NOT infrastructure, projects, or departments
  assert.equal(canUserReadDocument(surveyDoc, surveyor), true)
  assert.equal(canUserReadDocument(otherSurveyDoc, surveyor), false)
  assert.equal(canUserReadDocument(infraDoc, surveyor), false)
  assert.equal(canUserReadDocument(projDoc, surveyor), false)
  assert.equal(canUserReadDocument(deptDoc, surveyor), false)

  // Inactive / pending / suspended / unauthenticated denied all read access
  assert.equal(canUserReadDocument(surveyDoc, applicant), false)
  assert.equal(canUserReadDocument(infraDoc, suspendedUser), false)
  assert.equal(canUserReadDocument(infraDoc, null), false)
})

test('14. Cross-Entity Document Access Denial: prevents unauthorized role and entity combinations', () => {
  const surveyor = { uid: 'USR-SRV-1', role: 'Field surveyor', accountStatus: 'active', departmentId: 'ED-01' }
  const engineer = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }

  // Field Surveyor cross-entity upload attempts are strictly denied
  assert.equal(canUserUploadDocument(surveyor, 'infrastructure'), false)
  assert.equal(canUserUploadDocument(surveyor, 'projects'), false)
  assert.equal(canUserUploadDocument(surveyor, 'departments'), false)
  assert.equal(canUserUploadDocument(surveyor, 'feasibility'), false)

  // Engineer cannot upload to departments
  assert.equal(canUserUploadDocument(engineer, 'departments'), false)

  // Engineer can upload to legitimate engineering entities
  assert.equal(canUserUploadDocument(engineer, 'infrastructure'), true)
  assert.equal(canUserUploadDocument(engineer, 'projects'), true)
  assert.equal(canUserUploadDocument(engineer, 'feasibility'), true)
  assert.equal(canUserUploadDocument(engineer, 'technical_remarks'), true)
  assert.equal(canUserUploadDocument(engineer, 'underground_utilities'), true)
  assert.equal(canUserUploadDocument(engineer, 'soil_flood_assessments'), true)
})

test('15. Frontend checkDocumentPermission Helper: returns structured authorization outcomes', () => {
  const superAdmin = { uid: 'USR-SA', role: 'Super Admin', accountStatus: 'active' }
  const surveyor = { uid: 'USR-SRV-1', role: 'Field surveyor', accountStatus: 'active', departmentId: 'ED-01' }
  const doc = { documentId: 'D-1', relatedEntityType: 'projects', uploadedBy: 'USR-ENG-1' }

  // Allowed read for Super Admin
  const adminRead = checkDocumentPermission(doc, superAdmin, 'read')
  assert.equal(adminRead.allowed, true)

  // Denied read for Surveyor on project document
  const surveyorRead = checkDocumentPermission(doc, surveyor, 'read')
  assert.equal(surveyorRead.allowed, false)
  assert.ok(surveyorRead.reason.includes('do not have permission'))

  // Denied upload for Surveyor on infrastructure
  const surveyorUpload = checkDocumentPermission('infrastructure', surveyor, 'upload')
  assert.equal(surveyorUpload.allowed, false)
  assert.ok(surveyorUpload.reason.includes('not authorized to upload'))

  // Allowed upload for Surveyor on surveys
  const surveyorSurveyUpload = checkDocumentPermission('surveys', surveyor, 'upload')
  assert.equal(surveyorSurveyUpload.allowed, true)

  // Denied delete for unauthorized user
  const otherSurveyor = { uid: 'USR-SRV-2', role: 'Field surveyor', accountStatus: 'active' }
  const surveyorDelete = checkDocumentPermission(doc, otherSurveyor, 'delete')
  assert.equal(surveyorDelete.allowed, false)

  // Unauthenticated check
  const unauthCheck = checkDocumentPermission(doc, null, 'read')
  assert.equal(unauthCheck.allowed, false)
  assert.equal(unauthCheck.reason, 'Authentication required.')
})

test('16. Storage Security Rules: static verification of authorization, metadata binding, and path integrity', () => {
  const storagePath = path.resolve(process.cwd(), 'storage.rules')
  const rulesText = fs.readFileSync(storagePath, 'utf8')

  // Enforces active user verification
  assert.ok(rulesText.includes('function isActiveUser()'), 'Defines isActiveUser helper')
  assert.ok(rulesText.includes("request.auth.token.accountStatus == 'active'"), 'Enforces active accountStatus claim')

  // Enforces role-based helpers
  assert.ok(rulesText.includes('function isSuperAdmin()'), 'Defines isSuperAdmin helper')
  assert.ok(rulesText.includes('function isDepartment()'), 'Defines isDepartment helper')
  assert.ok(rulesText.includes('function isEngineer()'), 'Defines isEngineer helper')
  assert.ok(rulesText.includes('function isFieldSurveyor()'), 'Defines isFieldSurveyor helper')
  assert.ok(rulesText.includes('function isOwner()'), 'Defines isOwner helper')

  // Enforces read authorization (no broad isAuthenticated read)
  assert.ok(!rulesText.includes('allow read: if isAuthenticated();'), 'Must not grant universal authenticated read')
  assert.ok(rulesText.includes('allow read: if isActiveUser() && canReadEntityDocument(entityType)'), 'Enforces entity-scoped read')

  // Enforces metadata validation on upload/create
  assert.ok(rulesText.includes('isValidMetadata(entityType, entityId, documentId)'), 'Requires valid metadata binding')
  assert.ok(rulesText.includes('request.resource.metadata.uploadedBy == request.auth.uid'), 'Requires uploader UID matching auth.uid')
  assert.ok(rulesText.includes('request.resource.metadata.documentId == documentId'), 'Matches documentId to path')
  assert.ok(rulesText.includes('request.resource.metadata.relatedEntityType == entityType'), 'Matches entityType to path')
  assert.ok(rulesText.includes('request.resource.metadata.relatedEntityId == entityId'), 'Matches entityId to path')

  // Enforces role entity scoping on upload
  assert.ok(rulesText.includes("isFieldSurveyor() && (entityType in ['surveys', 'assignments'])"), 'Surveyor restricted to surveys and assignments')

  // Enforces update immutability
  assert.ok(rulesText.includes('request.resource.metadata.uploadedBy == resource.metadata.uploadedBy'), 'Prevents uploader reassignment on update')
  assert.ok(rulesText.includes('request.resource.metadata.relatedEntityType == resource.metadata.relatedEntityType'), 'Prevents entity reassignment on update')

  // Enforces deletion authorization
  assert.ok(rulesText.includes('allow delete: if isActiveUser() && canDeleteEntityDocument()'), 'Restricts delete authorization')
})

test('17. Realtime Database Rules: static verification of /documents metadata authorization and immutability', () => {
  const rulesPath = path.resolve(process.cwd(), 'database.rules.json')
  const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const docRules = parsed.rules.documents

  // Root .read enforces active status and role scoping / query scoping (no broad read)
  assert.ok(docRules['.read'].includes("root.child('users').child(auth.uid).child('accountStatus').val() === 'active'"), 'Requires active account status')
  assert.ok(docRules['.read'].includes("query.orderByChild == 'uploadedBy' && query.equalTo == auth.uid"), 'Surveyors must query by uploadedBy')
  assert.ok(docRules['.read'].includes("role').val() === 'super_admin'"), 'Super Admin read access')
  assert.ok(docRules['.read'].includes("role').val() === 'department'"), 'Department read access')
  assert.ok(docRules['.read'].includes("role').val() === 'engineer'"), 'Engineer read access')

  const childRule = docRules.$documentId

  // Child .read enforces role and uploader/surveyor verification
  assert.ok(childRule['.read'].includes("uploadedBy').val() === auth.uid"), 'Allows uploader read')
  assert.ok(childRule['.read'].includes("role').val() === 'super_admin'"), 'Super Admin record read')

  // Child .write enforces creation authorization and uploader matching
  assert.ok(childRule['.write'].includes("newData.child('uploadedBy').val() === auth.uid"), 'Creation validates uploader is auth.uid')
  assert.ok(childRule['.write'].includes("role').val() === 'field_surveyor' && (newData.child('relatedEntityType').val() === 'surveys' || newData.child('relatedEntityType').val() === 'assignments')"), 'Surveyor can only create for surveys or assignments')

  // Child .write enforces immutability on update
  assert.ok(childRule['.write'].includes("newData.child('documentId').val() === data.child('documentId').val()"), 'Immutable documentId')
  assert.ok(childRule['.write'].includes("newData.child('uploadedBy').val() === data.child('uploadedBy').val()"), 'Immutable uploadedBy')
  assert.ok(childRule['.write'].includes("newData.child('relatedEntityType').val() === data.child('relatedEntityType').val()"), 'Immutable entityType')
  assert.ok(childRule['.write'].includes("newData.child('relatedEntityId').val() === data.child('relatedEntityId').val()"), 'Immutable entityId')
  assert.ok(childRule['.write'].includes("newData.child('storagePath').val() === data.child('storagePath').val()"), 'Immutable storagePath')

  // Child .validate enforces schema, path prefix, and size limit
  assert.ok(childRule['.validate'].includes("beginsWith('documents/')"), 'Enforces canonical documents/ storagePath prefix')
  assert.ok(childRule['.validate'].includes('15728640'), 'Enforces 15MB size limit in bytes')
  assert.ok(childRule['.validate'].includes("newData.child('documentId').val() === $documentId"), 'Validates documentId matches path key')
})

test('18. Document Metadata Integrity: prevents spoofing, orphaned storage files, and path tampering', () => {
  const docId = generateDocumentId()
  const storagePath = generateStoragePath('projects', 'PRJ-101', docId, 'technical_spec.pdf')

  // Canonical path starts with documents/
  assert.ok(storagePath.startsWith('documents/projects/PRJ-101/'))
  assert.ok(storagePath.endsWith('/technical_spec.pdf'))

  // Metadata validation rejects missing entity fields
  assert.throws(() => {
    validateDocumentMetadata({ relatedEntityType: '', relatedEntityId: 'INF-1' })
  }, /Related entity type.*is required/)

  assert.throws(() => {
    validateDocumentMetadata({ relatedEntityType: 'infrastructure', relatedEntityId: '' })
  }, /Related entity ID.*is required/)
})

test('19. Storage Authorization Checklist: explicit verification of all Storage security requirements', () => {
  const superAdmin = { uid: 'USR-SA', role: 'Super Admin', accountStatus: 'active' }
  const engineer = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }
  const otherEngineer = { uid: 'USR-ENG-2', role: 'Engineer', accountStatus: 'active' }
  const surveyor = { uid: 'USR-SRV-1', role: 'Field surveyor', accountStatus: 'active', departmentId: 'ED-01' }
  const pendingUser = { uid: 'USR-PND', role: 'Applicant', accountStatus: 'pending' }

  const projDoc = { documentId: 'D-PRJ-1', relatedEntityType: 'projects', relatedEntityId: 'PRJ-101', uploadedBy: 'USR-ENG-1' }
  const surveyDoc = { documentId: 'D-SVY-1', relatedEntityType: 'surveys', relatedEntityId: 'SVY-201', uploadedBy: 'USR-SRV-1' }

  // 1. Unauthenticated read denied
  assert.equal(canUserReadDocument(projDoc, null), false)
  assert.equal(checkDocumentPermission(projDoc, null, 'read').allowed, false)

  // 2. Unauthorized authenticated read denied (Surveyor reading project document or pending applicant reading any document)
  assert.equal(canUserReadDocument(projDoc, surveyor), false)
  assert.equal(canUserReadDocument(projDoc, pendingUser), false)
  assert.equal(canUserReadDocument(surveyDoc, pendingUser), false)

  // 3. Authorized read allowed (Super Admin on project doc, Engineer on project doc, Surveyor on survey doc)
  assert.equal(canUserReadDocument(projDoc, superAdmin), true)
  assert.equal(canUserReadDocument(projDoc, engineer), true)
  assert.equal(canUserReadDocument(surveyDoc, surveyor), true)

  // 4. Unauthorized upload denied (Surveyor attempting project upload, pending user uploading)
  assert.equal(canUserUploadDocument(surveyor, 'projects'), false)
  assert.equal(canUserUploadDocument(pendingUser, 'surveys'), false)

  // 5. Authorized upload allowed (Super Admin on all, Engineer on projects, Surveyor on surveys)
  assert.equal(canUserUploadDocument(superAdmin, 'projects'), true)
  assert.equal(canUserUploadDocument(engineer, 'projects'), true)
  assert.equal(canUserUploadDocument(surveyor, 'surveys'), true)

  // 6. Invalid MIME type denied
  assert.throws(() => {
    validateDocumentFile({ name: 'malware.sh', type: 'application/x-sh', size: 1000 })
  }, /Unsupported file format "\.sh"/)

  // 7. File exceeding 15 MB denied
  assert.throws(() => {
    validateDocumentFile({ name: 'huge-file.pdf', type: 'application/pdf', size: 15 * 1024 * 1024 + 1 })
  }, /exceeds maximum allowed limit of 15 MB/)

  // 8. Unauthorized deletion denied (Other engineer or surveyor deleting someone else's document)
  assert.equal(canUserDeleteDocument(projDoc, otherEngineer), false)
  assert.equal(canUserDeleteDocument(projDoc, surveyor), false)

  // 9. Authorized deletion allowed (Super admin or original uploader)
  assert.equal(canUserDeleteDocument(projDoc, superAdmin), true)
  assert.equal(canUserDeleteDocument(projDoc, engineer), true)
  assert.equal(canUserDeleteDocument(surveyDoc, surveyor), true)

  // 10. Cross-entity document access denied (Surveyor attempting to access projects, infrastructure, or departments)
  assert.equal(canUserReadDocument({ relatedEntityType: 'infrastructure', uploadedBy: 'USR-ENG-1' }, surveyor), false)
  assert.equal(canUserReadDocument({ relatedEntityType: 'departments', uploadedBy: 'USR-DA' }, surveyor), false)
  assert.equal(canUserUploadDocument(surveyor, 'infrastructure'), false)
  assert.equal(canUserUploadDocument(surveyor, 'departments'), false)
})

test('20. Realtime Database Authorization Checklist: explicit verification of all /documents metadata requirements', () => {
  const superAdmin = { uid: 'USR-SA', role: 'Super Admin', accountStatus: 'active' }
  const engineer = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }
  const otherEngineer = { uid: 'USR-ENG-2', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-02' }
  const surveyor = { uid: 'USR-SRV-1', role: 'Field surveyor', accountStatus: 'active', departmentId: 'ED-01' }
  const pendingUser = { uid: 'USR-PND', role: 'Applicant', accountStatus: 'pending' }

  const deptDoc = { documentId: 'D-DPT-1', relatedEntityType: 'departments', relatedEntityId: 'ED-01', uploadedBy: 'USR-DA' }
  const engDoc = { documentId: 'D-ENG-1', relatedEntityType: 'infrastructure', relatedEntityId: 'MH-P-101', uploadedBy: 'USR-ENG-1', departmentId: 'ED-01' }

  // 1. Unauthorized metadata read denied (Surveyor reading department doc; Engineer reading department doc)
  assert.equal(canUserReadDocument(deptDoc, surveyor), false)
  assert.equal(canUserReadDocument(deptDoc, engineer), false)
  assert.equal(canUserReadDocument(engDoc, pendingUser), false)

  // 2. Authorized metadata read allowed (Super Admin or original uploader)
  assert.equal(canUserReadDocument(deptDoc, superAdmin), true)
  assert.equal(canUserReadDocument(engDoc, engineer), true)

  // 3. Unauthorized metadata creation denied (Surveyor creating for infrastructure or projects)
  assert.equal(canUserUploadDocument(surveyor, 'infrastructure'), false)
  assert.equal(canUserUploadDocument(surveyor, 'projects'), false)

  // 4. Authorized metadata creation allowed (Engineer creating for infrastructure; Surveyor creating for surveys)
  assert.equal(canUserUploadDocument(engineer, 'infrastructure'), true)
  assert.equal(canUserUploadDocument(surveyor, 'surveys'), true)

  // 5. Unauthorized metadata modification denied (Simulated through update permissions)
  const otherEngUpdate = checkDocumentPermission(engDoc, otherEngineer, 'delete')
  assert.equal(otherEngUpdate.allowed, false)

  // 6. Unauthorized metadata deletion denied
  assert.equal(canUserDeleteDocument(engDoc, otherEngineer), false)
  assert.equal(canUserDeleteDocument(engDoc, surveyor), false)

  // 7. Entity reassignment denied (Verified in database rules AST)
  const rulesPath = path.resolve(process.cwd(), 'database.rules.json')
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const writeRule = rules.rules.documents.$documentId['.write']
  assert.ok(writeRule.includes("newData.child('relatedEntityType').val() === data.child('relatedEntityType').val()"))
  assert.ok(writeRule.includes("newData.child('relatedEntityId').val() === data.child('relatedEntityId').val()"))

  // 8. Uploaded-by UID modification denied (Verified in database rules AST)
  assert.ok(writeRule.includes("newData.child('uploadedBy').val() === data.child('uploadedBy').val()"))
  const validateRule = rules.rules.documents.$documentId['.validate']
  assert.ok(validateRule.includes("!data.exists() ? newData.child('uploadedBy').val() === auth.uid : newData.child('uploadedBy').val() === data.child('uploadedBy').val()"))
})

test('21. uploadDocument: Valid JPG is not reported as uploaded without Firebase persistence', async () => {
  const superAdmin = { uid: 'USR-SA-1', role: 'Super Admin', accountStatus: 'active', displayName: 'Admin Officer' }
  const fakeJpg = {
    name: 'establishment proof.jpg',
    type: 'image/jpeg',
    size: 1024 * 350,
  }

  const progressEvents = []
  await assert.rejects(
    uploadDocument({
      file: fakeJpg,
      entityType: 'general',
      entityId: 'USR-GEETHA-001',
      category: 'Infrastructure Documents',
      description: 'Establishment proof submitted for user review',
      targetUserUid: 'USR-GEETHA-001',
      currentUser: superAdmin,
      onProgress: (p) => progressEvents.push({ ...p }),
    }),
    /Firebase Realtime Database is not configured/,
  )
  assert.equal(progressEvents.length, 0)
})

test('22. uploadDocument: Valid PDF is not reported as uploaded without Firebase persistence', async () => {
  const superAdmin = { uid: 'USR-SA-1', role: 'Super Admin', accountStatus: 'active' }
  const fakePdf = {
    name: 'safety-certificate.pdf',
    type: 'application/pdf',
    size: 1024 * 450,
  }

  await assert.rejects(
    uploadDocument({
      file: fakePdf,
      entityType: 'general',
      entityId: 'USR-GEETHA-001',
      category: 'General Documents',
      description: 'Official safety compliance report',
      targetUserUid: 'USR-GEETHA-001',
      currentUser: superAdmin,
    }),
    /Firebase Realtime Database is not configured/,
  )
})

test('23. uploadDocument: Rejection of invalid file formats', async () => {
  const superAdmin = { uid: 'USR-SA-1', role: 'Super Admin', accountStatus: 'active' }
  const maliciousFile = {
    name: 'script.exe',
    type: 'application/x-msdownload',
    size: 2048,
  }

  await assert.rejects(
    async () => {
      await uploadDocument({
        file: maliciousFile,
        entityType: 'general',
        entityId: 'USR-GEETHA-001',
        currentUser: superAdmin,
      })
    },
    /Unsupported file format "\.exe"/
  )
})

test('24. uploadDocument: Rejection of file exceeding 15MB limit', async () => {
  const superAdmin = { uid: 'USR-SA-1', role: 'Super Admin', accountStatus: 'active' }
  const oversizeFile = {
    name: 'massive-drawing.pdf',
    type: 'application/pdf',
    size: 16 * 1024 * 1024,
  }

  await assert.rejects(
    async () => {
      await uploadDocument({
        file: oversizeFile,
        entityType: 'general',
        entityId: 'USR-GEETHA-001',
        currentUser: superAdmin,
      })
    },
    /exceeds maximum allowed limit of 15 MB/
  )
})

test('25. uploadDocument: Cross-user upload security - ordinary user cannot upload to another account', async () => {
  const engineer = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active' }
  const surveyor = { uid: 'USR-SRV-1', role: 'Field surveyor', accountStatus: 'active' }
  const superAdmin = { uid: 'USR-SA-1', role: 'Super Admin', accountStatus: 'active' }

  const testFile = {
    name: 'inspection-note.pdf',
    type: 'application/pdf',
    size: 1024 * 100,
  }

  // Engineer cannot upload targeting another user's account
  await assert.rejects(
    async () => {
      await uploadDocument({
        file: testFile,
        entityType: 'general',
        entityId: 'USR-GEETHA-001',
        targetUserUid: 'USR-GEETHA-001',
        currentUser: engineer,
      })
    },
    /cannot upload documents to another user's account/
  )

  // Surveyor cannot upload targeting another user's account
  await assert.rejects(
    async () => {
      await uploadDocument({
        file: testFile,
        entityType: 'general',
        entityId: 'USR-GEETHA-001',
        targetUserUid: 'USR-GEETHA-001',
        currentUser: surveyor,
      })
    },
    /cannot upload documents to another user's account/
  )

  // A permitted role still cannot report success without configured Firebase services.
  await assert.rejects(
    uploadDocument({
      file: testFile,
      entityType: 'general',
      entityId: 'USR-GEETHA-001',
      targetUserUid: 'USR-GEETHA-001',
      currentUser: superAdmin,
    }),
    /Firebase Realtime Database is not configured/,
  )
})

test('uploadDocument: a general entity ID is not treated as a target user UID', async () => {
  const engineer = { uid: 'USR-ENG-1', role: 'Engineer', accountStatus: 'active', departmentId: 'ED-01' }
  const testFile = {
    name: 'department-note.pdf',
    type: 'application/pdf',
    size: 1024,
  }

  await assert.rejects(
    uploadDocument({
      file: testFile,
      entityType: 'general',
      entityId: 'ED-01',
      currentUser: engineer,
    }),
    /Firebase Realtime Database is not configured/,
  )
})

test('26. classifyStorageError: translates Firebase Storage error codes to actionable messages', () => {
  // 1. Permission denied / unauthorized
  const unauthErr = classifyStorageError({ code: 'storage/unauthorized', message: 'User does not have permission' })
  assert.equal(unauthErr.code, 'storage/unauthorized')
  assert.ok(unauthErr.message.includes('Permission denied'))

  // 2. Timeout / retry limit exceeded
  const timeoutErr = classifyStorageError({ code: 'storage/retry-limit-exceeded', message: 'Max retry time exceeded' })
  assert.equal(timeoutErr.code, 'storage/timeout')
  assert.ok(timeoutErr.message.includes('timed out'))

  // 3. Quota exceeded
  const quotaErr = classifyStorageError({ code: 'storage/quota-exceeded', message: 'Quota exceeded' })
  assert.equal(quotaErr.code, 'storage/quota-exceeded')
  assert.ok(quotaErr.message.includes('quota'))
  assert.ok(quotaErr.message.includes('Blaze'))

  // 4. Cancelled
  const cancelErr = classifyStorageError({ code: 'storage/canceled', message: 'User canceled' })
  assert.equal(cancelErr.code, 'storage/canceled')
  assert.ok(cancelErr.message.includes('cancelled'))

  // 5. Bucket / project not found or uninitialized in Firebase Console (HTTP 404)
  const notFoundErr = classifyStorageError({ status: 404, message: 'Not Found.' }, { bucket: 'infra-a5e62.firebasestorage.app', projectId: 'infra-a5e62' })
  assert.equal(notFoundErr.code, 'storage/bucket-not-found')
  assert.equal(notFoundErr.status, 404)
  assert.ok(notFoundErr.message.includes('does not exist or has not been initialized'))
  assert.ok(notFoundErr.message.includes('Firebase Console'))

  // 6. No internet connection / browser offline
  const offlineErr = classifyStorageError({ code: 'storage/no-connection' })
  assert.equal(offlineErr.code, 'storage/no-connection')
  assert.ok(offlineErr.message.includes('offline'))

  // 7. Initial connection failure
  const connErr = classifyStorageError({ code: 'storage/connection-failed' }, { bucket: 'infra-a5e62.firebasestorage.app' })
  assert.equal(connErr.code, 'storage/connection-failed')
  assert.ok(connErr.message.includes('Storage connection failed'))

  // 8. Upload stalled
  const stalledErr = classifyStorageError({ code: 'storage/stalled', message: 'Upload stalled: Data transfer stopped responding after 1000 bytes transferred.' })
  assert.equal(stalledErr.code, 'storage/stalled')
  assert.ok(stalledErr.message.includes('Upload stalled'))
})

test('27. uploadDocument: Unauthenticated caller is strictly rejected', async () => {
  const testFile = { name: 'proof.jpg', type: 'image/jpeg', size: 1024 * 50 }

  await assert.rejects(
    async () => {
      await uploadDocument({
        file: testFile,
        entityType: 'general',
        entityId: 'USR-GEETHA-001',
        currentUser: null,
      })
    },
    /Authentication required/
  )
})

test('28. uploadDocument: Suspended or pending accounts cannot upload documents', async () => {
  const suspendedUser = { uid: 'USR-SUS-1', role: 'Super Admin', accountStatus: 'suspended' }
  const pendingUser = { uid: 'USR-PND-1', role: 'Applicant', accountStatus: 'pending' }
  const testFile = { name: 'proof.jpg', type: 'image/jpeg', size: 1024 * 50 }

  await assert.rejects(
    async () => {
      await uploadDocument({
        file: testFile,
        entityType: 'infrastructure',
        entityId: 'INF-101',
        currentUser: suspendedUser,
      })
    },
    /is not authorized to upload documents/
  )

  await assert.rejects(
    async () => {
      await uploadDocument({
        file: testFile,
        entityType: 'surveys',
        entityId: 'SVY-101',
        currentUser: pendingUser,
      })
    },
    /is not authorized to upload documents/
  )
})

test('29. Document Filtering & User Directory Refresh: uploaded document is discovered by target user ID', () => {
  const sampleDocs = [
    {
      documentId: 'DOC-1',
      filename: 'establishment proof.jpg',
      category: 'Infrastructure Documents',
      relatedEntityType: 'general',
      relatedEntityId: 'USR-GEETHA-001',
      targetUserUid: 'USR-GEETHA-001',
      uploadedBy: 'USR-SA-1',
    },
    {
      documentId: 'DOC-2',
      filename: 'feeder-pole-photo.jpg',
      category: 'Infrastructure Documents',
      relatedEntityType: 'infrastructure',
      relatedEntityId: 'INF-101',
      uploadedBy: 'USR-ENG-1',
    },
  ]

  // Filter scoped to target user
  const userDocs = filterDocuments(sampleDocs, {
    entityType: 'general',
    entityId: 'USR-GEETHA-001',
  })

  assert.equal(userDocs.length, 1)
  assert.equal(userDocs[0].documentId, 'DOC-1')
  assert.equal(userDocs[0].filename, 'establishment proof.jpg')
  assert.equal(userDocs[0].relatedEntityId, 'USR-GEETHA-001')
})

test('30. classifyStorageError: distinguishes non-existent bucket from generic network timeout', () => {
  // When firebasestorage.googleapis.com returns 404 or GCS returns "The specified bucket does not exist"
  const gcsError = {
    code: 'storage/unknown',
    status: 404,
    serverResponse: '{\n  "error": {\n    "code": 404,\n    "message": "Not Found."\n  }\n}',
  }
  const classified = classifyStorageError(gcsError, {
    bucket: 'infra-a5e62.firebasestorage.app',
    projectId: 'infra-a5e62',
  })
  assert.equal(classified.code, 'storage/bucket-not-found')
  assert.equal(classified.status, 404)
  assert.ok(classified.message.includes('infra-a5e62.firebasestorage.app'))
  assert.ok(classified.message.includes('does not exist or has not been initialized'))
  assert.ok(classified.message.includes('Firebase Console'))
})

test('31. classifyStorageError: distinguishes browser offline from stalled uploads and connection errors', () => {
  const offline = classifyStorageError({ code: 'storage/no-connection' })
  assert.equal(offline.code, 'storage/no-connection')
  assert.ok(offline.message.includes('offline'))

  const stalled = classifyStorageError({ code: 'storage/stalled', message: 'Upload stalled: Data transfer stopped responding after 4096 bytes transferred.' })
  assert.equal(stalled.code, 'storage/stalled')
  assert.ok(stalled.message.includes('4096 bytes transferred'))

  const connFailed = classifyStorageError({ code: 'storage/connection-failed' }, { bucket: 'infra-a5e62.firebasestorage.app', projectId: 'infra-a5e62' })
  assert.equal(connFailed.code, 'storage/connection-failed')
  assert.ok(connFailed.message.includes('Storage connection failed'))
})

test('32. Storage connection timeout allows Firebase SDK retries and explains billing failures', () => {
  const serviceSource = fs.readFileSync(
    path.resolve('src/services/firebase/documentService.js'),
    'utf8',
  )
  const configSource = fs.readFileSync(
    path.resolve('src/services/firebase/firebaseConfig.js'),
    'utf8',
  )
  const initialTimeout = Number(serviceSource.match(/initialConnectTimeoutMs = options\.initialConnectTimeoutMs \|\| (\d+)/)?.[1])
  const sdkRetryWindow = Number(configSource.match(/maxUploadRetryTime = (\d+)/)?.[1])

  assert.ok(initialTimeout > sdkRetryWindow, 'Upload session timeout must let Firebase finish retrying first')

  const billingErr = classifyStorageError({
    status: 403,
    serverResponse: '<Code>UserProjectAccountProblem</Code><Message>The project to be billed is associated with an absent billing account.</Message>',
  })
  assert.equal(billingErr.code, 'storage/billing-account-unavailable')
  assert.ok(billingErr.message.includes('billing'))
})
