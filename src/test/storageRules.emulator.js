import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { getBytes, ref, uploadBytes } from 'firebase/storage'

const projectId = 'demo-infravolt-local'
const ownPath = 'documents/infrastructure/AST-A/DOC-ED-A/asset-a.pdf'
const otherPath = 'documents/infrastructure/AST-B/DOC-ED-B/asset-b.pdf'
let testEnv

const ownMetadata = {
  uploadedBy: 'engineer-a',
  documentId: 'DOC-ED-A',
  relatedEntityType: 'infrastructure',
  relatedEntityId: 'AST-A',
  departmentId: 'ED-A',
  organizationId: 'ORG-A',
}
const otherMetadata = {
  uploadedBy: 'engineer-b',
  documentId: 'DOC-ED-B',
  relatedEntityType: 'infrastructure',
  relatedEntityId: 'AST-B',
  departmentId: 'ED-B',
  organizationId: 'ORG-B',
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: fs.readFileSync('storage.rules', 'utf8'),
    },
  })
})

beforeEach(async () => {
  await testEnv.clearStorage()
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await Promise.all([
      uploadBytes(ref(context.storage(), ownPath), new Uint8Array([1]), {
        contentType: 'application/pdf',
        customMetadata: ownMetadata,
      }),
      uploadBytes(ref(context.storage(), otherPath), new Uint8Array([2]), {
        contentType: 'application/pdf',
        customMetadata: otherMetadata,
      }),
    ])
  })
})

after(async () => {
  await testEnv?.cleanup()
})

test('active department and engineer users can retrieve only documents in their own department', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a', {
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
  }).storage()
  const engineerA = testEnv.authenticatedContext('engineer-a', {
    role: 'engineer',
    accountStatus: 'active',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
  }).storage()
  const departmentB = testEnv.authenticatedContext('dept-b', {
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-B',
    organizationId: 'ORG-B',
  }).storage()

  assert.deepEqual(Array.from(new Uint8Array(await assertSucceeds(getBytes(ref(departmentA, ownPath))))), [1])
  assert.deepEqual(Array.from(new Uint8Array(await assertSucceeds(getBytes(ref(engineerA, ownPath))))), [1])
  await assertFails(getBytes(ref(departmentA, otherPath)))
  await assertFails(getBytes(ref(departmentB, ownPath)))
})

test('missing or inactive role claims cannot read documents', async () => {
  const roleless = testEnv.authenticatedContext('roleless-user', {
    accountStatus: 'active',
  }).storage()
  const inactive = testEnv.authenticatedContext('inactive-user', {
    role: 'department',
    accountStatus: 'suspended',
    departmentId: 'ED-A',
  }).storage()

  await assertFails(getBytes(ref(roleless, ownPath)))
  await assertFails(getBytes(ref(inactive, ownPath)))
})

test('uploads require an authenticated role and matching tenant metadata', async () => {
  const departmentA = testEnv.authenticatedContext('dept-a', {
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-A',
    organizationId: 'ORG-A',
  }).storage()
  const roleless = testEnv.authenticatedContext('roleless-user', {
    accountStatus: 'active',
  }).storage()

  await assertSucceeds(uploadBytes(ref(departmentA, 'documents/infrastructure/AST-A/DOC-NEW/own.pdf'), new Uint8Array([3]), {
    contentType: 'application/pdf',
    customMetadata: {
      ...ownMetadata,
      uploadedBy: 'dept-a',
      documentId: 'DOC-NEW',
    },
  }))
  await assertFails(uploadBytes(ref(departmentA, 'documents/infrastructure/AST-B/DOC-WRONG/cross.pdf'), new Uint8Array([4]), {
    contentType: 'application/pdf',
    customMetadata: {
      ...otherMetadata,
      uploadedBy: 'dept-a',
      documentId: 'DOC-WRONG',
    },
  }))
  await assertFails(uploadBytes(ref(roleless, 'documents/infrastructure/AST-A/DOC-ROLELESS/blocked.pdf'), new Uint8Array([5]), {
    contentType: 'application/pdf',
    customMetadata: {
      ...ownMetadata,
      uploadedBy: 'roleless-user',
      documentId: 'DOC-ROLELESS',
    },
  }))
})

test('Super Admin can retrieve tenant documents without department claims', async () => {
  const admin = testEnv.authenticatedContext('admin-1', {
    role: 'super_admin',
    accountStatus: 'active',
  }).storage()
  assert.deepEqual(Array.from(new Uint8Array(await assertSucceeds(getBytes(ref(admin, otherPath))))), [2])
})
