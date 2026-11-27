import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/useAuth.js'

function ProtectedRoute({ allowedRoles, allowPending = false }) {
  const { user, claims, isLoading } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return <main className="route-loading" role="status">Loading your secure session…</main>
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  if (!user.emailVerified) {
    return <Navigate to="/verify-email" replace />
  }

  if (claims.accountStatus === 'pending') {
    return allowPending ? <Outlet /> : <Navigate to="/pending-approval" replace />
  }

  if (claims.accountStatus !== 'active') {
    return <Navigate to="/access-denied" replace />
  }

  if (allowedRoles && !allowedRoles.includes(claims.role)) {
    return <Navigate to="/access-denied" replace />
  }

  return <Outlet />
}

export default ProtectedRoute
