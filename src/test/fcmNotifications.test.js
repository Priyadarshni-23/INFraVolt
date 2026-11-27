import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { formatNotificationTime } from '../services/firebase/notificationService.js'
import {
  isFcmSupported,
  getPushPermissionStatus,
  hasUserDeclinedPush,
  setUserDeclinedPush,
} from '../services/firebase/fcmService.js'

test('formatNotificationTime: Pure deterministic relative time calculations', () => {
  const refTime = 1700000000000 // Arbitrary fixed baseline
  const oneMinute = 60 * 1000
  const oneHour = 60 * oneMinute
  const oneDay = 24 * oneHour

  // Just now (< 60s)
  assert.equal(formatNotificationTime(refTime - 10000, refTime), 'Just now')
  assert.equal(formatNotificationTime(refTime - 45000, refTime), 'Just now')

  // Minutes ago (1m to 59m)
  assert.equal(formatNotificationTime(refTime - (5 * oneMinute), refTime), '5m ago')
  assert.equal(formatNotificationTime(refTime - (59 * oneMinute), refTime), '59m ago')

  // Hours ago (1h to 23h)
  assert.equal(formatNotificationTime(refTime - (1 * oneHour), refTime), '1h ago')
  assert.equal(formatNotificationTime(refTime - (12 * oneHour), refTime), '12h ago')
  assert.equal(formatNotificationTime(refTime - (23 * oneHour), refTime), '23h ago')

  // Days ago (1d to 6d)
  assert.equal(formatNotificationTime(refTime - (1 * oneDay), refTime), '1d ago')
  assert.equal(formatNotificationTime(refTime - (6 * oneDay), refTime), '6d ago')

  // Older than 7 days should format date string
  const oldTimestamp = refTime - (15 * oneDay)
  const formatted = formatNotificationTime(oldTimestamp, refTime)
  assert.ok(formatted.length > 0)
  assert.ok(!formatted.includes('ago'), 'Timestamps older than 7 days should use calendar date formatting')

  // Graceful fallback for invalid/missing timestamps
  assert.equal(formatNotificationTime(null, refTime), 'Recently')
  assert.equal(formatNotificationTime(undefined, refTime), 'Recently')
  assert.equal(formatNotificationTime(0, refTime), 'Recently')
  assert.equal(formatNotificationTime('invalid', refTime), 'Recently')
})

test('Unread notification filter & count logic', () => {
  const sampleNotifications = [
    { id: '1', title: 'Survey Assigned', read: false, isRead: false },
    { id: '2', title: 'Survey Approved', read: true, isRead: false },
    { id: '3', title: 'Department Registered', read: false, isRead: true },
    { id: '4', title: 'New Risk Alert', read: false },
    { id: '5', title: 'Infrastructure Inspection', isRead: false },
  ]

  const unreadCount = sampleNotifications.filter((n) => !n.read && !n.isRead).length
  assert.equal(unreadCount, 3, 'Should count only notifications where neither read nor isRead is true')

  // Test marking an unread notification as read
  const updatedNotifications = sampleNotifications.map((n) =>
    n.id === '1' ? { ...n, read: true, isRead: true } : n
  )
  const newUnreadCount = updatedNotifications.filter((n) => !n.read && !n.isRead).length
  assert.equal(newUnreadCount, 2, 'Unread count must dynamically decrease upon reading')
})

test('FCM Service: Push permission and decline preference handling', async () => {
  // In Node environment, browser Notification and ServiceWorker APIs are not defined
  const supported = await isFcmSupported()
  assert.equal(typeof supported, 'boolean')
  assert.equal(supported, false, 'In Node testing environment, FCM is detected as unsupported')

  const status = getPushPermissionStatus()
  assert.equal(status, 'unsupported', 'Should return unsupported in environment without Notification API')

  // Decline preference persistence
  // In Node environment without window.localStorage, hasUserDeclinedPush safely falls back to false without crashing
  assert.equal(hasUserDeclinedPush(), false)
  // setUserDeclinedPush does not throw even without window.localStorage
  assert.doesNotThrow(() => setUserDeclinedPush(true))
})

test('Database Security Rules AST: /fcm_tokens security & schema validation', () => {
  const rulesPath = path.resolve('database.rules.json')
  assert.ok(fs.existsSync(rulesPath), 'database.rules.json must exist')

  const rulesContent = fs.readFileSync(rulesPath, 'utf8')
  const rules = JSON.parse(rulesContent)

  const tokensNode = rules.rules.fcm_tokens
  assert.ok(tokensNode, '/fcm_tokens node must exist in database.rules.json')

  const userTokenNode = tokensNode.$uid
  assert.ok(userTokenNode, '$uid node must exist under /fcm_tokens')

  // Read rule: Only token owner or Super Admin
  const readRule = userTokenNode['.read']
  assert.ok(readRule, 'Token node must specify a .read rule')
  assert.ok(readRule.includes('auth.uid === $uid'), 'Owner must be allowed to read their own FCM token')
  assert.ok(readRule.includes('super_admin'), 'Super Admin can inspect device tokens')

  // Write rule: Only token owner or Super Admin
  const writeRule = userTokenNode['.write']
  assert.ok(writeRule, 'Token node must specify a .write rule')
  assert.ok(writeRule.includes('auth.uid === $uid'), 'Owner must be allowed to register/update their own FCM token')
  assert.ok(writeRule.includes('super_admin'), 'Super Admin can manage/clean tokens')

  // Validation rule: Must have token, platform, updatedAt
  const validateRule = userTokenNode['.validate']
  assert.ok(validateRule, 'Token node must specify a .validate rule')
  assert.ok(
    validateRule.includes("newData.hasChildren(['token', 'platform', 'updatedAt'])"),
    'Must validate required token fields: token, platform, updatedAt'
  )
})
