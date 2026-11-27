import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/useAuth.js'
import { ROLE_WORKSPACE_PATHS } from '../utils/constants.js'

function PublicOnlyRoute() {
  const { user, claims, profileErrorCode, isLoading } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return <main className="route-loading" role="status">Loading your secure session…</main>
  }

  if (user) {
    if (profileErrorCode === 'profile/not-found') {
      if (location.pathname === '/login') {
        return <Outlet />
      }
      return <Navigate to="/login" replace state={{ profileRecoveryRequired: true }} />
    }

    if (!user.emailVerified) {
      return <Navigate to="/verify-email" replace />
    }

    const destination = (claims?.role && ROLE_WORKSPACE_PATHS[claims.role]) || '/app'
    return <Navigate to={destination} replace />
  }

  return <Outlet />
}

export default PublicOnlyRoute
