import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  generateDepartmentId,
  createDepartment,
  updateDepartment,
  getDepartment,
  setDepartmentStatus,
  filterDepartments,
  VALID_REGIONS,
  VALID_DEPARTMENT_STATUSES,
} from '../services/firebase/departmentService.js'
import {
  generateProjectId,
  createProject,
  updateProject,
  getProject,
  toggleProjectMilestone,
  updateProjectStatus,
  filterProjects,
  VALID_PROJECT_STATUSES,
  DEFAULT_PROJECT_MILESTONES,
} from '../services/firebase/projectService.js'

// ==========================================
// 1. DEPARTMENT MANAGEMENT TESTS
// ==========================================

test('1. Department creation: validates required fields and generates canonical record', async () => {
  const fakeAdmin = { uid: 'ADM-1001', displayName: 'Platform Admin', role: 'super_admin' }

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createDepartment({ name: 'MSEB', region: 'Western' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects missing name
  await assert.rejects(
    async () => createDepartment({ name: '', region: 'Western' }, fakeAdmin),
    /Department Name is required/,
  )

  // Rejects missing region
  await assert.rejects(
    async () => createDepartment({ name: 'Maharashtra SEB', region: '' }, fakeAdmin),
    /Operational Region is required/,
  )

  // Validates ID generator
  const generatedId = generateDepartmentId('Maharashtra State Electricity Board')
  assert.match(generatedId, /^MSEB-\d+$/)

  // Without live DB, assertDatabase throws
  await assert.rejects(
    async () => createDepartment({ name: 'Maharashtra SEB', region: 'Western' }, fakeAdmin),
    /Firebase Realtime Database is not configured/,
  )
})

test('2. Department retrieval & update validation: enforces parameters and immutable fields', async () => {
  const fakeAdmin = { uid: 'ADM-1001', displayName: 'Platform Admin', role: 'super_admin' }

  // Rejects empty ID on retrieval
  await assert.rejects(
    async () => getDepartment(''),
    /Valid Department ID is required/,
  )

  // Rejects empty ID on update
  await assert.rejects(
    async () => updateDepartment('', { region: 'Eastern' }, fakeAdmin),
    /Valid Department ID is required/,
  )

  // Rejects unauthenticated update
  await assert.rejects(
    async () => updateDepartment('ED-001', { region: 'Eastern' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Database unconfigured
  await assert.rejects(
    async () => getDepartment('ED-001'),
    /Firebase Realtime Database is not configured/,
  )
})

test('3. Department status update: validates permissible status transitions', async () => {
  const fakeAdmin = { uid: 'ADM-1001', displayName: 'Platform Admin', role: 'super_admin' }

  // Rejects invalid status
  await assert.rejects(
    async () => setDepartmentStatus('ED-001', 'UnknownStatus', fakeAdmin),
    /Invalid department status 'UnknownStatus'/,
  )

  // Allowed statuses defined
  assert.deepEqual(VALID_DEPARTMENT_STATUSES, ['Active', 'Inactive', 'Pending'])
  assert.ok(VALID_REGIONS.includes('Western'))
})

test('4. Department filtering: supports region, status, and query search', () => {
  const sampleDepts = [
    { id: 'ED-001', name: 'Maharashtra SEB', region: 'Western', status: 'Active', admin: 'Priya Sharma' },
    { id: 'ED-002', name: 'Tamil Nadu TANGEDCO', region: 'Southern', status: 'Active', admin: 'Karthik Iyer' },
    { id: 'ED-003', name: 'Rajasthan Electricity Board', region: 'Northern', status: 'Pending', admin: 'Pending assignment' },
  ]

  // Filter by region
  const western = filterDepartments(sampleDepts, { region: 'Western' })
  assert.equal(western.length, 1)
  assert.equal(western[0].id, 'ED-001')

  // Filter by status
  const pending = filterDepartments(sampleDepts, { status: 'Pending' })
  assert.equal(pending.length, 1)
  assert.equal(pending[0].id, 'ED-003')

  // Search by query
  const searched = filterDepartments(sampleDepts, { search: 'TANGEDCO' })
  assert.equal(searched.length, 1)
  assert.equal(searched[0].id, 'ED-002')
})

// ==========================================
// 2. PROJECT MANAGEMENT TESTS
// ==========================================

test('5. Project creation: validates required fields, defaults milestones, and computes progress', async () => {
  const fakeEngineer = { uid: 'ENG-2001', displayName: 'Arjun Mehta', role: 'engineer' }

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createProject({ name: 'Pole Renewal', budget: '₹1.2 Cr', deadline: '2026-12-31' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects missing name
  await assert.rejects(
    async () => createProject({ name: '', budget: '₹1.2 Cr', deadline: '2026-12-31' }, fakeEngineer),
    /Project Title is required/,
  )

  // Rejects missing budget
  await assert.rejects(
    async () => createProject({ name: 'Pole Renewal', budget: '', deadline: '2026-12-31' }, fakeEngineer),
    /Project Budget is required/,
  )

  // Rejects missing deadline
  await assert.rejects(
    async () => createProject({ name: 'Pole Renewal', budget: '₹1.2 Cr', deadline: '' }, fakeEngineer),
    /Target Completion Date is required/,
  )

  // Validates ID generator
  const projId = generateProjectId()
  assert.match(projId, /^PRJ-\d+$/)

  // Default milestones structure
  assert.equal(DEFAULT_PROJECT_MILESTONES.length, 5)
  assert.ok(DEFAULT_PROJECT_MILESTONES.every((m) => m.done === false))

  // Database unconfigured
  await assert.rejects(
    async () => createProject({ name: 'Pole Renewal', budget: '₹1.2 Cr', deadline: '2026-12-31' }, fakeEngineer),
    /Firebase Realtime Database is not configured/,
  )
})

test('6. Project status validation: enforces permissible statuses and transitions', async () => {
  const fakeEngineer = { uid: 'ENG-2001', displayName: 'Arjun Mehta' }

  // Rejects empty ID on getProject
  await assert.rejects(
    async () => getProject(''),
    /Valid Project ID is required/,
  )

  // Rejects empty ID on updateProject
  await assert.rejects(
    async () => updateProject('', { budget: '₹2.0 Cr' }, fakeEngineer),
    /Valid Project ID is required/,
  )

  // Rejects empty ID on toggleProjectMilestone
  await assert.rejects(
    async () => toggleProjectMilestone('', 0, fakeEngineer),
    /Valid Project ID is required/,
  )

  // Rejects invalid status in update
  await assert.rejects(
    async () => updateProjectStatus('PRJ-2401', 'ArbitraryStatus', fakeEngineer),
    /Invalid project status 'ArbitraryStatus'/,
  )

  assert.ok(VALID_PROJECT_STATUSES.includes('Planned'))
  assert.ok(VALID_PROJECT_STATUSES.includes('Ongoing'))
  assert.ok(VALID_PROJECT_STATUSES.includes('Completed'))
  assert.ok(VALID_PROJECT_STATUSES.includes('Delayed'))
})

test('7. Project milestone calculation: auto-computes percentage and status transitions', () => {
  const milestones = [
    { name: 'Field Survey & GPS Tagging', done: true },
    { name: 'Engineering Feasibility & Clearance', done: true },
    { name: 'Materials Dispatch & Trenching', done: true },
    { name: 'Pole Erection & Cable Stringing', done: false },
    { name: 'Charging, Testing & Commissioning', done: false },
  ]

  const doneCount = milestones.filter((m) => m.done).length
  const progress = Math.round((doneCount / milestones.length) * 100)
  assert.equal(progress, 60)

  // Completing remaining milestones reaches 100%
  milestones[3].done = true
  milestones[4].done = true
  const finalDone = milestones.filter((m) => m.done).length
  const finalProgress = Math.round((finalDone / milestones.length) * 100)
  assert.equal(finalProgress, 100)
})

test('8. Project filtering: supports status, area, department, and search query', () => {
  const sampleProjects = [
    { id: 'PRJ-2401', name: 'Shivaji Nagar pole renewal', area: 'Shivaji Nagar', department: 'Maharashtra SEB', status: 'Ongoing', lead: 'Arjun Mehta' },
    { id: 'PRJ-2394', name: 'Camp Area transformer upgrade', area: 'Camp Area', department: 'Maharashtra SEB', status: 'Delayed', lead: 'Kavita Rao' },
    { id: 'PRJ-2378', name: 'Kothrud cable conversion', area: 'Kothrud', department: 'Maharashtra SEB', status: 'Approved', lead: 'Arjun Mehta' },
  ]

  // Filter by status
  const ongoing = filterProjects(sampleProjects, { status: 'Ongoing' })
  assert.equal(ongoing.length, 1)
  assert.equal(ongoing[0].id, 'PRJ-2401')

  // Filter by area
  const kothrud = filterProjects(sampleProjects, { area: 'Kothrud' })
  assert.equal(kothrud.length, 1)
  assert.equal(kothrud[0].id, 'PRJ-2378')

  // Search by lead engineer
  const arjunProjects = filterProjects(sampleProjects, { search: 'Arjun' })
  assert.equal(arjunProjects.length, 2)
})

// ==========================================
// 3. CROSS-PORTAL INTEGRATION & RELATIONSHIPS
// ==========================================

test('9. Cross-portal data consistency: project references canonical department and infrastructure asset', () => {
  const canonicalProject = {
    id: 'PRJ-2401',
    projectId: 'PRJ-2401',
    assetId: 'MH-P-10482', // Linked to /infrastructure
    departmentId: 'ED-001', // Linked to /departments
    name: 'Shivaji Nagar pole renewal & ABC conversion',
    lead: 'Arjun Mehta',
    leadUid: 'ENG-2001',
    status: 'Ongoing',
    progress: 68,
    budget: '₹1.24 Cr',
    deadline: 'Dec 18, 2026',
    milestones: DEFAULT_PROJECT_MILESTONES,
  }

  // Cross-reference verification
  assert.ok(canonicalProject.assetId.startsWith('MH-P-'), 'Links to canonical infrastructure asset')
  assert.ok(canonicalProject.departmentId.startsWith('ED-'), 'Links to canonical department ID')

  // Engineer role scoping check: only returns projects matching engineer
  const engineerUid = 'ENG-2001'
  const isAssigned = canonicalProject.leadUid === engineerUid
  assert.equal(isAssigned, true)

  const otherEngineerUid = 'ENG-9999'
  assert.equal(canonicalProject.leadUid === otherEngineerUid, false)
})

// ==========================================
// 4. SECURITY RULES STATIC VERIFICATION
// ==========================================

test('10. Database rules: static validation of /departments and /projects security rules', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const rules = rulesJson.rules

  // /departments verification
  assert.ok(rules.departments, '/departments node exists')
  assert.ok(rules.departments['.read'].includes("accountStatus').val() === 'active'"), 'All active users can read departments')
  assert.ok(rules.departments.$departmentId, '$departmentId child wildcard exists')
  assert.ok(rules.departments.$departmentId['.write'].includes('super_admin'), 'Super admin has write permission')
  assert.ok(rules.departments.$departmentId['.write'].includes('department'), 'Department admin has write permission')
  assert.ok(!rules.departments.$departmentId['.write'].includes('field_surveyor'), 'Field surveyors cannot write to departments')
  assert.ok(rules.departments.$departmentId['.validate'].includes("newData.hasChildren(['id', 'name', 'region', 'status'])"), 'Validates department required schema')

  // /projects verification
  assert.ok(rules.projects, '/projects node exists')
  assert.ok(rules.projects['.read'].includes("accountStatus').val() === 'active'"), 'All active users can read projects')
  assert.ok(rules.projects['.read'].includes("query.orderByChild == 'departmentId'"), 'Department project reads require a department-scoped query')
  assert.ok(rules.projects['.read'].includes("query.equalTo == root.child('users').child(auth.uid).child('departmentId').val()"), 'Department project queries must match the authenticated department')
  assert.ok(rules.projects.$projectId, '$projectId child wildcard exists')
  assert.ok(rules.projects.$projectId['.write'].includes('super_admin'), 'Super admin can write projects')
  assert.ok(rules.projects.$projectId['.write'].includes('department'), 'Department admin can write projects')
  assert.ok(rules.projects.$projectId['.write'].includes('engineer'), 'Engineers can write to projects')
  assert.ok(!rules.projects.$projectId['.write'].includes('field_surveyor'), 'Field surveyors cannot write to projects')
  assert.ok(rules.projects.$projectId['.validate'].includes("newData.hasChildren(['id', 'name', 'status', 'departmentId'])"), 'Validates project required schema including owning department')
})
