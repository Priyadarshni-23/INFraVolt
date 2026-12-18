import { lazy, Suspense } from 'react'
import { Link, Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom'
import AuthShell from '../components/common/AuthShell.jsx'
import { useAuth } from '../contexts/useAuth.js'
import PublicOnlyRoute from './PublicOnlyRoute.jsx'
import RoleBasedRoute from './RoleBasedRoute.jsx'
import { ROLE_WORKSPACE_PATHS, ROLES } from '../utils/constants.js'

const AuthProvider = lazy(() =>
  import('../contexts/AuthContext.jsx').then((module) => ({ default: module.AuthProvider })),
)
const LandingPage = lazy(() => import('../pages/Landing/LandingPage.jsx'))
const ForgotPassword = lazy(() => import('../pages/Auth/ForgotPassword.jsx'))
const CreateAccount = lazy(() => import('../pages/Auth/CreateAccount.jsx'))
const Login = lazy(() => import('../pages/Auth/Login.jsx'))
const Register = lazy(() => import('../pages/Auth/Register.jsx'))
const VerifyEmail = lazy(() => import('../pages/Auth/VerifyEmail.jsx'))
const PortalWorkspace = lazy(() => import('../portals/PortalWorkspace.jsx'))
const PendingVerification = lazy(() => import('../pages/Auth/PendingVerification.jsx'))
const CitizenLandingPage = lazy(() => import('../pages/CitizenPortal/CitizenLandingPage.jsx'))
const CitizenAboutPage = lazy(() => import('../pages/CitizenPortal/CitizenAboutPage.jsx'))
const CitizenHelpPage = lazy(() => import('../pages/CitizenPortal/CitizenHelpPage.jsx'))
const CitizenReportPage = lazy(() => import('../pages/CitizenPortal/CitizenReportPage.jsx'))
const CitizenTrackPage = lazy(() => import('../pages/CitizenPortal/CitizenTrackPage.jsx'))

function AuthBoundary() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  )
}

function RoleRedirect() {
  const { claims } = useAuth()
  const destination = ROLE_WORKSPACE_PATHS[claims.role]
  return destination ? <Navigate to={destination} replace /> : <Navigate to="/access-denied" replace />
}

function AccessDenied() {
  const { logout, profileError } = useAuth()
  const navigate = useNavigate()

  return (
    <AuthShell
      eyebrow="Access denied"
      title="You don't have permission to access this area."
      description={profileError || "Your account status or role does not allow access to the requested workspace."}
    >
      <div className="auth-links">
        <Link to="/login">Return to login</Link>
        <button className="auth-inline-link" type="button" onClick={() => logout().then(() => navigate('/login'))}>
          Logout
        </button>
      </div>
    </AuthShell>
  )
}

function AppRoutes() {
  return (
    <Suspense fallback={<main className="route-loading" role="status">Loading INFraVolt…</main>}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/citizen" element={<CitizenLandingPage />} />
        <Route path="/citizen/about" element={<CitizenAboutPage />} />
        <Route path="/citizen/help" element={<CitizenHelpPage />} />
        <Route path="/citizen/report" element={<CitizenReportPage />} />
        <Route path="/citizen/track" element={<CitizenTrackPage />} />
        <Route element={<AuthBoundary />}>
          <Route path="/login" element={<Login />} />
          <Route element={<PublicOnlyRoute />}>
            <Route path="/register" element={<Navigate to="/register/account" replace />} />
            <Route path="/create-account" element={<CreateAccount />} />
            <Route path="/register/account" element={<CreateAccount />} />
            <Route path="/register/organisation" element={<Navigate to="/register/account" replace />} />
            <Route path="/register/invitation" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
          </Route>
          <Route path="/verify-email" element={<VerifyEmail />} />

          <Route element={<RoleBasedRoute allowPending />}>
            <Route path="/pending-approval" element={<PendingVerification />} />
          </Route>

          <Route path="/access-denied" element={<AccessDenied />} />

          <Route element={<RoleBasedRoute />}>
            <Route path="/app" element={<RoleRedirect />} />
          </Route>

          <Route element={<RoleBasedRoute allowedRoles={[ROLES.SUPER_ADMIN]} />}>
            <Route path="/super-admin/*" element={<PortalWorkspace role="super-admin" />} />
          </Route>
          <Route element={<RoleBasedRoute allowedRoles={[ROLES.DEPARTMENT]} />}>
            <Route path="/department/*" element={<PortalWorkspace role="department" />} />
          </Route>
          <Route element={<RoleBasedRoute allowedRoles={[ROLES.ENGINEER]} />}>
            <Route path="/engineer/*" element={<PortalWorkspace role="engineer" />} />
          </Route>
          <Route element={<RoleBasedRoute allowedRoles={[ROLES.FIELD_SURVEYOR]} />}>
            <Route path="/surveyor/*" element={<PortalWorkspace role="surveyor" />} />
          </Route>

          <Route element={<RoleBasedRoute allowedRoles={[ROLES.DEPARTMENT]} />}>
            <Route path="/workspace/electricity-department" element={<Navigate to="/department" replace />} />
          </Route>
          <Route element={<RoleBasedRoute allowedRoles={[ROLES.SUPER_ADMIN]} />}>
            <Route path="/workspace/super-admin" element={<Navigate to="/super-admin" replace />} />
          </Route>
          <Route element={<RoleBasedRoute allowedRoles={[ROLES.ENGINEER]} />}>
            <Route path="/workspace/engineer" element={<Navigate to="/engineer" replace />} />
          </Route>
          <Route element={<RoleBasedRoute allowedRoles={[ROLES.FIELD_SURVEYOR]} />}>
            <Route path="/workspace/field-surveyor" element={<Navigate to="/surveyor" replace />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

export default AppRoutes
