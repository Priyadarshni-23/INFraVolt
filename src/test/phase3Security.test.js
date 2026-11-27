import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  createDepartment,
  updateDepartment,
  setDepartmentStatus,
  VALID_DEPARTMENT_STATUSES,
} from '../services/firebase/departmentService.js'

import {
  createProject,
  updateProject,
  toggleProjectMilestone,
  VALID_PROJECT_STATUSES,
} from '../services/firebase/projectService.js'

// ============================================================================
// PHASE 3 SECURITY HARDENING & AUTHORIZATION VALIDATION TEST SUITE
// ============================================================================

test('SEC-P3-01: Department creation caller authorization & role scoping', async () => {
  const fakeAdmin = { uid: 'ADM-1001', displayName: 'Super Admin User', role: 'super_admin' }
  const fakeEngineer = { uid: 'ENG-2001', displayName: 'Lead Engineer', role: 'engineer' }
  const fakeSurveyor = { uid: 'SUR-3001', displayName: 'Field Surveyor', role: 'field_surveyor' }
  const fakeDeptAdmin = { uid: 'DEP-4001', displayName: 'Dept Admin', role: 'department' }

  // 1. Unauthenticated invocation is rejected
  await assert.rejects(
    async () => createDepartment({ name: 'New Dept', region: 'Western' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // 2. Engineer role is rejected
  await assert.rejects(
    async () => createDepartment({ name: 'New Dept', region: 'Western' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Only Super Admin can register/.test(err.message),
  )

  // 3. Field Surveyor role is rejected
  await assert.rejects(
    async () => createDepartment({ name: 'New Dept', region: 'Western' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Only Super Admin can register/.test(err.message),
  )

  // 4. Department administrator role is rejected from creating new departments
  await assert.rejects(
    async () => createDepartment({ name: 'New Dept', region: 'Western' }, fakeDeptAdmin),
    (err) => err.code === 'permission-denied' && /Only Super Admin can register/.test(err.message),
  )

  // 5. Invalid status is rejected
  await assert.rejects(
    async () => createDepartment({ name: 'New Dept', region: 'Western', status: 'UnknownStatus' }, fakeAdmin),
    /Invalid department status 'UnknownStatus'/,
  )

  // 6. Validates permissible department statuses constant
  assert.ok(VALID_DEPARTMENT_STATUSES.includes('Active'))
  assert.ok(VALID_DEPARTMENT_STATUSES.includes('Inactive'))
  assert.ok(VALID_DEPARTMENT_STATUSES.includes('Pending'))
})

test('SEC-P3-02: Department update authorization and adminUid reassignment protection', async () => {
  const fakeEngineer = { uid: 'ENG-2001', displayName: 'Lead Engineer', role: 'engineer' }
  const fakeSurveyor = { uid: 'SUR-3001', displayName: 'Field Surveyor', role: 'field_surveyor' }
  const fakeDeptAdmin = { uid: 'DEP-4001', displayName: 'Dept Admin', role: 'department' }

  // 1. Engineer cannot update department
  await assert.rejects(
    async () => updateDepartment('ED-001', { officeAddress: 'New Address' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Only Super Admin or Department Administrators/.test(err.message),
  )

  // 2. Surveyor cannot update department
  await assert.rejects(
    async () => updateDepartment('ED-001', { officeAddress: 'New Address' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Only Super Admin or Department Administrators/.test(err.message),
  )

  // 3. Department Admin cannot modify adminUid or adminName
  await assert.rejects(
    async () => updateDepartment('ED-001', { adminUid: 'HIJACKER-UID' }, fakeDeptAdmin),
    (err) => err.code === 'permission-denied' && /Only Super Admin can assign or reassign department administrators/.test(err.message),
  )

  await assert.rejects(
    async () => updateDepartment('ED-001', { adminName: 'New Administrator' }, fakeDeptAdmin),
    (err) => err.code === 'permission-denied' && /Only Super Admin can assign or reassign department administrators/.test(err.message),
  )

  // 4. Status validation on update
  await assert.rejects(
    async () => setDepartmentStatus('ED-001', 'InvalidState', fakeDeptAdmin),
    /Invalid department status 'InvalidState'/,
  )
})

test('SEC-P3-03: Project creation role authorization and engineer ownership enforcement', async () => {
  const fakeSurveyor = { uid: 'SUR-3001', displayName: 'Field Surveyor', role: 'field_surveyor' }
  const fakeApplicant = { uid: 'APP-9001', displayName: 'New Applicant', role: 'applicant' }
  const fakeEngineer = { uid: 'ENG-2001', displayName: 'Arjun Mehta', role: 'engineer' }

  // 1. Unauthenticated creation is rejected
  await assert.rejects(
    async () => createProject({ name: 'Solar Substation', budget: '₹1 Cr', deadline: '2026-12-31' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // 2. Surveyor is rejected
  await assert.rejects(
    async () => createProject({ name: 'Solar Substation', budget: '₹1 Cr', deadline: '2026-12-31' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Surveyors and Applicants cannot create project records/.test(err.message),
  )

  // 3. Applicant is rejected
  await assert.rejects(
    async () => createProject({ name: 'Solar Substation', budget: '₹1 Cr', deadline: '2026-12-31' }, fakeApplicant),
    (err) => err.code === 'permission-denied' && /Surveyors and Applicants cannot create project records/.test(err.message),
  )

  // 4. Invalid status rejected
  await assert.rejects(
    async () => createProject({ name: 'Solar Substation', budget: '₹1 Cr', deadline: '2026-12-31', status: 'Invalid' }, fakeEngineer),
    /Invalid project status 'Invalid'/,
  )

  // 5. Validates permissible project statuses constant
  assert.ok(VALID_PROJECT_STATUSES.includes('Planned'))
  assert.ok(VALID_PROJECT_STATUSES.includes('Ongoing'))
  assert.ok(VALID_PROJECT_STATUSES.includes('Completed'))
  assert.ok(VALID_PROJECT_STATUSES.includes('Delayed'))
})

test('SEC-P3-04: Project update authorization and lead engineer reassignment prevention', async () => {
  const fakeSurveyor = { uid: 'SUR-3001', displayName: 'Field Surveyor', role: 'field_surveyor' }
  const fakeEngineer = { uid: 'ENG-2001', displayName: 'Arjun Mehta', role: 'engineer' }

  // 1. Surveyor cannot update projects
  await assert.rejects(
    async () => updateProject('PRJ-2401', { name: 'Renamed Project' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Field Surveyors cannot modify project records/.test(err.message),
  )

  // 2. Engineer cannot reassign project lead
  await assert.rejects(
    async () => updateProject('PRJ-2401', { leadUid: 'ENG-OTHER' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Engineers cannot reassign project lead or transfer project ownership/.test(err.message),
  )

  await assert.rejects(
    async () => updateProject('PRJ-2401', { lead: 'Other Engineer' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Engineers cannot reassign project lead or transfer project ownership/.test(err.message),
  )

  // 3. Engineer cannot transfer project to a different department
  await assert.rejects(
    async () => updateProject('PRJ-2401', { departmentId: 'ED-999' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Engineers cannot reassign a project to another department/.test(err.message),
  )

  // 4. Invalid progress range rejection (< 0 or > 100)
  await assert.rejects(
    async () => updateProject('PRJ-2401', { progress: -10 }, fakeEngineer),
    /Invalid project progress '-10'/,
  )

  await assert.rejects(
    async () => updateProject('PRJ-2401', { progress: 150 }, fakeEngineer),
    /Invalid project progress '150'/,
  )
})

test('SEC-P3-05: Project milestone signoff role authorization', async () => {
  const fakeSurveyor = { uid: 'SUR-3001', displayName: 'Field Surveyor', role: 'field_surveyor' }

  // 1. Surveyor cannot sign off project milestones
  await assert.rejects(
    async () => toggleProjectMilestone('PRJ-2401', 0, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Field Surveyors cannot sign off project milestones/.test(err.message),
  )
})

test('SEC-P3-06: Static AST analysis of database.rules.json for /departments security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const depts = rulesJson.rules.departments
  const deptItem = depts.$departmentId

  // Collection-level assertions
  assert.ok(depts['.read'].includes("accountStatus').val() === 'active'"), 'All active users can read departments')
  assert.ok(depts['.indexOn'].includes('status'))
  assert.ok(depts['.indexOn'].includes('region'))
  assert.ok(depts['.indexOn'].includes('name'))
  assert.ok(depts['.indexOn'].includes('adminUid'))

  // Department creation: ONLY super_admin
  assert.ok(deptItem['.write'].includes("!data.exists() && root.child('users').child(auth.uid).child('role').val() === 'super_admin'"), 'Creation strictly restricted to super_admin')

  // Department update: super_admin or department admin matching adminUid or department name
  assert.ok(deptItem['.write'].includes("data.exists()"), 'Differentiates creation from update')
  assert.ok(deptItem['.write'].includes("data.child('adminUid').val() === auth.uid"), 'Department admin must match adminUid')

  // Department validation & immutability
  assert.ok(deptItem['.validate'].includes("newData.hasChildren(['id', 'name', 'region', 'status'])"), 'Enforces required department fields')
  assert.ok(deptItem['.validate'].includes("newData.child('status').val() === 'Active'"), 'Restricts permissible statuses')
  assert.ok(deptItem['.validate'].includes("newData.child('id').val() === data.child('id').val()"), 'Department id is immutable')
  assert.ok(deptItem['.validate'].includes("newData.child('departmentId').val() === data.child('departmentId').val()"), 'Department departmentId is immutable')
  assert.ok(deptItem['.validate'].includes("newData.child('createdAt').val() === data.child('createdAt').val()"), 'Department createdAt is immutable')
  assert.ok(deptItem['.validate'].includes("newData.child('createdByUid').val() === data.child('createdByUid').val()"), 'Department createdByUid is immutable')

  // Protection of adminUid from non-super_admin modification
  assert.ok(deptItem['.validate'].includes("root.child('users').child(auth.uid).child('role').val() === 'super_admin' || !data.exists() || (!data.hasChild('adminUid') && !newData.hasChild('adminUid')) || (newData.child('adminUid').val() === data.child('adminUid').val())"), 'adminUid cannot be changed by non-super_admin')
})

test('SEC-P3-07: Static AST analysis of database.rules.json for /projects security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const projects = rulesJson.rules.projects
  const projectItem = projects.$projectId

  // Collection-level read: super_admin or query scoped to the user's department
  assert.ok(projects['.read'].includes("accountStatus').val() === 'active'"), 'Requires active account status')
  assert.ok(projects['.read'].includes("query.orderByChild == 'departmentId'"), 'Department-scoped query required')
  assert.ok(projects['.read'].includes("query.equalTo == root.child('users').child(auth.uid).child('departmentId').val()"), 'Query must match authenticated department')
  assert.ok(projects['.indexOn'].includes('departmentId'))
  assert.ok(projects['.indexOn'].includes('leadUid'))
  assert.ok(projects['.indexOn'].includes('assetId'))
  assert.ok(projects['.indexOn'].includes('status'))
  assert.ok(projects['.indexOn'].includes('deadline'))

  // Record-level read: department or assigned engineer within the same department
  assert.ok(projectItem['.read'].includes("data.child('departmentId').val() === root.child('users').child(auth.uid).child('departmentId').val()"), 'Department members can read their department projects')
  assert.ok(projectItem['.read'].includes("root.child('users').child(auth.uid).child('role').val() === 'engineer'"), 'Engineers can read projects in their department')

  // Write permissions:
  assert.ok(projectItem['.write'].includes('super_admin'), 'Super admin has write permission')
  assert.ok(projectItem['.write'].includes('department'), 'Department admin has write permission')
  assert.ok(!projectItem['.write'].includes('field_surveyor'), 'Field surveyors are strictly excluded from writing projects')

  // Engineer creation scoping:
  assert.ok(projectItem['.write'].includes("!data.exists() && newData.child('leadUid').val() === auth.uid && newData.child('createdByUid').val() === auth.uid"), 'Engineer creation requires leadUid and createdByUid to match caller auth.uid')

  // Engineer update scoping & lead reassignment protection:
  assert.ok(projectItem['.write'].includes("data.exists() && data.child('departmentId').val() === newData.child('departmentId').val() && data.child('leadUid').val() === auth.uid && newData.child('leadUid').val() === auth.uid"), 'Engineer update requires being leadUid and preserves leadUid and departmentId')

  // Validation:
  assert.ok(projectItem['.validate'].includes("newData.hasChildren(['id', 'name', 'status', 'departmentId'])"), 'Requires core fields and owning department')
  assert.ok(projectItem['.validate'].includes("newData.hasChild('budget')"), 'Requires budget')
  assert.ok(projectItem['.validate'].includes("newData.hasChild('deadline')"), 'Requires deadline')
  assert.ok(projectItem['.validate'].includes("root.child('departments').child(newData.child('departmentId').val()).child('verificationStatus').val() === 'APPROVED'"), 'Requires an approved owning department')
  assert.ok(projectItem['.validate'].includes("newData.child('progress').val() >= 0 && newData.child('progress').val() <= 100"), 'Restricts progress to 0-100')
  assert.ok(projectItem['.validate'].includes("newData.child('id').val() === data.child('id').val()"), 'id is immutable')
  assert.ok(projectItem['.validate'].includes("newData.child('projectId').val() === data.child('projectId').val()"), 'projectId is immutable')
  assert.ok(projectItem['.validate'].includes("newData.child('createdAt').val() === data.child('createdAt').val()"), 'createdAt is immutable')
  assert.ok(projectItem['.validate'].includes("newData.child('createdByUid').val() === data.child('createdByUid').val()"), 'createdByUid is immutable')
})
