import { getApps, initializeApp } from 'firebase/app'
import { initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } from 'firebase/app-check'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectDatabaseEmulator, getDatabase } from 'firebase/database'
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions'
import { connectStorageEmulator, getStorage } from 'firebase/storage'
import { logDiagnostic } from '../../utils/diagnosticLogger.js'

const runtimeFirebaseConfig = typeof window !== 'undefined' && window.__INFRAVOLT_FIREBASE_CONFIG__
  ? window.__INFRAVOLT_FIREBASE_CONFIG__
  : {}

function cleanEnv(val) {
  if (typeof val !== 'string') return val
  let cleaned = val.trim()
  if (cleaned.endsWith(',')) cleaned = cleaned.slice(0, -1).trim()
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim()
  }
  return cleaned
}

const viteMetaEnv = {
  VITE_FIREBASE_API_KEY: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_API_KEY : undefined,
  VITE_FIREBASE_AUTH_DOMAIN: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN : undefined,
  VITE_FIREBASE_DATABASE_URL: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_DATABASE_URL : undefined,
  VITE_FIREBASE_PROJECT_ID: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_PROJECT_ID : undefined,
  VITE_FIREBASE_STORAGE_BUCKET: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET : undefined,
  VITE_FIREBASE_MESSAGING_SENDER_ID: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID : undefined,
  VITE_FIREBASE_APP_ID: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_APP_ID : undefined,
  VITE_FIREBASE_APPCHECK_SITE_KEY: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_APPCHECK_SITE_KEY : undefined,
  VITE_FIREBASE_APPCHECK_PROVIDER: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_APPCHECK_PROVIDER : undefined,
  VITE_USE_FIREBASE_EMULATORS: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_USE_FIREBASE_EMULATORS : undefined,
  VITE_FIREBASE_FUNCTIONS_REGION: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_FIREBASE_FUNCTIONS_REGION : undefined,
  DEV: typeof import.meta !== 'undefined' ? import.meta.env?.DEV : false,
}
const processEnv = (typeof globalThis !== 'undefined' && globalThis.process?.env) ? globalThis.process.env : {}
const getEnvVal = (key) => viteMetaEnv[key] || processEnv[key]

const configValues = {
  apiKey: cleanEnv(getEnvVal('VITE_FIREBASE_API_KEY') || runtimeFirebaseConfig.apiKey || getEnvVal('FIREBASE_API_KEY')),
  authDomain: cleanEnv(getEnvVal('VITE_FIREBASE_AUTH_DOMAIN') || runtimeFirebaseConfig.authDomain || getEnvVal('FIREBASE_AUTH_DOMAIN')),
  databaseURL: cleanEnv(getEnvVal('VITE_FIREBASE_DATABASE_URL') || runtimeFirebaseConfig.databaseURL || getEnvVal('FIREBASE_DATABASE_URL')),
  projectId: cleanEnv(getEnvVal('VITE_FIREBASE_PROJECT_ID') || runtimeFirebaseConfig.projectId || getEnvVal('FIREBASE_PROJECT_ID')),
  storageBucket: cleanEnv(getEnvVal('VITE_FIREBASE_STORAGE_BUCKET') || runtimeFirebaseConfig.storageBucket || getEnvVal('FIREBASE_STORAGE_BUCKET')),
  messagingSenderId: cleanEnv(getEnvVal('VITE_FIREBASE_MESSAGING_SENDER_ID') || runtimeFirebaseConfig.messagingSenderId || getEnvVal('FIREBASE_MESSAGING_SENDER_ID')),
  appId: cleanEnv(getEnvVal('VITE_FIREBASE_APP_ID') || runtimeFirebaseConfig.appId || getEnvVal('FIREBASE_APP_ID')),
}
const config = Object.fromEntries(
  Object.entries(configValues).filter(([, value]) => Boolean(value)),
)
const requiredConfigKeys = ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId']

export const firebaseConfigured = requiredConfigKeys.every((key) => Boolean(config[key]))
export const firebaseApp = firebaseConfigured
  ? getApps()[0] || initializeApp(config)
  : null
const appCheckSiteKey = cleanEnv(getEnvVal('VITE_FIREBASE_APPCHECK_SITE_KEY')) || ''
export const useEmulators = getEnvVal('VITE_USE_FIREBASE_EMULATORS') === 'true'
const isLocalDevelopment = Boolean(viteMetaEnv.DEV)
  && (typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location?.hostname))
const appCheckDebugSetting = import.meta.env?.DEV ? import.meta.env?.VITE_FIREBASE_APPCHECK_DEBUG : undefined
const appCheckDebugTokenVal = import.meta.env?.DEV ? cleanEnv(import.meta.env?.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN) : undefined
const useAppCheckDebugProvider = isLocalDevelopment
  && !useEmulators
  && (Boolean(appCheckDebugTokenVal) || appCheckDebugSetting === 'true' || (typeof window !== 'undefined' && Boolean(window.FIREBASE_APPCHECK_DEBUG_TOKEN)))

const appCheckProviderType = cleanEnv(getEnvVal('VITE_FIREBASE_APPCHECK_PROVIDER'))?.toLowerCase() || 'v3'

let initializedAppCheck = null

if (typeof window !== 'undefined' && typeof document !== 'undefined' && firebaseApp && !useEmulators) {
  if (useAppCheckDebugProvider) {
    window.FIREBASE_APPCHECK_DEBUG_TOKEN = appCheckDebugTokenVal || (typeof window.FIREBASE_APPCHECK_DEBUG_TOKEN === 'string' ? window.FIREBASE_APPCHECK_DEBUG_TOKEN : true)
  }

  if (appCheckSiteKey) {
    if (window.__INFRAVOLT_APPCHECK_INSTANCE__) {
      initializedAppCheck = window.__INFRAVOLT_APPCHECK_INSTANCE__
    } else {
      try {
        const provider = appCheckProviderType === 'enterprise'
          ? new ReCaptchaEnterpriseProvider(appCheckSiteKey)
          : new ReCaptchaV3Provider(appCheckSiteKey)

        initializedAppCheck = initializeAppCheck(firebaseApp, {
          provider,
          isTokenAutoRefreshEnabled: true,
        })
        window.__INFRAVOLT_APPCHECK_INSTANCE__ = initializedAppCheck
        logDiagnostic('APP_CHECK_INITIALIZED', {
          providerType: appCheckProviderType,
          useDebugProvider: useAppCheckDebugProvider,
          hasSiteKey: Boolean(appCheckSiteKey),
        })
      } catch (err) {
        logDiagnostic('APP_CHECK_INIT_ERROR', {
          errorMessage: err?.message,
          errorCode: err?.code,
        })
        if (err?.code === 'appCheck/already-initialized' || err?.message?.includes('already-initialized')) {
          initializedAppCheck = window.__INFRAVOLT_APPCHECK_INSTANCE__ || null
        } else {
          console.warn('Firebase App Check initialization was skipped gracefully:', err?.message || err)
          initializedAppCheck = null
        }
      }
    }
  }
}

export const appCheck = initializedAppCheck

export const auth = firebaseApp ? getAuth(firebaseApp) : null
export const database = firebaseApp && config.databaseURL ? getDatabase(firebaseApp) : null
export const storage = (() => {
  if (!firebaseApp) return null
  const bucketSpec = config.storageBucket
    ? (config.storageBucket.startsWith('gs://') ? config.storageBucket : `gs://${config.storageBucket}`)
    : undefined
  const s = bucketSpec ? getStorage(firebaseApp, bucketSpec) : getStorage(firebaseApp)
  if (s) {
    // Prevent 10-minute infinite hangs on failed or blocked storage networks
    s.maxUploadRetryTime = 30000
    s.maxOperationRetryTime = 30000
  }
  return s
})()
const functionsRegion = getEnvVal('VITE_FIREBASE_FUNCTIONS_REGION') || 'us-central1'
export const functions = firebaseApp
  ? getFunctions(firebaseApp, functionsRegion)
  : null

if (useEmulators) {
  if (auth) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  }
  if (functions) {
    connectFunctionsEmulator(functions, '127.0.0.1', 5001)
  }
  if (database) {
    connectDatabaseEmulator(database, '127.0.0.1', 9000)
  }
  if (storage) {
    connectStorageEmulator(storage, '127.0.0.1', 9199)
  }
}

export async function callBackend(name, data) {
  if (!functions) {
    throw new Error('Firebase is not configured. Add the Firebase web settings to .env.local.')
  }

  const callable = httpsCallable(functions, name)
  const result = await callable(data)
  return result.data
}
