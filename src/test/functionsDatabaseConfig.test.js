import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { resolveDatabaseUrl } = require('../../functions/databaseConfig')

test('emulator URL uses the configured default RTDB namespace over the CLI project namespace', () => {
  assert.equal(
    resolveDatabaseUrl({
      firebaseConfigDatabaseUrl: 'http://127.0.0.1:9000/?ns=demo-infravolt-local',
      databaseEmulatorHost: '127.0.0.1:9000',
      projectId: 'demo-infravolt-local',
    }),
    'http://127.0.0.1:9000/?ns=demo-infravolt-local-default-rtdb',
  )
})

test('explicit database URL takes precedence over emulator and Firebase config URLs', () => {
  assert.equal(
    resolveDatabaseUrl({
      databaseUrl: 'https://explicit.example.test',
      firebaseConfigDatabaseUrl: 'http://127.0.0.1:9000/?ns=wrong',
      databaseEmulatorHost: '127.0.0.1:9000',
      projectId: 'demo-infravolt-local',
    }),
    'https://explicit.example.test',
  )
})

test('non-emulator configuration preserves the Firebase database URL', () => {
  assert.equal(
    resolveDatabaseUrl({
      firebaseConfigDatabaseUrl: 'https://production.example.test',
      projectId: 'production-project',
    }),
    'https://production.example.test',
  )
})
