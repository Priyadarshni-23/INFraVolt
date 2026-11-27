import ProtectedRoute from './ProtectedRoute.jsx'

function RoleBasedRoute({ allowedRoles, allowPending = false }) {
  return <ProtectedRoute allowedRoles={allowedRoles} allowPending={allowPending} />
}

export default RoleBasedRoute
