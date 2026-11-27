const authErrorMessages = {
  'auth/email-already-in-use': 'An account already exists for this email address.',
  'auth/invalid-credential': 'The email or password is incorrect.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/network-request-failed': 'Unable to reach Firebase. Check your internet connection and try again.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled for this Firebase project. Enable it in Firebase Authentication settings.',
  'auth/unauthorized-domain': 'This website domain is not authorized for Firebase sign-in. Add it under Firebase Authentication → Settings → Authorized domains.',
  'auth/user-disabled': 'This Firebase account has been disabled.',
  'auth/weak-password': 'Choose a password with at least 8 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a little and try again.',
  'auth/user-not-found': 'No account was found for this email address.',
  'auth/wrong-password': 'The password is incorrect.',
  'auth/popup-closed-by-user': 'The Google sign-in window was closed before sign-in completed.',
  'auth/popup-blocked': 'Your browser blocked the Google sign-in window. Allow popups and try again.',
  'auth/cancelled-popup-request': 'Google sign-in was cancelled. Try again.',
  'auth/account-exists-with-different-credential': 'An account already exists with this email using a different sign-in method.',
}

export function getAuthErrorMessage(error) {
  if (error?.code && authErrorMessages[error.code]) {
    return authErrorMessages[error.code]
  }
  const code = String(error?.code || '')

  if (
    code.includes('PERMISSION_DENIED')
    || code === 'permission-denied'
    || code === 'database/permission-denied'
    || code === 'firestore/permission-denied'
  ) {
    return 'Database denied access to the user profile. Check Realtime Database security rules and your account permissions.'
  }
  if (
    code.includes('DISCONNECTED')
    || code.includes('NETWORK_ERROR')
    || code.includes('CLIENT_OFFLINE')
    || code === 'database/network-failed'
    || code === 'firestore/network-failed'
    || code === 'firestore/unavailable'
    || code === 'unavailable'
  ) {
    return 'Unable to reach the database. Check your network connection and retry.'
  }
  if (code === 'profile/not-found') {
    return 'This Firebase account exists, but its INFraVolt profile is missing. Restore the profile below; no new login account will be created.'
  }

  if (/^app[\s/-]?check\//i.test(code) || /appCheck/i.test(code)) {
    const status = error?.customData?.httpStatus || error?.cause?.customData?.httpStatus
    if (status === 403 || /403/.test(error?.message || '')) {
      return 'Firebase App Check rejected the request (403). In local development, enable the debug provider and register its debug token in Firebase Console; in production, verify the App Check provider and allowed domains.'
    }
    if (status === 400 || /400/.test(error?.message || '') || /fetch-status-error/i.test(code)) {
      return 'Firebase App Check attestation failed. Verify that your reCAPTCHA site key is registered for this web app in Firebase Console.'
    }
    return error?.message || 'Firebase App Check could not verify this request. Check its provider configuration and try again.'
  }
  if (code.startsWith('database/') || code.startsWith('firestore/')) {
    return error?.message || 'The Firebase user profile could not be loaded. Check the connection and retry.'
  }
  if (code.startsWith('functions/')) {
    if (code === 'functions/unavailable' || code === 'functions/not-found') {
      return 'The INFraVolt profile service is unavailable. Verify that createApplicantProfile is deployed to the configured Firebase project and us-central1 region, then retry.'
    }
    if (code === 'functions/internal') {
      return 'The INFraVolt profile service failed. Check the Cloud Function logs; if the browser reports CORS or 404, verify the function deployment, project, and region.'
    }
    return error?.message || 'The INFraVolt profile service rejected the request. Retry or contact an administrator.'
  }
  return error?.message || 'Something went wrong. Please try again.'
}
