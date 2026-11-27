import test from 'node:test'
import assert from 'node:assert/strict'
import {
  snapshotToArray,
  buildQuery,
  getCollection,
  getRecord,
  createRecord,
  updateRecord,
  deleteRecord,
  updateRecordStatus,
} from '../services/firebase/dbService.js'

test('1. snapshotToArray returns empty array for null or non-existent snapshot', () => {
  assert.deepEqual(snapshotToArray(null), [])
  assert.deepEqual(snapshotToArray({ exists: () => false }), [])
  assert.deepEqual(snapshotToArray({ exists: () => true, val: () => null }), [])
  assert.deepEqual(snapshotToArray({ exists: () => true, val: () => 'scalar' }), [])
})

test('2. snapshotToArray converts key-value objects into array with id', () => {
  const fakeSnapshot = {
    exists: () => true,
    val: () => ({
      'MH-P-10482': { name: 'Concrete pole', type: 'Pole', area: 'Shivaji Nagar' },
      'MH-T-2081': { name: 'Transformer 250 kVA', type: 'Transformer', area: 'Kothrud' },
    }),
  }

  const result = snapshotToArray(fakeSnapshot)
  assert.equal(result.length, 2)
  assert.equal(result[0].id, 'MH-P-10482')
  assert.equal(result[0].name, 'Concrete pole')
  assert.equal(result[1].id, 'MH-T-2081')
  assert.equal(result[1].type, 'Transformer')
})

test('3. buildQuery applies query options without mutating ref', () => {
  const fakeRef = { path: 'infrastructure' }
  const noOptQuery = buildQuery(fakeRef, {})
  assert.equal(noOptQuery, fakeRef)
})

test('4. Methods assert Firebase Realtime Database initialization', async () => {
  // In Node test runner without env vars, database is not configured.
  await assert.rejects(
    async () => getCollection('infrastructure'),
    /Firebase Realtime Database is not configured/,
  )

  await assert.rejects(
    async () => getRecord('infrastructure', 'MH-P-10482'),
    /Firebase Realtime Database is not configured/,
  )

  await assert.rejects(
    async () => createRecord('infrastructure', { name: 'Test' }),
    /Firebase Realtime Database is not configured/,
  )

  await assert.rejects(
    async () => updateRecord('infrastructure', 'MH-P-10482', { name: 'Test' }),
    /Firebase Realtime Database is not configured/,
  )

  await assert.rejects(
    async () => deleteRecord('infrastructure', 'MH-P-10482'),
    /Firebase Realtime Database is not configured/,
  )

  await assert.rejects(
    async () => updateRecordStatus('infrastructure', 'MH-P-10482', 'Assessed'),
    /Firebase Realtime Database is not configured/,
  )
})
