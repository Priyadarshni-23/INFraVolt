import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing'
import {
  equalTo,
  get,
  orderByChild,
  query,
  ref,
  set,
  update,
} from 'firebase/database'
import {
  generateCsvContent,
  generatePrintableReportHtml,
} from '../utils/exportUtils.js'

const projectId = 'demo-infravolt-department-ownership'
let testEnv

const baseData = {
  users: {
    'dept-a': {
      uid: 'dept-a',
      email: 'dept-a@example.invalid',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ED-A',
    },
    'dept-b': {
      uid: 'dept-b',
      email: 'dept-b@example.invalid',
      role: 'department',
      accountStatus: 'active',
      departmentId: 'ED-B',
      organizationId: 'ED-B',
    },
    'engineer-a': {
      uid: 'engineer-a',
      email: 'engineer-a@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
      departmentId: 'ED-A',
      organizationId: 'ED-A',
    },
    'engineer-b': {
      uid: 'engineer-b',
      email: 'engineer-b@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
      departmentId: 'ED-B',
      organizationId: 'ED-B',
    },
    'unassigned-engineer': {
      uid: 'unassigned-engineer',
      email: 'unassigned-engineer@example.invalid',
      role: 'engineer',
      accountStatus: 'active',
    },
    'admin-1': {
      uid: 'admin-1',
      email: 'admin-1@example.invalid',
      role: 'super_admin',
      accountStatus: 'active',
    },
  },
  departments: {
    'ED-A': { id: 'ED-A', status: 'Active', verificationStatus: 'APPROVED' },
    'ED-B': { id: 'ED-B', status: 'Active', verificationStatus: 'APPROVED' },
  },
  infrastructure: {
    'AST-A': { id: 'AST-A', assetId: 'AST-A', name: 'Asset A', type: 'Pole', status: 'Active', departmentId: 'ED-A' },
    'AST-B': { id: 'AST-B', assetId: 'AST-B', name: 'Asset B', type: 'Pole', status: 'Active', departmentId: 'ED-B' },
    'AST-LEGACY': { id: 'AST-LEGACY', assetId: 'AST-LEGACY', name: 'Legacy asset', type: 'Pole', status: 'Active' },
  },
  projects: {
    'PRJ-A': { id: 'PRJ-A', name: 'Project A', status: 'Planned', departmentId: 'ED-A', assetId: 'AST-A', budget: '1', deadline: '2030-01-01' },
    'PRJ-B': { id: 'PRJ-B', name: 'Project B', status: 'Planned', departmentId: 'ED-B', assetId: 'AST-B', budget: '1', deadline: '2030-01-01' },
  },
  feasibility: {
    'TFC-A': {
      id: 'TFC-A',
      assetId: 'AST-A',
      departmentId: 'ED-A',
      engineerUid: 'engineer-a',
      createdByUid: 'engineer-a',
      proposedSolution: 'Solution A',
      verdict: 'Technically Feasible',
      status: 'Approved',
    },
    'TFC-B': {
      id: 'TFC-B',
      assetId: 'AST-B',
      departmentId: 'ED-B',
      engineerUid: 'engineer-b',
      createdByUid: 'engineer-b',
      proposedSolution: 'Solution B',
      verdict: 'Technically Feasible',
      status: 'Approved',
    },
    'TFC-LEGACY': {
      id: 'TFC-LEGACY',
      assetId: 'AST-LEGACY',
      engineerUid: 'engineer-a',
      createdByUid: 'engineer-a',
      proposedSolution: 'Unresolved legacy solution',
      verdict: 'Technically Feasible',
      status: 'Approved',
    },
  },
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    database: {
      host: '127.0.0.1',
      port: 9000,
      rules: fs.readFileSync('database.rules.json', 'utf8'),
    },
  })
})

beforeEach(async () => {
  await testEnv.clearDatabase()
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await set(ref(context.database()), baseData)
  })
})

after(async () => {
  await testEnv?.cleanup()
})

test('departments read their own assets and feasibility records with department-constrained queries', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const departmentB = testEnv.authenticatedContext('dept-b').database()

  const assetsA = await assertSucceeds(get(query(ref(departmentA, 'infrastructure'), orderByChild('departmentId'), equalTo('ED-A'))))
  const feasibilityA = await assertSucceeds(get(query(ref(departmentA, 'feasibility'), orderByChild('departmentId'), equalTo('ED-A'))))
  const assetsB = await assertSucceeds(get(query(ref(departmentB, 'infrastructure'), orderByChild('departmentId'), equalTo('ED-B'))))
  const feasibilityB = await assertSucceeds(get(query(ref(departmentB, 'feasibility'), orderByChild('departmentId'), equalTo('ED-B'))))

  assert.deepEqual(Object.keys(assetsA.val()), ['AST-A'])
  assert.deepEqual(Object.keys(feasibilityA.val()), ['TFC-A'])
  assert.deepEqual(Object.keys(assetsB.val()), ['AST-B'])
  assert.deepEqual(Object.keys(feasibilityB.val()), ['TFC-B'])
})

test('department collection reads without the ownership query are denied', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(get(ref(departmentA, 'feasibility')))
})

test('departments cannot query or directly read another department assessment', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(get(query(ref(departmentA, 'feasibility'), orderByChild('departmentId'), equalTo('ED-B'))))
  await assertFails(get(ref(departmentA, 'feasibility/TFC-B')))
})

test('departments cannot read another department project', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertSucceeds(get(ref(departmentA, 'projects/PRJ-A')))
  await assertFails(get(ref(departmentA, 'projects/PRJ-B')))
})

test('unresolved legacy assessments remain available to Super Admin but not departments', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const admin = testEnv.authenticatedContext('admin-1').database()

  await assertFails(get(ref(departmentA, 'feasibility/TFC-LEGACY')))
  await assertFails(get(ref(departmentA, 'infrastructure/AST-LEGACY')))
  await assertSucceeds(get(ref(engineerA, 'feasibility/TFC-LEGACY')))
  const allRecords = await assertSucceeds(get(ref(admin, 'feasibility')))
  assert.equal(allRecords.child('TFC-LEGACY').exists(), true)
  const allAssets = await assertSucceeds(get(ref(admin, 'infrastructure')))
  assert.equal(allAssets.child('AST-LEGACY').exists(), true)
})

test('engineers cannot create an assessment for another department asset', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  await assertFails(set(ref(engineerA, 'feasibility/TFC-CROSS'), {
    id: 'TFC-CROSS',
    assetId: 'AST-B',
    departmentId: 'ED-B',
    engineerUid: 'engineer-a',
    createdByUid: 'engineer-a',
    proposedSolution: 'Must be rejected',
    verdict: 'Technically Feasible',
    status: 'Approved',
  }))
})

test('an assessment project must reference the same asset and department', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  await assertFails(set(ref(engineerA, 'feasibility/TFC-MISMATCH'), {
    id: 'TFC-MISMATCH',
    assetId: 'AST-A',
    departmentId: 'ED-A',
    projectId: 'PRJ-B',
    engineerUid: 'engineer-a',
    createdByUid: 'engineer-a',
    proposedSolution: 'Must be rejected',
    verdict: 'Technically Feasible',
    status: 'Approved',
  }))
})

test('approved engineers can create and read a department-owned assessment', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  const record = {
    id: 'TFC-NEW',
    assetId: 'AST-A',
    departmentId: 'ED-A',
    projectId: 'PRJ-A',
    engineerUid: 'engineer-a',
    createdByUid: 'engineer-a',
    proposedSolution: 'Verified solution',
    verdict: 'Technically Feasible',
    status: 'Approved',
  }

  await assertSucceeds(set(ref(engineerA, 'feasibility/TFC-NEW'), record))
  const ownRecords = await assertSucceeds(get(query(ref(engineerA, 'feasibility'), orderByChild('engineerUid'), equalTo('engineer-a'))))
  assert.equal(ownRecords.child('TFC-NEW').child('id').val(), 'TFC-NEW')
  assert.equal(ownRecords.child('TFC-NEW').child('assetId').val(), 'AST-A')
  assert.equal(ownRecords.child('TFC-NEW').child('proposedSolution').val(), 'Verified solution')
  assert.equal(Object.keys(ownRecords.val()).length, 3)

  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const departmentRecords = await assertSucceeds(get(query(
    ref(departmentA, 'feasibility'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  assert.equal(Object.keys(departmentRecords.val()).length, 2)
  assert.equal(departmentRecords.child('TFC-NEW').child('id').val(), 'TFC-NEW')
})

test('CSV and printable report exports use the same authorized assessment dataset', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const snapshot = await assertSucceeds(get(query(
    ref(departmentA, 'feasibility'),
    orderByChild('departmentId'),
    equalTo('ED-A'),
  )))
  const records = Object.entries(snapshot.val()).map(([id, record]) => ({ id, ...record }))
  const columns = [
    { key: 'id', label: 'TFC ID' },
    { key: 'assetId', label: 'Asset ID' },
    { key: 'proposedSolution', label: 'Proposed Solution' },
  ]

  const csv = generateCsvContent(records, columns, {
    title: 'Technical Feasibility Report',
    organization: 'Department A',
    organizationId: 'ED-A',
  })
  const printable = generatePrintableReportHtml({
    title: 'Technical Feasibility Report',
    organization: 'Department A',
    organizationId: 'ED-A',
    jurisdiction: 'Department A',
    summary: 'Authorized assessments',
  }, columns, records)

  assert.match(csv, /TFC-A/)
  assert.match(csv, /AST-A/)
  assert.match(csv, /Solution A/)
  assert.match(printable, /TFC-A/)
  assert.match(printable, /AST-A/)
  assert.match(printable, /Solution A/)
  assert.doesNotMatch(csv, /TFC-B/)
  assert.doesNotMatch(printable, /TFC-B/)
})

test('users cannot modify their own trusted organization or department membership', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  const unassignedEngineer = testEnv.authenticatedContext('unassigned-engineer').database()
  await assertFails(update(ref(departmentA, 'users/dept-a'), {
    departmentId: 'ED-B',
    organizationId: 'ED-B',
  }))
  await assertFails(update(ref(unassignedEngineer, 'users/unassigned-engineer'), {
    departmentId: 'ED-A',
    organizationId: 'ED-A',
  }))
})

test('Super Admin can assign trusted membership after verification', async () => {
  const admin = testEnv.authenticatedContext('admin-1').database()
  await assertSucceeds(update(ref(admin, 'users/engineer-a'), {
    departmentId: 'ED-B',
    organizationId: 'ED-B',
  }))
})

test('department users cannot change asset ownership', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a').database()
  await assertFails(update(ref(departmentA, 'infrastructure/AST-A'), { departmentId: 'ED-B' }))
})

test('new assets require the authenticated member department', async () => {
  const engineerA = testEnv.authenticatedContext('engineer-a').database()
  await assertSucceeds(set(ref(engineerA, 'infrastructure/AST-NEW'), {
    id: 'AST-NEW',
    assetId: 'AST-NEW',
    name: 'New asset',
    type: 'Pole',
    status: 'Active',
    departmentId: 'ED-A',
    departmentOwnershipVerifiedBy: 'engineer-a',
    departmentOwnershipVerifiedAt: 1,
  }))
  await assertFails(set(ref(engineerA, 'infrastructure/AST-WRONG'), {
    id: 'AST-WRONG',
    assetId: 'AST-WRONG',
    name: 'Wrong-owner asset',
    type: 'Pole',
    status: 'Active',
    departmentId: 'ED-B',
    departmentOwnershipVerifiedBy: 'engineer-a',
    departmentOwnershipVerifiedAt: 1,
  }))
})

test('Super Admin ownership correction records verifier and timestamp', async () => {
  const admin = testEnv.authenticatedContext('admin-1').database()
  await assertSucceeds(update(ref(admin, 'infrastructure/AST-A'), {
    departmentId: 'ED-B',
    departmentOwnershipVerifiedBy: 'admin-1',
    departmentOwnershipVerifiedAt: 2,
  }))
})

test('Super Admin can read all assessments and unresolved legacy data', async () => {
  const admin = testEnv.authenticatedContext('admin-1').database()
  const allRecords = await assertSucceeds(get(ref(admin, 'feasibility')))
  assert.deepEqual(Object.keys(allRecords.val()).sort(), ['TFC-A', 'TFC-B', 'TFC-LEGACY'])
})
