/**
 * INFraVolt Firebase Cloud Messaging (FCM) Service
 * Provides client-side permission handling, token registration, and foreground message reception.
 * All outbound push message dispatch is handled securely via trusted server-side mechanisms.
 */

import { child, ref, remove, set } from 'firebase/database'
import { database, firebaseApp } from './firebaseConfig.js'

const LOCAL_STORAGE_DECLINED_KEY = 'infravolt_push_declined'
const LOCAL_STORAGE_TOKEN_KEY = 'infravolt_fcm_token'

/**
 * Checks whether browser push notifications and FCM are supported in the current environment.
 * @returns {Promise<boolean>}
 */
export async function isFcmSupported() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false
  }

  const hasNativeSupport =
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window

  if (!hasNativeSupport) return false

  try {
    const { isSupported } = await import('firebase/messaging')
    return await isSupported()
  } catch {
    return false
  }
}

/**
 * Returns the current notification permission state: 'default' | 'granted' | 'denied'.
 * @returns {NotificationPermission|'unsupported'}
 */
export function getPushPermissionStatus() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }
  return Notification.permission
}

/**
 * Checks if the user previously dismissed or declined push notification prompt.
 * @returns {boolean}
 */
export function hasUserDeclinedPush() {
  if (typeof window === 'undefined') return false
  return (
    localStorage.getItem(LOCAL_STORAGE_DECLINED_KEY) === 'true' ||
    Notification.permission === 'denied'
  )
}

/**
 * Records user decision to decline push notifications to prevent repeated prompting.
 * @param {boolean} [declined=true]
 */
export function setUserDeclinedPush(declined = true) {
  if (typeof window === 'undefined') return
  if (declined) {
    localStorage.setItem(LOCAL_STORAGE_DECLINED_KEY, 'true')
  } else {
    localStorage.removeItem(LOCAL_STORAGE_DECLINED_KEY)
  }
}

/**
 * Lazily initializes and returns Firebase Messaging instance.
 * @returns {Promise<import('firebase/messaging').Messaging|null>}
 */
let messagingInstance = null
export async function getMessagingInstance() {
  if (messagingInstance) return messagingInstance
  if (!firebaseApp) return null

  const supported = await isFcmSupported()
  if (!supported) return null

  try {
    const { getMessaging } = await import('firebase/messaging')
    messagingInstance = getMessaging(firebaseApp)
    return messagingInstance
  } catch (err) {
    console.warn('[fcmService] Failed to initialize Firebase Messaging:', err?.message)
    return null
  }
}

/**
 * Registers the Service Worker for push notifications.
 * @returns {Promise<ServiceWorkerRegistration|null>}
 */
export async function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null
  }

  try {
    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    })
    await navigator.serviceWorker.ready
    return registration
  } catch (err) {
    console.warn('[fcmService] Service worker registration failed:', err?.message)
    return null
  }
}

/**
 * Simple hash helper to create safe Realtime Database keys from tokens.
 * @param {string} token
 * @returns {string}
 */
function sanitizeTokenKey(token) {
  let hash = 0
  for (let i = 0; i < token.length; i++) {
    hash = (hash << 5) - hash + token.charCodeAt(i)
    hash |= 0
  }
  return `tok_${Math.abs(hash)}`
}

/**
 * Requests browser notification permission and securely stores the FCM token under `/fcm_tokens/{uid}`.
 *
 * @param {Object} currentUser - Authenticated user context.
 * @returns {Promise<{ granted: boolean, token?: string, error?: string }>}
 */
export async function requestAndRegisterPush(currentUser) {
  if (!currentUser?.uid) {
    return { granted: false, error: 'User must be authenticated to register for push notifications.' }
  }

  const supported = await isFcmSupported()
  if (!supported) {
    return { granted: false, error: 'Browser push notifications are not supported on this device/browser.' }
  }

  if (Notification.permission === 'denied') {
    setUserDeclinedPush(true)
    return { granted: false, error: 'Notifications are blocked in your browser settings. Please enable them manually.' }
  }

  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      setUserDeclinedPush(true)
      return { granted: false, error: 'Notification permission was not granted.' }
    }

    // Permission granted - clear declined flag
    setUserDeclinedPush(false)

    const swReg = await registerServiceWorker()
    const messaging = await getMessagingInstance()
    if (!messaging) {
      return { granted: true, error: 'Firebase Messaging could not be initialized.' }
    }

    const { getToken } = await import('firebase/messaging')
    const vapidKey = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_VAPID_KEY) || undefined

    const token = await getToken(messaging, {
      serviceWorkerRegistration: swReg || undefined,
      vapidKey,
    })

    if (token) {
      localStorage.setItem(LOCAL_STORAGE_TOKEN_KEY, token)

      if (database) {
        const tokenKey = sanitizeTokenKey(token)
        const tokenRef = child(ref(database), `fcm_tokens/${currentUser.uid}/${tokenKey}`)
        await set(tokenRef, {
          token,
          uid: currentUser.uid,
          platform: 'web',
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        })
      }

      return { granted: true, token }
    }

    return { granted: true }
  } catch (err) {
    console.warn('[fcmService] Push registration error:', err?.message)
    return { granted: false, error: err?.message || 'Failed to complete push notification registration.' }
  }
}

/**
 * Unregisters the user's push token and cleans up Realtime Database registration.
 *
 * @param {Object} currentUser
 * @returns {Promise<boolean>}
 */
export async function unregisterPush(currentUser) {
  const token = typeof window !== 'undefined' ? localStorage.getItem(LOCAL_STORAGE_TOKEN_KEY) : null

  if (typeof window !== 'undefined') {
    localStorage.removeItem(LOCAL_STORAGE_TOKEN_KEY)
    setUserDeclinedPush(true)
  }

  if (currentUser?.uid && token && database) {
    try {
      const tokenKey = sanitizeTokenKey(token)
      const tokenRef = child(ref(database), `fcm_tokens/${currentUser.uid}/${tokenKey}`)
      await remove(tokenRef)
      return true
    } catch (err) {
      console.warn('[fcmService] Push unregister cleanup failed:', err?.message)
    }
  }

  return true
}

/**
 * Listens for incoming FCM messages in foreground.
 * @param {(payload: Object) => void} onMessageReceived
 * @returns {Promise<(() => void)|null>} Teardown unsubscribe function
 */
export async function listenForegroundMessages(onMessageReceived) {
  const messaging = await getMessagingInstance()
  if (!messaging) return null

  try {
    const { onMessage } = await import('firebase/messaging')
    return onMessage(messaging, (payload) => {
      if (typeof onMessageReceived === 'function') {
        onMessageReceived(payload)
      }
    })
  } catch (err) {
    console.warn('[fcmService] Foreground listener setup error:', err?.message)
    return null
  }
}
