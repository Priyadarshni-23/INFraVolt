import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Download,
  Filter,
  HardHat,
  Layers3,
  Loader2,
  LogOut,
  MapPin,
  Menu,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/useAuth.js'
import { logDiagnostic } from '../utils/diagnosticLogger.js'
import {
  approveUserProfile,
  fetchPlatformUsers,
  mapRoleToDisplay,
  mapStatusToDisplay,
  reactivateUserProfile,
  rejectUserProfile,
  subscribePlatformUsers,
  subscribeDepartmentUsers,
  suspendUserProfile,
  updateUserRoleInDatabase,
  assignUserToDepartment,
  filterDepartmentFieldSurveyors,
  resolveCallerScope,
} from '../services/firebase/profileService.js'
import {
  createSurveyAssignment,
  reviewSurvey,
  subscribeAssignments,
  subscribeSurveys,
  getSurveyAssignmentAction,
  prepareSurveyAssignment,
} from '../services/firebase/workflowService.js'
import {
  subscribeInfrastructure,
  createInfrastructureAsset,
  updateInfrastructureAsset,
} from '../services/firebase/infrastructureService.js'
import {
  listDepartments,
  subscribeDepartments,
  createDepartment,
  updateDepartment,
  fetchUserApprovedOrganization,
} from '../services/firebase/departmentService.js'
import {
  subscribeProjects,
  createProject,
  toggleProjectMilestone,
  updateProjectStatus,
} from '../services/firebase/projectService.js'
import {
  subscribeNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
  formatNotificationTime,
} from '../services/firebase/notificationService.js'
import {
  hasUserDeclinedPush,
  setUserDeclinedPush,
  requestAndRegisterPush,
  unregisterPush,
  getPushPermissionStatus,
  listenForegroundMessages,
} from '../services/firebase/fcmService.js'
import {
  CUSTOMER_CATEGORIES,
  subscribeOrganizationSubscription,
  subscribeAllSubscriptions,
  validateSubscriptionAccess,
} from '../services/firebase/subscriptionService.js'
import { isOrganizationApproved } from '../services/firebase/verificationService.js'
import NotificationModal from './components/NotificationModal.jsx'
import {
  SubscriptionsSuperAdminView,
  OrganizationSubscriptionView,
} from './components/SubscriptionModules.jsx'
import { calculatePortalDashboardStats } from '../services/firebase/analyticsService.js'
import { downloadCsvFile, generateCsvContent } from '../utils/exportUtils.js'
import { getSidebarBadgeCount } from '../utils/sidebarBadges.js'
import {
  dashboardData,
  getModuleRows,
  portalConfigs,
} from './portalData.js'

import OptionComparatorModule from './components/OptionComparatorModule.jsx'
import CostEstimatorModule from './components/CostEstimatorModule.jsx'
import RateCatalogueModule from './components/RateCatalogueModule.jsx'
import PriorityEngineModule from './components/PriorityEngineModule.jsx'
import ReportGeneratorModule from './components/ReportGeneratorModule.jsx'
import ProjectManagementModule from './components/ProjectManagementModule.jsx'
import DocumentManagerModule from './components/DocumentManagerModule.jsx'
import VerificationDashboard from './components/VerificationDashboard.jsx'
import SuperAdminComplaintsModule from './components/SuperAdminComplaintsModule.jsx'
import DepartmentComplaintsModule from './components/DepartmentComplaintsModule.jsx'
import EngineerComplaintWorkOrdersModule from './components/EngineerComplaintWorkOrdersModule.jsx'
import SurveyorComplaintWorkOrdersModule from './components/SurveyorComplaintWorkOrdersModule.jsx'
import {
  ApprovalHistoryView,
  AssignedSurveyorsView,
  SoilAndFloodAssessmentView,
  UndergroundUtilityAssessmentView,
} from './components/EngineerModules.jsx'
import {
  SurveyorGpsView,
  SurveyorPhotosView,
  SurveyorStreetDetailsView,
  SurveyorSubmissionView,
} from './components/SurveyorModules.jsx'
import { isSafeSurveyPhotoDataUrl } from './components/surveyPhotoStorage.js'
import './portal.css'

const moduleTitles = {
  dashboard: 'Overview',
  departments: 'Departments',
  users: 'User directory',
  approvals: 'Approval queue',
  'citizen-complaints': 'Citizen Complaints',
  'complaint-work-orders': 'Complaint Work Orders',
  subscriptions: 'Organization Subscriptions',
  subscription: 'Subscription & Plan',
  infrastructure: 'Infrastructure Registry',
  comparator: 'Option Comparator',
  'cost-estimator': 'Cost Estimator',
  'rate-catalogue': 'Material & Labour Rate Catalogue',
  'rate-approvals': 'Rate approvals',
  'priority-engine': 'Priority Engine',
  risk: 'Priority & Risk Engine',
  engineers: 'Engineer directory',
  surveys: 'Field surveys',
  planning: 'Option Comparator',
  solutions: 'Option Comparator',
  projects: 'Project Management',
  reports: 'Report Generator',
  audit: 'Audit logs',
  settings: 'Platform settings',
  assignments: 'Assignments',
  assessment: 'Infrastructure Inspection',
  inspection: 'Infrastructure Inspection',
  surveyors: 'Assigned Surveyors',
  underground: 'Underground Utilities',
  'soil-flood': 'Soil & Flood Assessment',
  'approval-history': 'Approval History',
  'street-details': 'Street Details',
  'gps-location': 'GPS Location',
  'condition-form': 'Condition Assessment',
  photos: 'Photo Upload',
  'road-condition': 'Road Condition Details',
  'flood-tree': 'Flood & Tree Observations',
  'new-survey': 'New Field Survey',
  submission: 'Survey Submission',
  history: 'Survey History',
}

const ACTIVE_SURVEY_ASSIGNMENT_KEY = 'infravolt-active-survey-assignment-v1'

const iconByStat = {
  building: Layers3,
  users: HardHat,
  engineers: HardHat,
  surveyors: MapPin,
  assessments: ClipboardCheck,
  projects: Activity,
  approvals: ShieldCheck,
  critical: AlertTriangle,
  assets: Layers3,
  poles: MapPin,
  transformers: Activity,
  lines: Activity,
  assessed: ClipboardCheck,
  surveys: ClipboardCheck,
  pending: Clock3,
  completed: CheckCircle2,
  today: Clock3,
  review: ShieldCheck,
}

function PortalWorkspace({ role }) {
  const config = portalConfigs[role]
  const location = useLocation()
  const navigate = useNavigate()
  const { user, claims, logout, isLoading: isAuthLoading, profileError } = useAuth()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('All status')
  const [riskFilter, setRiskFilter] = useState('All risk')
  const [dimensionFilter, setDimensionFilter] = useState('All')
  const [departmentFilter, setDepartmentFilter] = useState('All departments')
  const [dateFilter, setDateFilter] = useState('All dates')
  const [page, setPage] = useState(1)
  const [sortAscending, setSortAscending] = useState(true)
  const [overrides, setOverrides] = useState({})
  const [selected, setSelected] = useState(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [createInitialValues, setCreateInitialValues] = useState({})
  const [createModalModule, setCreateModalModule] = useState(null)
  const [toast, setToast] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [notificationTab, setNotificationTab] = useState('all')
  const [allNotificationsModalOpen, setAllNotificationsModalOpen] = useState(false)
  const [pushStatus, setPushStatus] = useState(() => getPushPermissionStatus())
  const [pushDeclined, setPushDeclined] = useState(() => hasUserDeclinedPush())
  const [allSubscriptions, setAllSubscriptions] = useState([])
  const [currentOrgSubscription, setCurrentOrgSubscription] = useState(null)
  const [suspensionTarget, setSuspensionTarget] = useState(null)
  const [suspensionReason, setSuspensionReason] = useState('')
  const [suspensionError, setSuspensionError] = useState('')
  const [isSuspending, setIsSuspending] = useState(false)

  const [realtimeDepartments, setRealtimeDepartments] = useState([])
  const [resolvedOrganization, setResolvedOrganization] = useState(null)
  const [orgResolveLoading, setOrgResolveLoading] = useState(true)
  const [orgResolveError, setOrgResolveError] = useState('')

  const authenticatedAdmin = useMemo(() => {
    if (!user) return null
    return {
      ...user,
      uid: user.uid,
      email: user.email,
      displayName: user.displayName || claims?.name || 'Super Admin',
      role: claims?.role || user.role || (role === 'super-admin' ? 'super_admin' : ''),
      rawRole: claims?.role || user.rawRole || (role === 'super-admin' ? 'super_admin' : ''),
      accountStatus: claims?.accountStatus || user.accountStatus || 'active',
      status: claims?.accountStatus || user.status || 'active',
      claims: claims || {},
    }
  }, [user, claims, role])

  const [currentTime] = useState(() => Date.now())
  const [activeSearch, setActiveSearch] = useState('')
  const [realtimeUsers, setRealtimeUsers] = useState([])
  const [usersQueryResult, setUsersQueryResult] = useState({ key: '', error: null })
  const [realtimeAssignments, setRealtimeAssignments] = useState([])
  const [realtimeSurveys, setRealtimeSurveys] = useState([])
  const [surveysLoading, setSurveysLoading] = useState(true)
  const [surveysError, setSurveysError] = useState(null)
  const [activeSurveySelection, setActiveSurveySelection] = useState(null)
  const [realtimeInfrastructure, setRealtimeInfrastructure] = useState([])
  const [realtimeProjects, setRealtimeProjects] = useState([])
  const [infrastructureLoading, setInfrastructureLoading] = useState(true)
  const [infrastructureError, setInfrastructureError] = useState(null)
  const [projectsLoading, setProjectsLoading] = useState(true)
  const [projectsError, setProjectsError] = useState(null)
  const [assignmentsLoading, setAssignmentsLoading] = useState(true)
  const [assignmentsError, setAssignmentsError] = useState(null)
  const [notifications, setNotifications] = useState([])
  const [notificationsLoading, setNotificationsLoading] = useState(false)

  const activeSurveyAssignmentId = (() => {
    if (role !== 'surveyor' || !user?.uid) return ''
    if (activeSurveySelection?.uid === user.uid) return activeSurveySelection.assignmentId
    try {
      return localStorage.getItem(`${ACTIVE_SURVEY_ASSIGNMENT_KEY}:${user.uid}`) || ''
    } catch (error) {
      console.warn('[PortalWorkspace] Unable to restore the active survey assignment:', error)
      return ''
    }
  })()

  const handleRefreshVerification = useCallback(async () => {
    try {
      const [depts, users] = await Promise.all([
        listDepartments().catch((e) => {
          console.warn('[PortalWorkspace] listDepartments refresh error:', e)
          return null
        }),
        fetchPlatformUsers().catch((e) => {
          console.warn('[PortalWorkspace] fetchPlatformUsers refresh error:', e)
          return null
        }),
      ])
      if (Array.isArray(depts)) setRealtimeDepartments(depts)
      if (Array.isArray(users)) setRealtimeUsers(users)
    } catch (e) {
      console.warn('[PortalWorkspace] Refresh verification error:', e)
    }
  }, [])

  useEffect(() => {
    if (!user?.uid) return
    const unsubscribe = subscribeNotifications(
      user.uid,
      (data) => {
        setNotifications(data || [])
        setNotificationsLoading(false)
      },
      (err) => {
        console.warn('[PortalWorkspace] Notifications sync error:', err)
        setNotificationsLoading(false)
      },
      user,
    )
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [user])

  const unreadCount = useMemo(() => {
    return notifications.filter((n) => !n.read && !n.isRead).length
  }, [notifications])

  // Foreground push notification listener
  useEffect(() => {
    let cleanup = null
    listenForegroundMessages((payload) => {
      const notifTitle = payload?.notification?.title || payload?.data?.title || 'Operational Alert'
      const notifBody = payload?.notification?.body || payload?.data?.message || ''
      setToast(`${notifTitle}${notifBody ? ': ' + notifBody : ''}`)
    }).then((unsub) => {
      cleanup = unsub
    })
    return () => {
      if (typeof cleanup === 'function') cleanup()
    }
  }, [])

  const isSuperAdmin = role === 'super-admin' || user?.role === 'super_admin' || claims?.role === 'super_admin'

  const canonicalDepartments = useMemo(() => {
    // 1. Self-deduplicate incoming RTDB departments preserving verification and metadata
    const realtimeMap = new Map()
    for (const dept of realtimeDepartments) {
      const canonicalId = (dept.departmentId || dept.id || '').trim()
      if (!canonicalId) continue
      if (!realtimeMap.has(canonicalId)) {
        realtimeMap.set(canonicalId, {
          ...dept,
          id: canonicalId,
          departmentId: canonicalId,
          name: dept.name,
          region: dept.region || '',
          users: dept.users || 0,
          assets: dept.assets || '0',
          admin: dept.admin || dept.adminName || 'Unassigned',
          status: dept.status || 'Active',
          verificationStatus: dept.verificationStatus || (dept.status === 'Active' ? 'APPROVED' : (dept.status === 'Suspended' ? 'SUSPENDED' : 'PENDING_VERIFICATION')),
          contactEmail: dept.contactEmail || dept.email || '',
          contactPhone: dept.contactPhone || dept.phone || '',
          officeAddress: dept.officeAddress || '',
          isRealtimeRecord: true,
        })
      }
    }
    return Array.from(realtimeMap.values())
  }, [realtimeDepartments])

  // Keep caller organization ID and department ID in separate, authoritative variables
  const { callerOrgId, callerDeptId } = useMemo(() => {
    return resolveCallerScope({
      user,
      claims,
      resolvedOrganization,
      canonicalDepartments,
      isSuperAdmin,
    })
  }, [user, claims, resolvedOrganization, canonicalDepartments, isSuperAdmin])

  const authenticatedDepartmentId = useMemo(() => {
    if (isSuperAdmin) return null
    return callerDeptId || callerOrgId || ''
  }, [isSuperAdmin, callerDeptId, callerOrgId])

  const usersQueryKey = [
    role,
    user?.uid || '',
    authenticatedDepartmentId || '',
    callerDeptId || '',
    callerOrgId || '',
  ].join(':')
  const usersQueryRequired = role === 'super-admin'
    || ((role === 'department' || role === 'engineer') && Boolean(authenticatedDepartmentId))
  const usersLoading = usersQueryRequired && usersQueryResult.key !== usersQueryKey
  const usersError = usersQueryResult.key === usersQueryKey ? usersQueryResult.error : null

  const effectiveProjectsLoading = useMemo(() => {
    if (isSuperAdmin) return projectsLoading
    if (!authenticatedDepartmentId) return orgResolveLoading
    return projectsLoading
  }, [isSuperAdmin, authenticatedDepartmentId, orgResolveLoading, projectsLoading])

  const effectiveProjectsError = useMemo(() => {
    if (isSuperAdmin) return projectsError
    if (!authenticatedDepartmentId) {
      return !orgResolveLoading ? new Error(orgResolveError || 'Unable to resolve authenticated department identity.') : null
    }
    return projectsError
  }, [isSuperAdmin, authenticatedDepartmentId, orgResolveLoading, orgResolveError, projectsError])

  const effectiveInfrastructureLoading = useMemo(() => {
    if (isSuperAdmin) return infrastructureLoading
    if (!authenticatedDepartmentId) return orgResolveLoading
    return infrastructureLoading
  }, [isSuperAdmin, authenticatedDepartmentId, orgResolveLoading, infrastructureLoading])

  const effectiveInfrastructureError = useMemo(() => {
    if (isSuperAdmin) return infrastructureError
    if (!authenticatedDepartmentId) {
      return !orgResolveLoading ? new Error(orgResolveError || 'Unable to resolve authenticated department identity. Ensure your account is associated with an approved department.') : null
    }
    return infrastructureError
  }, [isSuperAdmin, authenticatedDepartmentId, orgResolveLoading, orgResolveError, infrastructureError])

  useEffect(() => {
    return subscribeDepartments(
      (data) => setRealtimeDepartments(data),
      (err) => console.warn('[PortalWorkspace] Departments sync error:', err),
    )
  }, [])

  useEffect(() => {
    if (role !== 'engineer' && role !== 'department' && role !== 'super-admin') return
    if (isSuperAdmin) {
      return subscribeProjects(
        (data) => {
          setRealtimeProjects(data)
          setProjectsLoading(false)
          setProjectsError(null)
        },
        (err) => {
          console.warn('[PortalWorkspace] Projects sync error:', err)
          setProjectsError(err)
          setProjectsLoading(false)
        },
        { isSuperAdmin: true },
      )
    }

    if (!authenticatedDepartmentId) {
      return
    }

    const options = {
      departmentId: authenticatedDepartmentId,
      ...(role === 'engineer' && user?.uid ? { leadUid: user.uid } : {}),
    }
    return subscribeProjects(
      (data) => {
        setRealtimeProjects(data)
        setProjectsLoading(false)
        setProjectsError(null)
      },
      (err) => {
        console.warn('[PortalWorkspace] Projects sync error:', err)
        setProjectsError(err)
        setProjectsLoading(false)
      },
      options,
    )
  }, [role, user?.uid, isSuperAdmin, authenticatedDepartmentId])

  useEffect(() => {
    if (role !== 'department' && role !== 'engineer' && role !== 'super-admin') return
    if (isSuperAdmin) {
      return subscribeInfrastructure(
        (data) => {
          setRealtimeInfrastructure(data)
          setInfrastructureLoading(false)
          setInfrastructureError(null)
        },
        (err) => {
          console.warn('[PortalWorkspace] Infrastructure sync error:', err)
          setInfrastructureError(err)
          setInfrastructureLoading(false)
        },
        { isSuperAdmin: true },
      )
    }

    if (!authenticatedDepartmentId) {
      return
    }

    return subscribeInfrastructure(
      (data) => {
        setRealtimeInfrastructure(data)
        setInfrastructureLoading(false)
        setInfrastructureError(null)
      },
      (err) => {
        console.warn('[PortalWorkspace] Infrastructure sync error:', err)
        setInfrastructureError(err)
        setInfrastructureLoading(false)
      },
      { departmentId: authenticatedDepartmentId },
    )
  }, [role, isSuperAdmin, authenticatedDepartmentId])

  useEffect(() => {
    if (role === 'super-admin') {
      return subscribePlatformUsers(
        (users) => {
          setRealtimeUsers(users)
          setUsersQueryResult({ key: usersQueryKey, error: null })
        },
        (error) => {
          console.error('Unable to load live users for Super Admin:', error)
          setUsersQueryResult({ key: usersQueryKey, error })
          setToast(error.message || 'Unable to load platform users.')
        },
      )
    }
    if ((role === 'department' || role === 'engineer') && authenticatedDepartmentId) {
      const targetParam = {}
      if (callerDeptId) {
        targetParam.departmentId = callerDeptId
      }
      // Execute organization-level query only when the authenticated caller is authorized by existing security rules
      const callerHasProfileOrgId = Boolean(user?.organizationId || claims?.organizationId)
      if (callerHasProfileOrgId && callerOrgId) {
        targetParam.organizationId = callerOrgId
      }

      logDiagnostic('SUBSCRIBE_USERS_EFFECT_DISPATCH', {
        role,
        authenticatedDepartmentId,
        callerDeptId,
        callerOrgId,
        callerHasProfileOrgId,
        targetParam,
      })

      return subscribeDepartmentUsers(
        targetParam,
        (users, meta = {}) => {
          logDiagnostic('PORTAL_ON_USERS_CALLBACK', {
            usersCount: users.length,
            hasSurveyor: users.some((u) => (u.rawRole || u.role || '').toLowerCase().includes('surveyor')),
            isPartial: meta.isPartial,
            hasError: meta.hasError,
          })
          setRealtimeUsers(users)
          // Independent query error handling:
          // A successful query must not erase another query's permission error.
          setUsersQueryResult({ key: usersQueryKey, error: meta.orgError || meta.deptError || null })
        },
        (error) => {
          logDiagnostic('PORTAL_ON_USERS_ERROR', {
            errorCode: error?.code,
            errorMessage: error?.message,
          })
          console.warn('[PortalWorkspace] Unable to load department users:', error?.message)
          setUsersQueryResult({ key: usersQueryKey, error })
        },
        { user, claims, isSuperAdmin, callerDeptId, callerOrgId },
      )
    }
  }, [role, authenticatedDepartmentId, callerDeptId, callerOrgId, user, claims, isSuperAdmin, usersQueryKey])

  useEffect(() => {
    if (role !== 'engineer' && role !== 'department' && role !== 'surveyor' && role !== 'super-admin') return

    let filter
    if (role === 'surveyor') {
      filter = { surveyorUid: user?.uid }
    } else if (isSuperAdmin) {
      filter = { isSuperAdmin: true }
    } else {
      if (!authenticatedDepartmentId && orgResolveLoading) {
        return
      }
      filter = { departmentId: authenticatedDepartmentId }
    }

    return subscribeAssignments(
      filter,
      (data) => {
        setRealtimeAssignments(data)
        setAssignmentsLoading(false)
        setAssignmentsError(null)
      },
      (err) => {
        console.warn('[PortalWorkspace] Assignments sync error:', err)
        setAssignmentsError(err)
        setAssignmentsLoading(false)
      },
    )
  }, [role, user?.uid, isSuperAdmin, authenticatedDepartmentId, orgResolveLoading])

  useEffect(() => {
    if (role !== 'engineer' && role !== 'department' && role !== 'surveyor') return
    if (role === 'surveyor' && !user?.uid) return
    if ((role === 'engineer' || role === 'department') && !authenticatedDepartmentId && orgResolveLoading) return
    const filter = role === 'surveyor'
      ? { surveyorUid: user.uid }
      : isSuperAdmin
        ? { isSuperAdmin: true }
        : { departmentId: authenticatedDepartmentId }
    return subscribeSurveys(
      (data) => {
        setRealtimeSurveys(data)
        setSurveysLoading(false)
        setSurveysError(null)
      },
      (err) => {
        console.warn('[PortalWorkspace] Surveys sync error:', err)
        setSurveysLoading(false)
        setSurveysError(err)
      },
      filter,
    )
  }, [role, user?.uid, isSuperAdmin, authenticatedDepartmentId, orgResolveLoading])

  const routeModule = location.pathname.split('/').filter(Boolean)[1] || 'dashboard'
  const currentModule = config.navigation.some(([slug]) => slug === routeModule) ? routeModule : 'dashboard'
  const title = moduleTitles[currentModule] || 'Overview'

  // Helper to apply localized updates/overrides to canonical records without table duplication
  const applyOverrides = (baseRows = [], moduleOverrides = []) => {
    if (!moduleOverrides || moduleOverrides.length === 0) return baseRows
    const overrideMap = new Map()
    for (const item of moduleOverrides) {
      const key = (item.id || item.assetId || item.uid || item.projectId || item.assignmentId || item.surveyId || '').trim()
      if (key) {
        overrideMap.set(key, item)
      }
    }
    // Replace matching items in-place preserving list order
    const result = baseRows.map((row) => {
      const key = (row.id || row.assetId || row.uid || row.projectId || row.assignmentId || row.surveyId || '').trim()
      if (key && overrideMap.has(key)) {
        const updated = overrideMap.get(key)
        overrideMap.delete(key)
        return updated
      }
      return row
    })
    // Prepend any new records that don't exist in baseRows
    const freshOverrides = Array.from(overrideMap.values())
    return [...freshOverrides, ...result]
  }

  // Canonical Deduplicated Entity Collections
  const canonicalAssets = useMemo(() => {
    // 1. Self-deduplicate incoming RTDB infrastructure records by canonical assetId/id
    const realtimeMap = new Map()
    for (const inf of realtimeInfrastructure) {
      const assetDeptId = (inf.departmentId || inf.organizationId || '').trim()
      if (!isSuperAdmin && (!authenticatedDepartmentId || assetDeptId !== authenticatedDepartmentId)) continue
      const canonicalId = (inf.assetId || inf.id || '').trim()
      if (!canonicalId) continue
      if (!realtimeMap.has(canonicalId)) {
        realtimeMap.set(canonicalId, {
          id: canonicalId,
          assetId: canonicalId,
          name: inf.name,
          area: inf.area,
          type: inf.type,
          condition: inf.condition || 'Fair',
          risk: inf.risk || 'Medium',
          assessed: inf.assessed || 'Recent',
          status: inf.status || 'Active',
          age: inf.age || '',
          capacity: inf.capacity || '',
          coordinates: inf.coordinates || '',
          maintenance: inf.maintenance || '',
          detail: inf.detail || '',
          feeder: inf.feeder || (inf.area ? `${inf.area} Feeder 1` : ''),
          priorityScore: Number(inf.priorityScore) || 50,
          departmentId: assetDeptId,
          organizationId: assetDeptId,
          isRealtimeRecord: true,
        })
      }
    }
    return Array.from(realtimeMap.values())
  }, [realtimeInfrastructure, isSuperAdmin, authenticatedDepartmentId])

  const canonicalProjects = useMemo(() => {
    // 1. Self-deduplicate incoming RTDB project records
    const realtimeMap = new Map()
    for (const p of realtimeProjects) {
      if (!isSuperAdmin && (!authenticatedDepartmentId || p.departmentId !== authenticatedDepartmentId)) continue
      const canonicalId = (p.projectId || p.id || '').trim()
      if (!canonicalId) continue
      if (!realtimeMap.has(canonicalId)) {
        realtimeMap.set(canonicalId, {
          id: canonicalId,
          projectId: canonicalId,
          name: p.name,
          department: p.department || p.departmentName || '',
          departmentId: p.departmentId || '',
          assetId: p.assetId || '',
          area: p.area || '',
          lead: p.lead || p.leadName || '',
          leadUid: p.leadUid || '',
          budget: p.budget || '',
          spent: p.spent || '₹0.0 L',
          deadline: p.deadline || '',
          status: p.status || 'Planned',
          progress: p.progress ?? 0,
          milestones: p.milestones || [],
          assignedEngineerUids: p.assignedEngineerUids || [],
          isRealtimeRecord: true,
        })
      }
    }
    return Array.from(realtimeMap.values())
  }, [realtimeProjects, isSuperAdmin, authenticatedDepartmentId])

  const engineerProjects = useMemo(() => {
    if (role !== 'engineer') return canonicalProjects
    const engUid = user?.uid
    const engName = user?.displayName
    return canonicalProjects.filter((p) =>
      (engUid && p.leadUid === engUid) ||
      (engUid && Array.isArray(p.assignedEngineerUids) && p.assignedEngineerUids.includes(engUid)) ||
      (engName && p.lead === engName)
    )
  }, [canonicalProjects, role, user])

  // Resolve approved organization
  useEffect(() => {
    let cancelled = false
    async function resolveUserOrg() {
      if (!user) {
        if (!cancelled) {
          setResolvedOrganization(null)
          setOrgResolveLoading(false)
          setOrgResolveError('No authenticated user session.')
        }
        return
      }

      setOrgResolveLoading(true)
      try {
        const result = await fetchUserApprovedOrganization(user, claims, canonicalDepartments)
        if (cancelled) return
        if (result.organization) {
          setResolvedOrganization(result.organization)
          setOrgResolveError('')
        } else {
          setResolvedOrganization(null)
          setOrgResolveError(result.error || 'Unable to resolve approved organization record.')
        }
      } catch (err) {
        if (cancelled) return
        setResolvedOrganization(null)
        setOrgResolveError(err.message || 'Failed to resolve organization record.')
      } finally {
        if (!cancelled) {
          setOrgResolveLoading(false)
        }
      }
    }

    resolveUserOrg()
    return () => {
      cancelled = true
    }
  }, [user, claims, canonicalDepartments])

  // Subscriptions sync
  useEffect(() => {
    if (role === 'super-admin') {
      return subscribeAllSubscriptions(
        (data) => setAllSubscriptions(data || []),
        (err) => console.warn('[PortalWorkspace] All subscriptions sync error:', err),
      )
    }

    const resolvedDept = canonicalDepartments.find(
      (d) => (user?.uid && d.adminUid === user.uid) ||
             (user?.organizationId && d.id === user.organizationId) ||
             (user?.departmentId && d.id === user.departmentId) ||
             (user?.department && (
               (d.name && d.name.trim().toLowerCase() === user.department.trim().toLowerCase()) ||
               (d.departmentName && d.departmentName.trim().toLowerCase() === user.department.trim().toLowerCase())
             ))
    )
    const orgId = (
      user?.organizationId ||
      claims?.organizationId ||
      user?.departmentId ||
      claims?.departmentId ||
      resolvedOrganization?.id ||
      resolvedDept?.id ||
      user?.verification?.organizationId ||
      user?.verification?.departmentId ||
      ''
    ).trim()
    if (!orgId) return

    return subscribeOrganizationSubscription(
      orgId,
      (data) => setCurrentOrgSubscription(data),
      (err) => console.warn('[PortalWorkspace] Org subscription sync error:', err),
      user,
    )
  }, [role, user, claims, canonicalDepartments, resolvedOrganization])

  const subscriptionAccess = useMemo(() => {
    return validateSubscriptionAccess(currentOrgSubscription, role)
  }, [currentOrgSubscription, role])

  const canonicalAssignments = useMemo(() => {
    // 1. Self-deduplicate incoming RTDB assignments
    const realtimeMap = new Map()
    for (const asg of realtimeAssignments) {
      if (!isSuperAdmin && role !== 'surveyor' && authenticatedDepartmentId && asg.departmentId && asg.departmentId !== authenticatedDepartmentId) {
        continue
      }
      const canonicalId = (asg.assignmentId || asg.id || '').trim()
      if (!canonicalId) continue
      if (!realtimeMap.has(canonicalId)) {
        realtimeMap.set(canonicalId, {
          id: canonicalId,
          assignmentId: canonicalId,
          name: asg.name || (asg.assetId ? `Inspection ${asg.assetId}` : 'Inspection'),
          area: asg.area || '',
          type: asg.type || 'Risk assessment',
          priority: asg.priority || 'Medium',
          deadline: asg.deadline || '',
          status: asg.status || 'Assigned',
          assetId: asg.assetId || '',
          departmentId: asg.departmentId || asg.organizationId || '',
          organizationId: asg.organizationId || asg.departmentId || '',
          surveyorUid: asg.surveyorUid || '',
          surveyorName: asg.surveyorName || '',
          assignee: asg.surveyorName || asg.assignee || 'Unassigned',
          instructions: asg.instructions || '',
          isRealtimeRecord: true,
        })
      }
    }
    return Array.from(realtimeMap.values())
  }, [realtimeAssignments, isSuperAdmin, role, authenticatedDepartmentId])

  const canonicalSurveys = useMemo(() => {
    // 1. Self-deduplicate incoming RTDB surveys
    const realtimeMap = new Map()
    for (const s of realtimeSurveys) {
      const canonicalId = (s.surveyId || s.id || '').trim()
      if (!canonicalId) continue
      if (!realtimeMap.has(canonicalId)) {
        const photos = Array.isArray(s.photos) ? s.photos : []
        const utilities = Array.isArray(s.undergroundUtilities?.utilitiesIdentified)
          ? s.undergroundUtilities.utilitiesIdentified
          : []
        const street = s.streetDetails || {}
        const utilityAssessment = s.undergroundUtilities || {}
        const floodTree = s.soilFloodAssessment || {}
        const roadConditionSummary = [
          (street.roadCondition || s.roadCondition) && `Surface: ${street.roadCondition || s.roadCondition}`,
          street.roadType && `Road type: ${street.roadType}`,
          street.width && `Width: ${street.width}`,
          street.overheadCongestion && `Overhead congestion: ${street.overheadCongestion}`,
        ].filter(Boolean).join('; ') || 'Not recorded'
        const undergroundUtilitySummary = [
          ...utilities.map((utility) => [
            utility.type || 'Utility',
            utility.location && `Location: ${utility.location}`,
            utility.depth && `Depth: ${utility.depth}`,
            utility.condition && `Condition: ${utility.condition}`,
            utility.potentialConflict && `Potential conflict: ${utility.potentialConflict}`,
            utility.observations && `Observations: ${utility.observations}`,
            utility.additionalInspectionRequired && `Additional inspection: ${utility.additionalInspectionRequired}`,
          ].filter(Boolean).join(' · ')),
          utilityAssessment.overallConflictRisk && `Overall conflict risk: ${utilityAssessment.overallConflictRisk}`,
          typeof utilityAssessment.trialPitSurveyDone === 'boolean' && `Trial pit survey: ${utilityAssessment.trialPitSurveyDone ? 'Yes' : 'No'}`,
          typeof utilityAssessment.gprRadarCompleted === 'boolean' && `GPR radar: ${utilityAssessment.gprRadarCompleted ? 'Yes' : 'No'}`,
          utilityAssessment.recommendation && `Recommendation: ${utilityAssessment.recommendation}`,
        ].filter(Boolean).join('; ') || 'Not recorded'
        const floodTreeSummary = [
          s.treeClearance && `Tree clearance: ${s.treeClearance}`,
          s.waterlogging && `Waterlogging: ${s.waterlogging}`,
          floodTree.soilType && `Soil type: ${floodTree.soilType}`,
          floodTree.bearingCapacity && `Bearing capacity: ${floodTree.bearingCapacity}`,
          floodTree.soilResistivity && `Soil resistivity: ${floodTree.soilResistivity}`,
          floodTree.floodRiskLevel && `Flood risk: ${floodTree.floodRiskLevel}`,
          floodTree.drainageAdequacy && `Drainage: ${floodTree.drainageAdequacy}`,
          floodTree.highFloodLevel && `High flood level: ${floodTree.highFloodLevel}`,
          floodTree.transformerPlinthReq && `Transformer plinth: ${floodTree.transformerPlinthReq}`,
          floodTree.poleFoundationAdvice && `Foundation advice: ${floodTree.poleFoundationAdvice}`,
        ].filter(Boolean).join('; ') || 'Not recorded'
        realtimeMap.set(canonicalId, {
          ...s,
          id: canonicalId,
          surveyId: canonicalId,
          name: s.name || `${s.area || 'Site'} · ${s.type || 'Infrastructure'} ${s.assetId || ''}`,
          area: s.area || '',
          type: s.type || 'Pole',
          priority: s.priority || s.risk || 'Medium',
          assignee: s.surveyorName || s.assignee || '',
          status: s.status || 'Submitted',
          assetId: s.assetId || '',
          assignmentId: s.assignmentId || '',
          assignedByUid: s.assignedByUid || '',
          assignedByName: s.assignedByName || '',
          surveyorUid: s.surveyorUid || '',
          detail: s.detail || '',
          coordinates: s.coordinates || '',
          submittedDate: s.submittedDate || 'Recent',
          photoEvidenceSummary: photos.length
            ? `${photos.length} photo(s): ${photos.map((photo) => photo.filename || photo.caption || photo.storagePath || 'Photo').join('; ')}`
            : 'Not recorded',
          roadConditionSummary,
          undergroundUtilitySummary,
          floodTreeSummary,
          isRealtimeRecord: true,
        })
      }
    }
    return Array.from(realtimeMap.values())
  }, [realtimeSurveys])

  const canonicalUsers = useMemo(() => {
    // 1. Self-deduplicate incoming RTDB users
    const realtimeMap = new Map()
    for (const u of realtimeUsers) {
      const canonicalId = (u.uid || u.id || '').trim()
      const email = (u.email || '').trim().toLowerCase()
      if (canonicalId && !realtimeMap.has(canonicalId)) {
        const item = {
          ...u,
          id: canonicalId,
          uid: canonicalId,
          name: u.name || '',
          email: u.email || '',
          role: u.role || 'Applicant',
          rawRole: u.rawRole || 'applicant',
          department: u.department || '',
          status: u.status || 'Pending',
          rawStatus: u.rawStatus || (u.status ? u.status.toLowerCase() : 'pending'),
          lastActive: u.lastActive || '',
          submitted: u.submitted || '',
          isRealtimeDatabaseUser: true,
          suspensionReason: u.suspensionReason || u.decisionNotes || '',
          decisionNotes: u.decisionNotes || '',
        }
        realtimeMap.set(canonicalId, item)
        if (email) realtimeMap.set(email, item)
      }
    }
    const result = Array.from(new Set(realtimeMap.values()))
    logDiagnostic('CANONICAL_USERS_COMPUTED', {
      realtimeUsersCount: realtimeUsers.length,
      canonicalUsersCount: result.length,
      hasSurveyor: result.some((u) => (u.rawRole || u.role || '').toLowerCase().includes('surveyor')),
    })
    return result
  }, [realtimeUsers])

  const departmentFieldSurveyors = useMemo(() => {
    logDiagnostic('DEPARTMENT_FIELD_SURVEYORS_START', {
      callerOrgId,
      callerDeptId,
      isSuperAdmin,
      totalCanonicalUsers: canonicalUsers.length,
    })

    const filtered = filterDepartmentFieldSurveyors(canonicalUsers, {
      isSuperAdmin,
      user,
      claims,
      resolvedOrganization,
      canonicalDepartments,
      callerOrgId,
      callerDeptId,
      authenticatedDepartmentId,
    })

    logDiagnostic('DEPARTMENT_FIELD_SURVEYORS_RESULT', {
      eligibleSurveyorsCount: filtered.length,
    })

    return filtered
  }, [canonicalUsers, isSuperAdmin, user, claims, resolvedOrganization, canonicalDepartments, callerOrgId, callerDeptId, authenticatedDepartmentId])

  const sourceRows = useMemo(() => {
    const defaultRows = getModuleRows(role, currentModule)
    const activeOverrides = overrides[currentModule] || []

    if (role === 'super-admin' && currentModule === 'approvals') {
      const pendingUsers = realtimeUsers
        .filter((u) => u.status && u.status.toLowerCase() === 'pending')
        .map((u) => ({
          id: `APR-${(u.id || u.uid || '').slice(-4).toUpperCase()}`,
          name: u.name,
          type: 'User registration',
          submittedBy: u.name,
          submitted: u.submitted || 'Today',
          status: 'Pending',
          detail: `${u.email} · Account review and role assignment`,
          role: u.role,
          rawRole: u.rawRole,
          uid: u.uid || u.id,
          isRealtimeDatabaseUser: true,
        }))
      return applyOverrides(pendingUsers, activeOverrides)
    }

    if (currentModule === 'users') {
      return applyOverrides(canonicalUsers, activeOverrides)
    }

    if (currentModule === 'assignments') {
      return applyOverrides(canonicalAssignments, activeOverrides)
    }

    if (currentModule === 'surveys') {
      return applyOverrides(canonicalSurveys, activeOverrides)
    }

    if (currentModule === 'history') {
      const submittedSurveys = canonicalSurveys.filter((survey) => (
        ['Submitted', 'Approved', 'Revision Requested'].includes(survey.status)
      ))
      return applyOverrides(submittedSurveys, activeOverrides)
    }

    if (['infrastructure', 'inspection', 'risk', 'priority-engine'].includes(currentModule)) {
      return applyOverrides(canonicalAssets, activeOverrides)
    }

    if (currentModule === 'departments') {
      return applyOverrides(canonicalDepartments, activeOverrides)
    }

    if (currentModule === 'projects') {
      const targetProjects = role === 'engineer' ? engineerProjects : canonicalProjects
      return applyOverrides(targetProjects, activeOverrides)
    }

    return applyOverrides(defaultRows, activeOverrides)
  }, [
    currentModule,
    role,
    overrides,
    realtimeUsers,
    canonicalUsers,
    canonicalAssignments,
    canonicalSurveys,
    canonicalAssets,
    canonicalDepartments,
    canonicalProjects,
    engineerProjects,
  ])

  const notify = (message) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 3000)
  }

  const profileRef = useRef(null)

  useEffect(() => {
    if (!profileOpen) return
    const handleOutsideClick = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setProfileOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleOutsideClick)
    return () => document.removeEventListener('pointerdown', handleOutsideClick)
  }, [profileOpen])

  const handleLogout = useCallback(async () => {
    try {
      setProfileOpen(false)
      setMobileNavOpen(false)
      await logout()
      navigate('/login', { replace: true })
    } catch (error) {
      console.error('[PortalWorkspace] Logout error:', error)
      notify(error?.message || 'Unable to sign out.')
    }
  }, [logout, navigate])

  const goTo = (slug) => {
    setSearch('')
    setActiveSearch('')
    setStatusFilter('All status')
    setRiskFilter('All risk')
    setDimensionFilter('All')
    setDepartmentFilter('All departments')
    setDateFilter('All dates')
    setPage(1)
    navigate(`/${role}/${slug === 'dashboard' ? '' : slug}`)
    setMobileNavOpen(false)
  }

  const liveSurveys = useMemo(() => {
    return applyOverrides(canonicalSurveys, overrides['surveys'] || [])
  }, [canonicalSurveys, overrides])

  const getBadge = useCallback((slug) => {
    return getSidebarBadgeCount({
      role,
      slug,
      surveys: liveSurveys,
      user,
      assignments: canonicalAssignments,
      projects: role === 'engineer' ? engineerProjects : canonicalProjects,
      realtimeUsers,
      canonicalAssets,
      overrides,
    })
  }, [
    role,
    liveSurveys,
    user,
    canonicalAssignments,
    engineerProjects,
    canonicalProjects,
    realtimeUsers,
    canonicalAssets,
    overrides,
  ])

  const handleSelectSurveyAssignment = (assignmentId) => {
    const cleanAssignmentId = String(assignmentId || '').trim()
    if (!cleanAssignmentId || !user?.uid) {
      notify('Unable to select survey assignment: a signed-in surveyor and assignment ID are required.')
      return
    }

    if (!canonicalAssignments.some((assignment) => assignment.id === cleanAssignmentId)) {
      notify('Unable to select survey assignment: this work order is not assigned to your account.')
      return
    }

    try {
      localStorage.setItem(`${ACTIVE_SURVEY_ASSIGNMENT_KEY}:${user.uid}`, cleanAssignmentId)
    } catch (error) {
      console.warn('[PortalWorkspace] Unable to store active assignment selection:', error)
      notify('Assignment selected for this session, but this browser could not save the selection for refresh recovery.')
    }
    setActiveSurveySelection({ uid: user.uid, assignmentId: cleanAssignmentId })
  }

  const handleStartSurvey = async (assignmentRow) => {
    const assignmentId = String(assignmentRow?.id || assignmentRow?.assignmentId || '').trim()
    if (!assignmentId || !user?.uid) {
      notify('Unable to open survey: a signed-in surveyor and assignment ID are required.')
      return
    }

    try {
      const assignment = canonicalAssignments.find((item) => item.id === assignmentId)
      if (!assignment) {
        throw new Error('This work order is not assigned to your account.')
      }
      const prepared = await prepareSurveyAssignment(assignment, user)
      handleSelectSurveyAssignment(prepared.assignmentId)
      goTo('new-survey')
    } catch (err) {
      console.error('[handleStartSurvey] Unable to open assignment:', err)
      notify(`Unable to open assignment in Firebase: ${err.message || 'Assignment validation failed.'}`)
    }
  }

  const updateRecord = async (record, status, message, decisionNotes = '', roleChoice = '', deptChoice = '') => {
    const isApproval = String(status).toLowerCase() === 'approved' || String(status).toLowerCase() === 'active'
    const assignedRole = roleChoice || (record.role !== 'Applicant' && record.rawRole !== 'applicant' ? record.role : '')

    if (record.isRealtimeDatabaseUser || record.uid) {
      if (isApproval && (!assignedRole || assignedRole.toLowerCase() === 'applicant')) {
        notify('Select an assignable role (Engineer, Department Admin, or Field Surveyor) before approving.')
        setSelected(record)
        return
      }
      try {
        const uid = record.uid || record.id
        const adminCaller = authenticatedAdmin || user
        let result
        if (String(status).toLowerCase() === 'rejected') {
          result = await rejectUserProfile(uid, { notes: decisionNotes }, adminCaller)
        } else if (String(status).toLowerCase() === 'suspended') {
          result = await suspendUserProfile(uid, { reason: decisionNotes || 'Suspended by Super Admin' }, adminCaller)
        } else if ((record.rawStatus === 'suspended' || record.status === 'Suspended') && (String(status).toLowerCase() === 'active' || String(status).toLowerCase() === 'approved')) {
          result = await reactivateUserProfile(uid, { notes: decisionNotes }, adminCaller)
        } else {
          result = await approveUserProfile(uid, {
            status: status.toLowerCase() === 'approved' ? 'active' : status.toLowerCase(),
            role: assignedRole,
            departmentId: deptChoice || record.departmentId || '',
            notes: decisionNotes,
          }, adminCaller)
        }
        setRealtimeUsers((current) => current.map((userRecord) => (userRecord.uid === uid || userRecord.id === uid)
          ? {
            ...userRecord,
            status: mapStatusToDisplay(result.accountStatus),
            rawStatus: result.accountStatus,
            ...(result.role ? { role: mapRoleToDisplay(result.role), rawRole: result.role } : {}),
            ...(deptChoice ? { departmentId: deptChoice } : {}),
            ...(String(status).toLowerCase() === 'suspended' ? { suspensionReason: decisionNotes } : {}),
            ...(String(status).toLowerCase() === 'active' || String(status).toLowerCase() === 'approved' ? { suspensionReason: null } : {}),
          }
          : userRecord))
        notify(message)
        return result
      } catch (err) {
        console.warn('Unable to persist account decision:', err)
        notify(err.message || 'Unable to persist account decision.')
        throw err
      }
    }

    // Subscription enforcement on operational record modification
    if (role !== 'super-admin') {
      if (!subscriptionAccess?.isAllowed) {
        notify(`Action blocked: Organization subscription is ${subscriptionAccess?.status || 'inactive'}. Operational access is restricted.`)
        return
      }
      if (subscriptionAccess?.isReadOnly) {
        notify('Action unavailable in read-only mode: Organization subscription has expired. Historical records are preserved, but modifications are disabled.')
        return
      }
    }

    const userWithSub = { ...user, subscription: currentOrgSubscription }

    if (currentModule === 'surveys' || (record.id && record.id.startsWith('SVY-')) || record.assignmentId) {
      const reviewStatus = isApproval ? 'Approved' : 'Revision Requested'
      try {
        await reviewSurvey(record.id, {
          status: reviewStatus,
          remarks: decisionNotes,
          assignmentId: record.assignmentId,
          departmentId: record.departmentId,
          organizationId: record.organizationId,
        }, userWithSub)
        notify(message || (isApproval ? 'Survey report officially approved in Firebase.' : 'Revision requested for survey.'))
      } catch (err) {
        console.warn('[updateRecord] Firebase reviewSurvey fallback:', err)
        notify(err.message || 'Unable to persist survey review to Firebase.')
      }
      const updatedItem = { ...record, status: reviewStatus, ...(decisionNotes ? { rejectionReason: decisionNotes } : {}) }
      setOverrides((current) => {
        const curList = current[currentModule] || []
        const filtered = curList.filter((r) => r.id !== record.id)
        return { ...current, [currentModule]: [updatedItem, ...filtered] }
      })
      return
    }

    if (currentModule === 'departments' || (record.id && record.id.startsWith('ED-'))) {
      const deptStatus = isApproval ? 'Active' : 'Inactive'
      try {
        await updateDepartment(record.id, { status: deptStatus }, userWithSub)
        notify(message || `Department ${record.id} status updated to ${deptStatus} in Firebase.`)
      } catch (err) {
        console.warn('[updateRecord] Firebase updateDepartment fallback:', err)
        notify(err.message || 'Unable to persist department update to Firebase.')
      }
      const updatedItem = { ...record, status: deptStatus }
      setOverrides((current) => {
        const curList = current[currentModule] || []
        const filtered = curList.filter((r) => r.id !== record.id)
        return { ...current, [currentModule]: [updatedItem, ...filtered] }
      })
      return
    }

    if (currentModule === 'projects' || (record.id && record.id.startsWith('PRJ-'))) {
      try {
        await updateProjectStatus(record.id, status, userWithSub)
        notify(message || `Project ${record.id} status updated to ${status} in Firebase.`)
      } catch (err) {
        console.warn('[updateRecord] Firebase updateProjectStatus fallback:', err)
        notify(err.message || 'Unable to persist project status to Firebase.')
      }
      const updatedItem = { ...record, status }
      setOverrides((current) => {
        const curList = current[currentModule] || []
        const filtered = curList.filter((r) => r.id !== record.id)
        return { ...current, [currentModule]: [updatedItem, ...filtered] }
      })
      return
    }

    if (currentModule === 'infrastructure' || (record.id && (record.id.startsWith('MH-') || record.assetId))) {
      const assetKey = (record.assetId || record.id || '').trim()
      try {
        await updateInfrastructureAsset(assetKey, { status }, userWithSub)
        notify(message || `Asset ${assetKey} status updated to ${status} in Firebase.`)
      } catch (err) {
        console.warn('[updateRecord] Firebase updateInfrastructureAsset fallback:', err)
      }
      const updatedItem = { ...record, status, ...(decisionNotes ? { rejectionReason: decisionNotes } : {}) }
      setOverrides((current) => {
        const curList = current[currentModule] || []
        const filtered = curList.filter((r) => (r.id || r.assetId) !== assetKey)
        return { ...current, [currentModule]: [updatedItem, ...filtered] }
      })
      return
    }

    const updatedItem = { ...record, status, role: assignedRole, ...(decisionNotes ? { rejectionReason: decisionNotes } : {}) }
    setOverrides((current) => {
      const curList = current[currentModule] || []
      const filtered = curList.filter((r) => r.id !== record.id)
      return { ...current, [currentModule]: [updatedItem, ...filtered] }
    })
    notify(message)
  }

  const updateRole = async (record, nextRole, deptChoice = '') => {
    if (record.isRealtimeDatabaseUser || record.uid) {
      try {
        const uid = record.uid || record.id
        const cleanDeptChoice = (deptChoice || '').trim()
        const isOrgChoice = cleanDeptChoice.startsWith('ORG-')
        const targetOrgId = record.organizationId || (isOrgChoice ? cleanDeptChoice : '')

        let result
        if (cleanDeptChoice && !isOrgChoice) {
          result = await assignUserToDepartment(uid, cleanDeptChoice, {
            role: nextRole,
            organizationId: targetOrgId,
          }, user)
        } else {
          result = await updateUserRoleInDatabase(uid, nextRole, {
            departmentId: !isOrgChoice ? (cleanDeptChoice || record.departmentId || '') : (record.departmentId && !record.departmentId.startsWith('ORG-') ? record.departmentId : ''),
            organizationId: targetOrgId || (record.verification?.organizationId || ''),
          })
        }

        const mappedDisplayRole = mapRoleToDisplay(result.role)
        const updatedFields = {
          role: mappedDisplayRole,
          rawRole: result.role,
          ...(result.departmentId ? { departmentId: result.departmentId } : {}),
          ...(result.organizationId ? { organizationId: result.organizationId } : {}),
          ...(result.department ? { department: result.department } : {}),
        }

        setRealtimeUsers((current) => current.map((userRecord) => (userRecord.uid === uid || userRecord.id === uid)
          ? {
              ...userRecord,
              ...updatedFields,
            }
          : userRecord))

        setSelected((current) => current && (current.uid === uid || current.id === uid)
          ? {
              ...current,
              ...updatedFields,
            }
          : current)

        notify(`Role updated to ${nextRole}${cleanDeptChoice && !isOrgChoice ? ` in department ${cleanDeptChoice}` : ''} through account review workflow.`)
        return result
      } catch (err) {
        console.warn('Unable to persist role change:', err)
        notify(err.message || 'Unable to persist role change.')
        throw err
      }
    }

    const updated = { ...record, role: nextRole, ...(deptChoice ? { departmentId: deptChoice } : {}) }
    setOverrides((current) => {
      const curList = current[currentModule] || []
      const filtered = curList.filter((r) => r.id !== record.id)
      return { ...current, [currentModule]: [updated, ...filtered] }
    })
    setSelected(updated)
    notify(`Role updated to ${nextRole} through account review workflow.`)
  }

  const handleUpdateDepartment = async (record, deptUpdates) => {
    const userWithSub = { ...user, subscription: currentOrgSubscription }
    await updateDepartment(record.id, deptUpdates, userWithSub)
    setOverrides((current) => {
      const curList = current.departments || []
      const filtered = curList.filter((r) => r.id !== record.id)
      return { ...current, departments: [{ ...record, ...deptUpdates }, ...filtered] }
    })
    setSelected((prev) => (prev && prev.id === record.id ? { ...prev, ...deptUpdates } : prev))
  }

  const visibleRows = useMemo(() => {
    const query = (search || activeSearch).trim().toLowerCase()
    return sourceRows.filter((row) => {
      const text = Object.values(row).join(' ').toLowerCase()
      const dimensionValue = currentModule === 'users' || currentModule === 'engineers'
        ? row.role
        : currentModule === 'departments' ? row.region
          : currentModule === 'risk' || currentModule === 'priority-engine' ? row.condition
            : currentModule === 'audit' ? row.type
              : row.type
      return (!query || text.includes(query)) &&
        (statusFilter === 'All status' || String(row.status || '').toLowerCase() === statusFilter.toLowerCase()) &&
        (riskFilter === 'All risk' || String(row.risk || row.priority || '').toLowerCase() === riskFilter.toLowerCase()) &&
        (dimensionFilter === 'All' || String(dimensionValue || '').toLowerCase() === dimensionFilter.toLowerCase()) &&
        (departmentFilter === 'All departments' || String(currentModule === 'audit' ? row.name : row.department || '').toLowerCase() === departmentFilter.toLowerCase()) &&
        (currentModule !== 'audit' || dateFilter === 'All dates' || (dateFilter === 'Today' ? String(row.time || '').includes('Nov') : true))
    }).sort((a, b) => {
      const first = String(a.name || a.id || '')
      const second = String(b.name || b.id || '')
      return sortAscending ? first.localeCompare(second) : second.localeCompare(first)
    })
  }, [activeSearch, currentModule, dateFilter, departmentFilter, dimensionFilter, riskFilter, search, sourceRows, statusFilter, sortAscending])

  if (!config) return <div className="portal-empty">Portal configuration not found.</div>

  return (
    <div className="portal-app">
      {mobileNavOpen && <button className="portal-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

      {/* Modern High-End Sidebar */}
      <aside className={`portal-sidebar ${mobileNavOpen ? 'is-open' : ''}`}>
        <div className="portal-brand">
          <Link to="/" className="portal-brand-link" aria-label="INFraVolt Home">
            <img
              src="/infravolt-logo.png"
              alt="INFraVolt — Intelligent Infrastructure"
              className="portal-brand-logo"
            />
          </Link>
          <button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)}>
            <X size={20} />
          </button>
        </div>

        <div className="portal-workspace-label">PORTAL WORKSPACE</div>
        <div className="portal-role-switch">
          <span className="portal-role-icon"><Layers3 size={18} /></span>
          <span>
            <b>{config.label}</b>
            <small>{config.roleLabel}</small>
          </span>
        </div>

        <nav className="portal-nav" aria-label={`${config.label} navigation`}>
          {config.navigation.map(([slug, label, Icon]) => {
            const count = getBadge(slug)
            return (
              <button
                key={slug}
                type="button"
                className={`portal-nav-item ${currentModule === slug ? 'active' : ''}`}
                onClick={() => goTo(slug)}
                title={label}
                aria-current={currentModule === slug ? 'page' : undefined}
              >
                <Icon size={19} strokeWidth={1.8} />
                <span>{label}</span>
                {count > 0 && (
                  <i
                    className="nav-count"
                    style={slug === 'priority-engine' ? { background: 'rgba(220,38,38,0.15)', color: '#dc2626' } : undefined}
                  >
                    {count}
                  </i>
                )}
              </button>
            )
          })}
        </nav>

        <div className="sidebar-bottom" ref={profileRef}>
          <div className="sidebar-profile">
            <div className="avatar">
              {user?.displayName ? user.displayName.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() : config.roleLabel.slice(0, 2).toUpperCase()}
            </div>
            <div className="sidebar-profile-info">
              <b>{user?.displayName || user?.name || config.roleLabel}</b>
              <small>{user?.email || config.roleLabel}</small>
            </div>
            <div className="sidebar-profile-actions">
              <button
                type="button"
                className="icon-button sidebar-profile-menu-btn"
                aria-label="Profile menu"
                title="Profile menu"
                onClick={() => setProfileOpen(!profileOpen)}
              >
                <MoreHorizontal size={20} />
              </button>
            </div>
          </div>

          {profileOpen && (
            <div className="profile-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setProfileOpen(false); goTo('settings') }}>
                <Settings2 size={16} /> Preferences & Settings
              </button>
              <button type="button" role="menuitem" onClick={handleLogout}>
                <LogOut size={16} /> Logout
              </button>
            </div>
          )}

          <button
            type="button"
            className="portal-sidebar-logout"
            onClick={handleLogout}
            aria-label="Logout"
          >
            <LogOut size={17} strokeWidth={1.8} />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Layout Area */}
      <main className="portal-main">
        {/* Top Header Bar */}
        <header className="portal-topbar">
          <div className="topbar-left">
            <button className="icon-button nav-toggle" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>
              <Menu size={22} />
            </button>
            <div className="mobile-brand-mark">
              <img src="/infravolt-logo.png" alt="INFraVolt" className="portal-mobile-logo" />
            </div>
            <div className="breadcrumb">
              <span>{config.label}</span>
              <ChevronRight size={15} />
              <b>{title}</b>
            </div>
          </div>

          <div className="topbar-actions">
            <label className="top-search">
              <Search size={17} />
              <input
                value={activeSearch}
                onChange={(e) => {
                  setActiveSearch(e.target.value)
                  setSearch(e.target.value)
                }}
                placeholder="Search infrastructure, feeder, records…"
              />
              <kbd>⌘ K</kbd>
            </label>

            <div className="popover-anchor">
              <button
                className={`icon-button notification-button ${notificationOpen ? 'selected' : ''}`}
                aria-label="Notifications"
                onClick={() => setNotificationOpen(!notificationOpen)}
              >
                <Bell size={19} />
                {unreadCount > 0 && (
                  <span className="notification-counter-badge">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
              {notificationOpen && (
                <div className="notification-popover">
                  <div className="notification-popover__header">
                    <h3>
                      Operational Alerts
                      {unreadCount > 0 && (
                        <span className="notification-popover__count-pill">{unreadCount} new</span>
                      )}
                    </h3>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            if (user?.uid) {
                              await markAllNotificationsAsRead(user.uid, user)
                            }
                          } catch (err) {
                            console.warn('[PortalWorkspace] Mark all read error:', err)
                          }
                        }}
                        style={{
                          border: 0,
                          background: 'none',
                          color: 'var(--forest)',
                          fontSize: '11.5px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      >
                        Mark all read
                      </button>
                    )}
                  </div>

                  {/* Push Notification Optional Opt-in Prompt */}
                  {pushStatus === 'default' && !pushDeclined && (
                    <div className="notification-push-prompt">
                      <p>Enable browser notifications to receive real-time operational alerts.</p>
                      <div className="notification-push-prompt__actions">
                        <button
                          type="button"
                          className="notification-push-prompt__btn notification-push-prompt__btn--primary"
                          onClick={async () => {
                            const res = await requestAndRegisterPush(user)
                            setPushStatus(getPushPermissionStatus())
                            if (res.granted) {
                              notify('Browser push notifications enabled!')
                            } else if (res.error) {
                              notify(res.error)
                            }
                          }}
                        >
                          Enable
                        </button>
                        <button
                          type="button"
                          className="notification-push-prompt__btn notification-push-prompt__btn--secondary"
                          onClick={() => {
                            setUserDeclinedPush(true)
                            setPushDeclined(true)
                          }}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Filter Tabs */}
                  <div className="notification-popover__tabs">
                    <button
                      type="button"
                      className={`notification-popover__tab ${notificationTab === 'all' ? 'active' : ''}`}
                      onClick={() => setNotificationTab('all')}
                    >
                      All ({notifications.length})
                    </button>
                    <button
                      type="button"
                      className={`notification-popover__tab ${notificationTab === 'unread' ? 'active' : ''}`}
                      onClick={() => setNotificationTab('unread')}
                    >
                      Unread ({unreadCount})
                    </button>
                  </div>

                  {notificationsLoading ? (
                    <p style={{ color: 'var(--text-muted)', fontSize: '13px', textAlign: 'center', padding: '16px' }}>
                      Loading alerts…
                    </p>
                  ) : (notificationTab === 'unread'
                      ? notifications.filter((n) => !n.read && !n.isRead)
                      : notifications
                    ).length === 0 ? (
                    <div className="notification-popover__empty">
                      <BellOff size={24} />
                      <p>All caught up!</p>
                      <small style={{ color: 'var(--text-muted)' }}>
                        {notificationTab === 'unread' ? 'No unread notifications' : 'No notifications right now'}
                      </small>
                    </div>
                  ) : (
                    <div className="notification-popover__list">
                      {(notificationTab === 'unread'
                        ? notifications.filter((n) => !n.read && !n.isRead)
                        : notifications
                      )
                        .slice(0, 6)
                        .map((item) => {
                          const isUnread = !item.read && !item.isRead
                          const dotColor =
                            item.type === 'asset_alert' || item.type === 'alert'
                              ? 'red'
                              : item.type === 'survey_approved' || item.type === 'project'
                                ? 'green'
                                : 'amber'

                          return (
                            <div
                              key={item.id}
                              className={`notification-popover__item ${isUnread ? 'unread' : ''}`}
                              onClick={async () => {
                                if (isUnread && user?.uid) {
                                  try {
                                    await markNotificationAsRead(user.uid, item.id, user)
                                  } catch (err) {
                                    console.warn('[PortalWorkspace] Mark read error:', err)
                                  }
                                }
                                setNotificationOpen(false)
                                const entity = item.relatedEntityType || item.targetType
                                if (entity === 'assignments') goTo('assignments')
                                else if (entity === 'surveys') goTo('surveys')
                                else if (entity === 'projects') goTo('projects')
                                else if (entity === 'departments') goTo(role === 'department' ? 'priority-engine' : 'dashboard')
                                else if (entity === 'infrastructure') goTo(role === 'department' ? 'gis' : 'dashboard')
                                else if (entity === 'feasibility') goTo(role === 'engineer' ? 'feasibility' : 'surveys')
                                else if (entity === 'technical_remarks') goTo(role === 'engineer' ? 'remarks' : 'surveys')
                                else if (entity === 'subscription') goTo(role === 'super-admin' ? 'subscriptions' : 'subscription')
                                else goTo(role === 'department' ? 'priority-engine' : 'surveys')
                              }}
                            >
                              <span className={`notice-dot ${dotColor} notification-popover__item-icon`} />
                              <div className="notification-popover__item-content">
                                <div className="notification-popover__item-header">
                                  <span className="notification-popover__item-title">{item.title}</span>
                                  <span className="notification-popover__item-time">
                                    {formatNotificationTime(item.createdAt, currentTime)}
                                  </span>
                                </div>
                                <p className="notification-popover__item-message">{item.message || item.text}</p>
                              </div>
                              {isUnread && (
                                <button
                                  type="button"
                                  title="Mark as read"
                                  aria-label="Mark as read"
                                  onClick={async (e) => {
                                    e.stopPropagation()
                                    if (user?.uid) {
                                      await markNotificationAsRead(user.uid, item.id, user)
                                    }
                                  }}
                                  style={{
                                    border: 0,
                                    background: 'none',
                                    color: 'var(--forest)',
                                    cursor: 'pointer',
                                    padding: '2px',
                                  }}
                                >
                                  <Check size={14} />
                                </button>
                              )}
                            </div>
                          )
                        })}
                    </div>
                  )}

                  <div className="notification-popover__footer">
                    <button
                      type="button"
                      onClick={() => {
                        setNotificationOpen(false)
                        setAllNotificationsModalOpen(true)
                      }}
                    >
                      View all notifications ({notifications.length}) <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="topbar-divider" />

            <div className="top-user">
              <div className="avatar">
                {user?.displayName ? user.displayName.slice(0, 2).toUpperCase() : role.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <b>{user?.displayName || (role === 'surveyor' ? 'Field Surveyor' : role === 'engineer' ? 'Engineer' : role === 'department' ? 'Department Admin' : 'Super Admin')}</b>
                <small>{config.roleLabel}</small>
              </div>
              <button
                type="button"
                className="icon-button topbar-logout-btn"
                title="Logout"
                aria-label="Logout"
                onClick={handleLogout}
              >
                <LogOut size={18} strokeWidth={1.8} />
              </button>
            </div>
          </div>
        </header>

        {/* Dynamic Portal Body Content */}
        <div className="portal-content">
          {/* Organization Subscription Status Banner */}
          {subscriptionAccess?.bannerMessage && (
            <div className={`subscription-banner ${subscriptionAccess.status.toLowerCase()}`}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <ShieldAlert size={18} />
                <span>{subscriptionAccess.bannerMessage}</span>
              </div>
              {role === 'department' && (
                <button
                  type="button"
                  className="secondary-button"
                  style={{ padding: '4px 10px', fontSize: '12px' }}
                  onClick={() => goTo('subscription')}
                >
                  View Subscription
                </button>
              )}
            </div>
          )}

          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {role === 'surveyor' ? 'FIELD OPERATIONS' : role === 'engineer' ? 'ENGINEERING WORKSPACE' : role === 'department' ? ((currentOrgSubscription?.category === CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION || user?.organizationType?.toLowerCase()?.includes('private') || user?.organizationCategory === CUSTOMER_CATEGORIES.PRIVATE_ORGANIZATION) ? 'PRIVATE UTILITY WORKSPACE' : 'ELECTRICITY DEPARTMENT') : 'PLATFORM OPERATIONS'}
              </div>
              <h1>{title}</h1>
              <p>{currentModule === 'dashboard' ? dashboardData[role].headline : getDescription(role, currentModule)}</p>
            </div>
            <div className="heading-actions">
              <span className="live-indicator"><i /> Live grid telemetry</span>
              {supportsCreate(currentModule, role) && (
                <button
                  className="primary-button"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus size={16} /> {getCreateLabel(currentModule)}
                </button>
              )}
            </div>
          </div>

          {/* Module Dispatcher */}
          {currentModule === 'dashboard' && (
            <Dashboard
              role={role}
              user={user}
              onNavigate={goTo}
              assets={canonicalAssets}
              projects={canonicalProjects}
              assignments={canonicalAssignments}
              surveys={canonicalSurveys}
              departments={canonicalDepartments}
              platformUsers={canonicalUsers}
              notifications={notifications}
            />
          )}

          {/* Electricity Department Specific Modules */}
          {(currentModule === 'comparator' || currentModule === 'planning' || currentModule === 'solutions') && (
            <OptionComparatorModule
              role={role}
              notify={notify}
              assignments={canonicalAssignments}
              assignmentsLoading={assignmentsLoading}
              assignmentsError={assignmentsError}
              surveys={canonicalSurveys}
              surveysLoading={surveysLoading}
              surveysError={surveysError}
              assets={canonicalAssets}
              projects={canonicalProjects}
              assetsLoading={effectiveInfrastructureLoading}
              assetsError={effectiveInfrastructureError}
              projectsLoading={effectiveProjectsLoading}
              projectsError={effectiveProjectsError}
              departmentId={authenticatedDepartmentId}
              organizationId={callerOrgId}
            />
          )}
          {currentModule === 'cost-estimator' && (
            <CostEstimatorModule
              user={{ ...user, role: 'department', departmentId: authenticatedDepartmentId, organizationId: callerOrgId }}
              assignments={canonicalAssignments}
              assignmentsLoading={assignmentsLoading}
              assignmentsError={assignmentsError}
              surveys={canonicalSurveys}
              surveysLoading={surveysLoading}
              surveysError={surveysError}
              assets={canonicalAssets}
              projects={canonicalProjects}
              assetsLoading={effectiveInfrastructureLoading}
              assetsError={effectiveInfrastructureError}
              projectsLoading={effectiveProjectsLoading}
              projectsError={effectiveProjectsError}
              departmentId={authenticatedDepartmentId}
              organizationId={callerOrgId}
            />
          )}
          {currentModule === 'rate-catalogue' && role === 'department' && (
            <RateCatalogueModule
              role={role}
              user={{ ...user, role: 'department', departmentId: authenticatedDepartmentId, organizationId: callerOrgId }}
              departmentId={authenticatedDepartmentId}
              organizationId={callerOrgId}
              notify={notify}
            />
          )}
          {currentModule === 'rate-approvals' && role === 'super-admin' && (
            <RateCatalogueModule
              role="super-admin"
              user={{ ...user, role: 'super_admin' }}
              departments={canonicalDepartments}
              notify={notify}
            />
          )}
          {(currentModule === 'priority-engine' || currentModule === 'risk') && (
            <PriorityEngineModule
              onSelectAsset={setSelected}
              notify={notify}
              assets={canonicalAssets}
            />
          )}
          {currentModule === 'reports' && (
            <ReportGeneratorModule
              notify={notify}
              projects={canonicalProjects}
              infrastructure={canonicalAssets}
              surveys={canonicalSurveys}
              departmentId={authenticatedDepartmentId}
              organization={resolvedOrganization}
              organizationLoading={orgResolveLoading && !resolvedOrganization}
              organizationError={orgResolveError}
              user={user}
              claims={claims}
            />
          )}
          {currentModule === 'projects' && (
            <ProjectManagementModule
              role={role}
              departments={canonicalDepartments.filter(isOrganizationApproved)}
              notify={notify}
              projects={role === 'engineer' ? engineerProjects : canonicalProjects}
              onCreateProject={async (newProj) => {
                const created = await createProject(newProj, user)
                notify(`Project ${created.id} registered and saved to Firebase.`)
                return created
              }}
              onToggleMilestone={async (projectId, milestoneIndex) => {
                const updated = await toggleProjectMilestone(projectId, milestoneIndex, user)
                notify(`Milestone updated for ${updated.name} (${updated.progress}%) in Firebase.`)
              }}
            />
          )}

          {/* Engineer Specific Modules */}
          {currentModule === 'surveyors' && (
            <AssignedSurveyorsView
              notify={notify}
              surveyors={departmentFieldSurveyors}
              assets={canonicalAssets}
            />
          )}
          {role === 'engineer' && currentModule === 'complaint-work-orders' && (
            <EngineerComplaintWorkOrdersModule
              currentUser={authenticatedAdmin || user}
              surveyors={departmentFieldSurveyors}
              notify={notify}
            />
          )}
          {currentModule === 'underground' && role === 'surveyor' && (
            <UndergroundUtilityAssessmentView
              key={`underground-${activeSurveyAssignmentId}`}
              notify={notify}
              surveyAssignmentId={role === 'surveyor' ? activeSurveyAssignmentId : null}
            />
          )}
          {currentModule === 'soil-flood' && role === 'surveyor' && (
            <SoilAndFloodAssessmentView
              key={`soil-flood-${activeSurveyAssignmentId}`}
              notify={notify}
              surveyAssignmentId={role === 'surveyor' ? activeSurveyAssignmentId : null}
            />
          )}
          {currentModule === 'approval-history' && <ApprovalHistoryView />}

          {/* Field Surveyor Specific Modules */}
          {currentModule === 'street-details' && (
            <SurveyorStreetDetailsView
              key={`street-${activeSurveyAssignmentId}`}
              notify={notify}
              assignmentId={activeSurveyAssignmentId}
              assignmentOptions={canonicalAssignments.filter((assignment) =>
                ['assigned', 'in progress', 'revision requested'].includes(String(assignment.status || 'Assigned').toLowerCase()),
              )}
              assignmentsLoading={assignmentsLoading}
              assignmentsError={assignmentsError}
              onAssignmentSelect={handleSelectSurveyAssignment}
            />
          )}
          {currentModule === 'gps-location' && <SurveyorGpsView key={`gps-${activeSurveyAssignmentId}`} notify={notify} assignmentId={activeSurveyAssignmentId} />}
          {currentModule === 'photos' && <SurveyorPhotosView key={`photos-${activeSurveyAssignmentId}`} notify={notify} assignmentId={activeSurveyAssignmentId} />}
          {(currentModule === 'new-survey' || currentModule === 'condition-form' || currentModule === 'submission') && (
            <SurveyorSubmissionView
              key={`submission-${activeSurveyAssignmentId}`}
              notify={notify}
              assignmentId={activeSurveyAssignmentId}
              onNavigate={goTo}
              subscription={currentOrgSubscription}
              subscriptionAccess={subscriptionAccess}
            />
          )}
          {role === 'surveyor' && currentModule === 'complaint-work-orders' && (
            <SurveyorComplaintWorkOrdersModule
              notify={notify}
              subscription={currentOrgSubscription}
              subscriptionAccess={subscriptionAccess}
            />
          )}
          {currentModule === 'road-condition' && (
            <SurveyorStreetDetailsView
              key={`road-${activeSurveyAssignmentId}`}
              notify={notify}
              assignmentId={activeSurveyAssignmentId}
              assignmentOptions={canonicalAssignments.filter((assignment) =>
                ['assigned', 'in progress', 'revision requested'].includes(String(assignment.status || 'Assigned').toLowerCase()),
              )}
              assignmentsLoading={assignmentsLoading}
              assignmentsError={assignmentsError}
              onAssignmentSelect={handleSelectSurveyAssignment}
            />
          )}
          {currentModule === 'flood-tree' && (
            <SoilAndFloodAssessmentView key={`flood-tree-${activeSurveyAssignmentId}`} notify={notify} surveyAssignmentId={activeSurveyAssignmentId} />
          )}

          {/* Settings */}
          {currentModule === 'settings' && (
            <SettingsPanel
              role={role}
              notify={notify}
              pushStatus={pushStatus}
              onPushStatusChange={setPushStatus}
            />
          )}

          {/* Super Admin Subscriptions Module */}
          {currentModule === 'subscriptions' && (
            <SubscriptionsSuperAdminView
              subscriptions={allSubscriptions}
              departments={canonicalDepartments}
              currentUser={authenticatedAdmin || user}
              notify={notify}
            />
          )}

          {/* Electricity Department / Org Admin Subscription Module */}
          {currentModule === 'subscription' && (
            <OrganizationSubscriptionView
              subscription={currentOrgSubscription}
              organizationName={currentOrgSubscription?.organizationName || user?.organizationName || user?.department || user?.departmentName || resolvedOrganization?.name || 'Pending verification'}
              category={currentOrgSubscription?.category || user?.organizationCategory || user?.organizationType || CUSTOMER_CATEGORIES.ELECTRICITY_DEPARTMENT}
            />
          )}

          {/* Super Admin Verification Console */}
          {role === 'super-admin' && currentModule === 'approvals' && (
            <VerificationDashboard
              users={realtimeUsers}
              departments={canonicalDepartments}
              currentUser={user}
              onRefresh={handleRefreshVerification}
            />
          )}

          {/* Citizen Complaints Modules (Super Admin & Electricity Department) */}
          {role === 'super-admin' && currentModule === 'citizen-complaints' && (
            <SuperAdminComplaintsModule
              currentUser={authenticatedAdmin || user}
              departments={canonicalDepartments}
              notify={notify}
            />
          )}
          {role === 'department' && currentModule === 'citizen-complaints' && (
            <DepartmentComplaintsModule
              currentUser={{
                ...(authenticatedAdmin || user),
                departmentId: authenticatedDepartmentId,
                organizationId: callerOrgId,
              }}
              departmentId={authenticatedDepartmentId}
              notify={notify}
            />
          )}

          {/* Standard Data Tables (Registry, Users, Approvals, Audits, Assignments, History) */}
          {currentModule !== 'dashboard' &&
           currentModule !== 'citizen-complaints' &&
           currentModule !== 'complaint-work-orders' &&
           currentModule !== 'comparator' &&
           currentModule !== 'planning' &&
           currentModule !== 'solutions' &&
           currentModule !== 'cost-estimator' &&
           currentModule !== 'priority-engine' &&
           currentModule !== 'risk' &&
           currentModule !== 'reports' &&
           currentModule !== 'projects' &&
           currentModule !== 'surveyors' &&
           currentModule !== 'feasibility' &&
           currentModule !== 'underground' &&
           currentModule !== 'soil-flood' &&
           currentModule !== 'technical-remarks' &&
           currentModule !== 'approval-history' &&
           currentModule !== 'recommendations' &&
           currentModule !== 'street-details' &&
           currentModule !== 'gps-location' &&
           currentModule !== 'photos' &&
           currentModule !== 'new-survey' &&
           currentModule !== 'condition-form' &&
           currentModule !== 'submission' &&
           currentModule !== 'road-condition' &&
           currentModule !== 'flood-tree' &&
           currentModule !== 'settings' &&
           currentModule !== 'subscriptions' &&
           currentModule !== 'subscription' &&
           currentModule !== 'approvals' && (
            <DataTable
              module={currentModule}
              role={role}
              rows={visibleRows}
              search={search}
              setSearch={setSearch}
              statusFilter={statusFilter}
              setStatusFilter={setStatusFilter}
              riskFilter={riskFilter}
              setRiskFilter={setRiskFilter}
              dimensionFilter={dimensionFilter}
              setDimensionFilter={setDimensionFilter}
              sortAscending={sortAscending}
              setSortAscending={setSortAscending}
              page={page}
              setPage={setPage}
              setSelected={setSelected}
              updateRecord={updateRecord}
              onStartSurvey={handleStartSurvey}
              onAssignAsset={(assetRecord) => {
                setCreateInitialValues({
                  assetId: assetRecord.assetId || assetRecord.id,
                  area: assetRecord.area || '',
                  name: `Inspection · ${assetRecord.name || assetRecord.assetId || assetRecord.id}`,
                  priority: assetRecord.risk || 'Medium',
                  deadline: 'Today, 5:00 PM',
                })
                setCreateModalModule('assignments')
                setCreateOpen(true)
              }}
              onSuspendUser={(userRecord) => {
                setSuspensionTarget(userRecord)
                setSuspensionReason('')
                setSuspensionError('')
              }}
              organization={resolvedOrganization}
              user={user}
              loading={
                ['infrastructure', 'inspection', 'risk', 'priority-engine'].includes(currentModule)
                  ? effectiveInfrastructureLoading
                  : currentModule === 'projects'
                    ? effectiveProjectsLoading
                    : currentModule === 'assignments'
                      ? assignmentsLoading
                      : false
              }
              error={
                ['infrastructure', 'inspection', 'risk', 'priority-engine'].includes(currentModule)
                  ? effectiveInfrastructureError
                  : currentModule === 'projects'
                    ? effectiveProjectsError
                    : currentModule === 'assignments'
                      ? assignmentsError
                      : null
              }
            />
          )}
        </div>
      </main>

      {/* Detail / Approval Modal */}
      {selected && (
        <DetailModal
          record={selected}
          onClose={() => setSelected(null)}
          onStatus={(status, notes, roleChoice, deptChoice) => updateRecord(selected, status, `Request ${status.toLowerCase()} successfully.`, notes, roleChoice, deptChoice)}
          onRoleChange={(nextRole, deptChoice) => updateRole(selected, nextRole, deptChoice)}
          onUpdateDepartment={(deptUpdates) => handleUpdateDepartment(selected, deptUpdates)}
          departments={canonicalDepartments}
          isSuperAdmin={isSuperAdmin}
          notify={notify}
        />
      )}

      {/* Create New Record Modal */}
      {createOpen && (
        <CreateModal
          module={createModalModule || currentModule}
          role={role}
          departments={canonicalDepartments}
          surveyors={departmentFieldSurveyors}
          assets={canonicalAssets}
          initialValues={createInitialValues}
          authenticatedDepartmentId={authenticatedDepartmentId}
          resolvedOrganization={resolvedOrganization}
          orgResolveLoading={orgResolveLoading}
          orgResolveError={orgResolveError}
          isAuthLoading={isAuthLoading}
          profileError={profileError}
          usersLoading={usersLoading}
          usersError={usersError}
          onClose={() => {
            setCreateOpen(false)
            setCreateInitialValues({})
            setCreateModalModule(null)
          }}
          onSave={async (entry) => {
            if (role !== 'super-admin') {
              if (!subscriptionAccess?.isAllowed) {
                notify(`Action blocked: Organization subscription is ${subscriptionAccess?.status || 'inactive'}. Operational access is restricted.`)
                return
              }
              if (subscriptionAccess?.isReadOnly) {
                notify('Action unavailable in read-only mode: Organization subscription has expired or is pending activation.')
                return
              }
            }
            const userWithSub = { ...user, subscription: currentOrgSubscription }
            const targetModule = createModalModule || currentModule

            if (targetModule === 'infrastructure') {
              try {
                if (role !== 'super-admin' && !authenticatedDepartmentId) {
                  throw new Error(orgResolveError || profileError || 'Cannot register asset: Verified department ownership has not completed.')
                }
                const assetPayload = {
                  assetId: entry.id || entry.assetId,
                  name: entry.name,
                  area: entry.area,
                  type: entry.type,
                  capacity: entry.capacity,
                  coordinates: entry.coordinates,
                  departmentId: role === 'super-admin' ? entry.departmentId : authenticatedDepartmentId,
                }
                const created = await createInfrastructureAsset(assetPayload, userWithSub)
                notify(`Infrastructure asset ${created.assetId} added successfully to Firebase.`)
                setCreateOpen(false)
                setCreateInitialValues({})
                setCreateModalModule(null)
                return
              } catch (err) {
                console.warn('[PortalWorkspace] Firebase infrastructure create fallback:', err)
                notify(err.message || 'Unable to save infrastructure to Firebase.')
                throw err
              }
            }
            if (targetModule === 'assignments') {
              try {
                const payload = {
                  assetId: entry.assetId || '',
                  area: entry.area || '',
                  name: entry.name,
                  surveyorUid: entry.surveyorUid || entry.assigneeUid || '',
                  surveyorName: entry.surveyorName || entry.assignee || '',
                  priority: entry.priority || 'Medium',
                  deadline: entry.deadline || '',
                  instructions: entry.instructions || '',
                }
                await createSurveyAssignment(payload, userWithSub)
                notify('Survey assignment dispatched and saved to Firebase.')
                setCreateOpen(false)
                setCreateInitialValues({})
                setCreateModalModule(null)
                return
              } catch (err) {
                console.warn('[PortalWorkspace] Firebase assignment dispatch fallback:', err)
                notify(err.message || 'Unable to dispatch assignment.')
                throw err
              }
            }
            if (targetModule === 'departments') {
              try {
                const deptPayload = {
                  id: entry.id,
                  name: entry.name,
                  region: entry.region || 'Western',
                  admin: entry.admin,
                  adminUid: entry.adminUid || null,
                  organizationId: entry.organizationId || '',
                }
                const created = await createDepartment(deptPayload, userWithSub)
                notify(`Department ${created.name} registered and saved to Firebase.`)
                setCreateOpen(false)
                setCreateInitialValues({})
                setCreateModalModule(null)
                return
              } catch (err) {
                console.warn('[PortalWorkspace] Firebase department create fallback:', err)
                notify(err.message || 'Unable to save department to Firebase.')
                throw err
              }
            }
            if (targetModule === 'projects') {
              try {
                const projectPayload = {
                  name: entry.name,
                  department: entry.department,
                  departmentId: entry.departmentId,
                  lead: entry.lead,
                  budget: entry.budget,
                  deadline: entry.deadline,
                }
                const created = await createProject(projectPayload, userWithSub)
                notify(`Project ${created.id} registered and saved to Firebase.`)
                setCreateOpen(false)
                setCreateInitialValues({})
                setCreateModalModule(null)
                return
              } catch (err) {
                console.warn('[PortalWorkspace] Firebase project create fallback:', err)
                notify(err.message || 'Unable to save project to Firebase.')
                throw err
              }
            }
            const status = ['users', 'approvals', 'assignments', 'surveys'].includes(targetModule) ? 'Pending' : targetModule === 'projects' ? 'Planned' : 'Active'
            const fresh = { id: `${targetModule.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-4)}`, status, ...entry }
            setOverrides((current) => {
              const curList = current[targetModule] || []
              return { ...current, [targetModule]: [fresh, ...curList] }
            })
            setCreateOpen(false)
            setCreateInitialValues({})
            setCreateModalModule(null)
            notify(`${entry.name || entry.title || 'Record'} added successfully.`)
          }}
        />
      )}

      {/* View All Notifications Modal */}
      {allNotificationsModalOpen && (
        <NotificationModal
          notifications={notifications}
          onClose={() => setAllNotificationsModalOpen(false)}
          onMarkRead={async (id) => {
            if (user?.uid) await markNotificationAsRead(user.uid, id, user)
          }}
          onMarkAllRead={async () => {
            if (user?.uid) await markAllNotificationsAsRead(user.uid, user)
          }}
          onDelete={async (id) => {
            if (user?.uid) await deleteNotification(user.uid, id, user)
          }}
          onNavigate={(item) => {
            const entity = item.relatedEntityType || item.targetType
            if (entity === 'assignments') goTo('assignments')
            else if (entity === 'surveys') goTo('surveys')
            else if (entity === 'projects') goTo('projects')
            else if (entity === 'citizen_complaints') goTo('citizen-complaints')
            else if (entity === 'departments') goTo(role === 'department' ? 'priority-engine' : 'dashboard')
            else if (entity === 'infrastructure') goTo(role === 'department' ? 'gis' : 'dashboard')
            else if (entity === 'feasibility') goTo(role === 'engineer' ? 'feasibility' : 'surveys')
            else if (entity === 'technical_remarks') goTo(role === 'engineer' ? 'remarks' : 'surveys')
            else if (entity === 'subscription') goTo(role === 'super-admin' ? 'subscriptions' : 'subscription')
            else goTo(role === 'department' ? 'priority-engine' : 'surveys')
          }}
        />
      )}

      {/* Account Suspension Confirmation Modal */}
      {suspensionTarget && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSuspensionTarget(null)}>
          <div className="portal-modal" role="dialog" aria-modal="true" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div>
                <div className="eyebrow" style={{ color: '#7c3aed' }}>ADMINISTRATIVE SUSPENSION</div>
                <h2>Suspend {suspensionTarget.name || suspensionTarget.fullName || suspensionTarget.email}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setSuspensionTarget(null)}><X size={19} /></button>
            </div>

            <div style={{ padding: '14px', background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: '8px', marginBottom: '16px', fontSize: '13px', color: '#5b21b6', lineHeight: '1.4' }}>
              <strong>Non-Destructive Suspension Notice:</strong> Suspension temporarily restricts user operational access. All account records, submitted documents, and linked data are safely preserved in Firebase and can be reinstated at any time.
            </div>

            <label className="form-field">
              <span style={{ fontWeight: 700, color: '#7c3aed' }}>Mandatory Suspension Reason *</span>
              <textarea
                rows={3}
                placeholder="State specific administrative or compliance grounds for suspension..."
                value={suspensionReason}
                onChange={(e) => setSuspensionReason(e.target.value)}
              />
            </label>

            {suspensionError && (
              <div style={{ padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#dc2626', marginTop: '12px', fontSize: '13px' }}>
                {suspensionError}
              </div>
            )}

            <div className="modal-actions" style={{ marginTop: '20px' }}>
              <button
                type="button"
                className="secondary-button"
                disabled={isSuspending}
                onClick={() => {
                  setSuspensionTarget(null)
                  setSuspensionError('')
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSuspending}
                onClick={async () => {
                  if (!suspensionReason.trim()) {
                    setSuspensionError('A mandatory suspension reason is required.')
                    return
                  }
                  setIsSuspending(true)
                  setSuspensionError('')
                  try {
                    await updateRecord(suspensionTarget, 'Suspended', 'Account suspended successfully.', suspensionReason.trim())
                    setSuspensionTarget(null)
                    setSuspensionReason('')
                  } catch (err) {
                    setSuspensionError(err.message || 'Unable to suspend user account.')
                  } finally {
                    setIsSuspending(false)
                  }
                }}
                style={{
                  padding: '10px 20px',
                  borderRadius: '8px',
                  background: '#7c3aed',
                  color: 'white',
                  border: 'none',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: isSuspending ? 'not-allowed' : 'pointer',
                  opacity: isSuspending ? 0.7 : 1,
                }}
              >
                {isSuspending ? 'Suspending…' : 'Confirm & Suspend'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="toast-message" role="status">
          <CheckCircle2 size={18} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}

function getDescription(role, module) {
  const descriptions = {
    departments: 'Manage regional electricity distribution departments, executive access, and regional substation clusters.',
    users: 'Review platform accounts, verify identity credentials, manage authorized roles, and track recent operational activity.',
    approvals: 'Review department onboarding requests, user registration credentials, and role verifications.',
    'citizen-complaints': role === 'super-admin'
      ? 'Review citizen-submitted electricity infrastructure complaints, verify evidence, approve or reject submissions, and forward approved complaints to Electricity Departments.'
      : 'Inspect approved citizen complaints, dispatch them to your organization’s engineering queue, track Surveyor work, and resolve completed issues.',
    'complaint-work-orders': role === 'engineer'
      ? 'Review Department-dispatched complaints for your organization and assign verified Field Surveyors.'
      : 'Complete your assigned complaint field work and submit findings to the Department.',
    subscriptions: 'Audit and manage organization subscriptions across electricity departments and private utilities with administrative controls.',
    subscription: 'View organization plan details, active validity dates, included capabilities, and renewal options.',
    infrastructure: 'Centralized registry of overhead poles, distribution transformers, 11 kV/33 kV lines, and underground cables.',
    comparator: 'Side-by-side technical, financial, and safety comparison of modern infrastructure alternatives.',
    'cost-estimator': 'Dynamic Bill of Quantities (BOQ) estimator for distribution lines, civil trenching, and substation upgrades.',
    'priority-engine': 'Algorithmic prioritization engine weighting mechanical deterioration, pedestrian density, and environmental hazards.',
    projects: 'Track capital infrastructure delivery, budgets, milestone achievements, and lead engineer sign-offs.',
    reports: 'Generate official infrastructure health audits, capital expenditure forecasts, and ground verification reports.',
    audit: 'Time-stamped audit trail of administrative actions, engineering signoffs, and platform security events.',
    settings: 'Configure profile preferences, system notifications, and security options.',
    assignments: 'Assigned inspection and survey work orders with prioritized deadlines.',
    surveyors: 'Manage field surveyor deployment, active survey assignments, and review completion rates.',
    feasibility: 'Verify Right-of-Way compliance, soil bearing capacities, and CEA voltage regulation drop calculations.',
    underground: 'Subterranean utility mapping, Ground Penetrating Radar (GPR) logs, and excavation hazard mitigation.',
    'soil-flood': 'Geological and hydrological risk analysis, seasonal flood levels, and transformer plinth requirements.',
    recommendations: 'Validate AI and field recommendations before advancing to capital works procurement.',
    'technical-remarks': 'Register of official engineering directives, safety notices, and maintenance work orders.',
    'approval-history': 'Chronological audit trail of verified field surveys, feasibility reviews, and project milestones.',
    'street-details': 'Record roadway context, Right-of-Way width, traffic density, and overhead wire congestion.',
    'gps-location': 'Acquire high-precision satellite coordinates directly from device hardware to tag electrical assets.',
    photos: 'Upload ground inspection photographs showing pole foundations, bare joints, and tree overhangs.',
    'new-survey': 'Collect street context, asset condition, underground indicators, and tree clearances in one structured report.',
    history: 'Archive of past surveys submitted by the surveyor with engineer review remarks.',
  }
  return descriptions[module] || `${role} workspace operations.`
}

function supportsCreate(module, role) {
  if (['departments', 'users', 'approvals'].includes(module)) return role === 'super-admin'
  if (module === 'infrastructure') return role === 'department' || role === 'super-admin'
  if (module === 'surveys' || module === 'assignments') return role === 'department'
  return false
}

function getCreateLabel(module) {
  return ({
    departments: 'Register Department',
    users: 'Add Platform User',
    infrastructure: 'Add Infrastructure Asset',
    projects: 'Create Project',
    surveys: 'Assign Field Survey',
    assignments: 'New Assignment',
    approvals: 'New Request',
  })[module] || 'Add New'
}

function Dashboard({
  role,
  onNavigate,
  user = null,
  assets = null,
  projects = null,
  assignments = null,
  surveys = null,
  departments = null,
  platformUsers = null,
  notifications = [],
}) {
  const calculated = useMemo(() => {
    return calculatePortalDashboardStats(role, {
      user,
      assets: assets || [],
      projects: projects || [],
      assignments: assignments || [],
      surveys: surveys || [],
      departments: departments || [],
      platformUsers: platformUsers || [],
      assessments: {
        feasibility: [],
        technicalRemarks: [],
        underground: [],
        soilFlood: [],
      },
    })
  }, [role, user, assets, projects, assignments, surveys, departments, platformUsers])

  const stats = calculated.stats?.length ? calculated.stats : (dashboardData[role]?.stats || [])
  const byRisk = calculated.infraMetrics?.byRisk || { Critical: 0, High: 0, Medium: 0, Low: 0 }
  const totalEvaluated = calculated.infraMetrics?.total || 0

  return (
    <div className="dashboard-stack">
      {/* Stat Cards */}
      <section className={`stats-grid stats-${role}`}>
        {stats.map(([label, value, note, icon]) => {
          const Icon = iconByStat[icon] || Activity
          return (
            <article className="stat-card" key={label}>
              <div className="stat-top">
                <span>{label}</span>
                <i><Icon size={19} /></i>
              </div>
              <strong>{value}</strong>
              <div className="stat-note">
                <span className={note.startsWith('+') ? 'note-positive' : ''}>{note}</span>
                <ArrowUpRight size={15} />
              </div>
            </article>
          )
        })}
      </section>

      {/* Charts Grid */}
      <section className="chart-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>{role === 'super-admin' ? 'Platform Activity Trends' : role === 'surveyor' ? 'Field Survey Completion' : 'Assessment & Inspection Velocity'}</h2>
              <p>Operational activity and verified inspection records over the last 30 days.</p>
            </div>
            <select aria-label="Time period selection">
              <option>Last 30 days</option>
              <option>Last 7 days</option>
              <option>This fiscal year</option>
            </select>
          </div>
          <LineChart role={role} total={totalEvaluated} />
        </article>

        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>Risk Distribution</h2>
              <p>Across all evaluated network assets ({totalEvaluated} units)</p>
            </div>
            <button className="text-button" onClick={() => onNavigate(role === 'department' ? 'priority-engine' : 'infrastructure')}>
              Inspect <ArrowRight size={15} />
            </button>
          </div>
          <RiskDonut byRisk={byRisk} total={totalEvaluated} />
          <div className="risk-legend">
            <span><i className="risk-dot critical" />Critical <b>{byRisk.Critical || 0}</b></span>
            <span><i className="risk-dot high" />High <b>{byRisk.High || 0}</b></span>
            <span><i className="risk-dot medium" />Medium <b>{byRisk.Medium || 0}</b></span>
            <span><i className="risk-dot low" />Low <b>{byRisk.Low || 0}</b></span>
          </div>
        </article>
      </section>

      {/* Lower Dashboard Grid */}
      <section className="lower-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>{role === 'super-admin' ? 'Regional Asset Health' : role === 'surveyor' ? "Today's Survey Route" : 'Feeder-Wise Condition Coverage'}</h2>
              <p>Prioritized operational areas needing field attention.</p>
            </div>
          </div>
          <DepartmentBars role={role} infraMetrics={calculated.infraMetrics} departmentMetrics={calculated.departmentMetrics} />
        </article>

        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>Operational Activity Stream</h2>
              <p>Latest verified updates across your division.</p>
            </div>
            <button className="text-button" onClick={() => onNavigate(role === 'super-admin' ? 'audit' : role === 'department' ? 'projects' : 'surveys')}>
              View all <ArrowRight size={15} />
            </button>
          </div>
          <ActivityList role={role} notifications={notifications} />
        </article>
      </section>
    </div>
  )
}

function LineChart({ role, total = 0 }) {
  if (total === 0) {
    return (
      <div style={{ height: '130px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '13.5px' }}>
        <Activity size={24} style={{ opacity: 0.35, marginBottom: '6px' }} />
        <span>No operational activity trends recorded.</span>
      </div>
    )
  }

  const values = role === 'surveyor' ? [26, 34, 30, 45, 37, 55, 48, 69, 58, 76, 70, 92] : [28, 35, 29, 47, 42, 60, 53, 74, 65, 81, 76, 96]
  const points = values.map((value, index) => `${index * 45},${120 - value}`).join(' ')
  const areaPoints = `0,130 ${points} 495,130`
  return (
    <div className="line-chart">
      <div className="chart-axis">
        <span>1,000 units</span>
        <span>750</span>
        <span>500</span>
        <span>250</span>
        <span>0</span>
      </div>
      <svg viewBox="0 0 495 130" preserveAspectRatio="none" role="img" aria-label="Activity trend chart">
        <defs>
          <linearGradient id={`fill-${role}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#29483b" stopOpacity=".25" />
            <stop offset="100%" stopColor="#29483b" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`M ${areaPoints.replaceAll(' ', ' L ')} Z`} fill={`url(#fill-${role})`} />
        <polyline points={points} fill="none" stroke="#29483b" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        {values.map((v, i) => (
          <circle key={i} cx={i * 45} cy={120 - v} r="3" fill="#29483b" />
        ))}
      </svg>
      <div className="chart-months">
        <span>Oct 21</span>
        <span>Oct 28</span>
        <span>Nov 04</span>
        <span>Nov 11</span>
        <span>Nov 18</span>
        <span>Nov 22</span>
      </div>
    </div>
  )
}

function RiskDonut({ byRisk = {}, total = 0 }) {
  const crit = byRisk.Critical || 0
  const high = byRisk.High || 0
  const med = byRisk.Medium || 0
  const low = byRisk.Low || 0
  const totalCount = total || (crit + high + med + low)

  const conic = totalCount > 0
    ? `conic-gradient(#dc2626 0% ${Math.round((crit / totalCount) * 100)}%, #ea580c ${Math.round((crit / totalCount) * 100)}% ${Math.round(((crit + high) / totalCount) * 100)}%, #2563eb ${Math.round(((crit + high) / totalCount) * 100)}% ${Math.round(((crit + high + med) / totalCount) * 100)}%, #16a34a ${Math.round(((crit + high + med) / totalCount) * 100)}% 100%)`
    : 'conic-gradient(var(--border-line) 0% 100%)'

  return (
    <div className="donut-wrap">
      <div className="donut-chart" style={{ background: conic }}>
        <div>
          <strong>{total}</strong>
          <small>{total === 0 ? 'No assets evaluated' : 'Total evaluated'}</small>
        </div>
      </div>
    </div>
  )
}

function DepartmentBars({ role, infraMetrics = {}, departmentMetrics = {} }) {
  let data = []
  if (role === 'super-admin') {
    if (departmentMetrics.distribution && departmentMetrics.distribution.length > 0) {
      data = departmentMetrics.distribution.slice(0, 4).map((d) => [
        `${d.name} (${d.region})`,
        Math.min(100, Math.max(10, d.assetCount ? Math.round((d.assetCount / (infraMetrics.total || 1)) * 100) : 50)),
        `${d.assetCount || 0} assets`,
      ])
    }
  } else {
    if (infraMetrics.byArea && Object.keys(infraMetrics.byArea).length > 0) {
      data = Object.entries(infraMetrics.byArea).slice(0, 4).map(([area, count]) => [
        `${area} Feeder Area`,
        Math.min(100, Math.max(15, Math.round((count / (infraMetrics.total || 1)) * 100))),
        `${count} evaluated assets`,
      ])
    }
  }

  if (data.length === 0) {
    return (
      <div style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13.5px' }}>
        <span>No regional asset distribution data available.</span>
      </div>
    )
  }

  return (
    <div className="bar-list">
      {data.map(([label, value, note]) => (
        <div className="bar-row" key={label}>
          <div>
            <b>{label}</b>
            <span>{note}</span>
          </div>
          <div className="bar-track">
            <i style={{ width: `${value}%` }} />
          </div>
          <strong>{value}%</strong>
        </div>
      ))}
    </div>
  )
}

function ActivityList({ notifications = [] }) {
  if (notifications && notifications.length > 0) {
    return (
      <div className="activity-list">
        {notifications.slice(0, 4).map((item) => {
          const color =
            item.type === 'asset_alert' || item.type === 'alert'
              ? 'red'
              : item.type === 'survey_approved' || item.type === 'project'
                ? 'green'
                : 'orange'
          const timeStr = item.createdAt ? new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Recent'
          return (
            <div className="activity-item" key={item.id}>
              <span className={`activity-icon ${color}`}><Activity size={17} /></span>
              <div>
                <b>{item.title || 'Operational Notice'}</b>
                <small>{item.message || item.text}</small>
              </div>
              <time>{timeStr}</time>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13.5px' }}>
      <Activity size={22} style={{ margin: '0 auto 8px', opacity: 0.35 }} />
      <span>No recent operational activity recorded.</span>
    </div>
  )
}

function DataTable({ module, role, rows, search, setSearch, statusFilter, setStatusFilter, riskFilter, setRiskFilter, dimensionFilter, setDimensionFilter, sortAscending, setSortAscending, page, setPage, setSelected, updateRecord, onStartSurvey, onAssignAsset, onSuspendUser, organization = null, user = null, loading = false, error = null }) {
  const pageSize = 6
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const currentRows = rows.slice((page - 1) * pageSize, page * pageSize)
  const isInfrastructure = ['infrastructure', 'risk', 'inspection'].includes(module)
  const columns = getColumns(module)
  const needsRisk = isInfrastructure || module === 'assignments' || module === 'surveys' || module === 'history'

  const dimensionOptions = module === 'users' || module === 'engineers'
    ? ['All', 'Department admin', 'Engineer', 'Field surveyor']
    : module === 'departments' ? ['All', 'Western', 'Southern', 'Northern', 'Eastern']
      : module === 'audit' ? ['All', 'Assessment created', 'User registration', 'Department approval', 'Project update', 'Login activity']
      : isInfrastructure ? ['All', 'Pole', 'Transformer', 'Electrical line', 'Underground cable']
        : []

  return (
    <section className="panel data-panel">
      <div className="table-toolbar">
        <label className="table-search">
          <Search size={17} />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            placeholder={`Search ${module}...`}
          />
        </label>
        <div className="table-filters">
          <label>
            <Filter size={16} />
            <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}>
              <option>All status</option>
              {['Active', 'Inactive', 'Pending', 'Pending assessment', 'Assessed', 'Suspended', 'Approved', 'Submitted', 'Under review', 'Planned', 'Ongoing', 'Delayed', 'Completed', 'In progress', 'Correction requested'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          {needsRisk && (
            <label>
              <SlidersHorizontal size={16} />
              <select value={riskFilter} onChange={(e) => { setRiskFilter(e.target.value); setPage(1) }}>
                <option>All risk</option>
                {['Critical', 'High', 'Medium', 'Low'].map((v) => <option key={v}>{v}</option>)}
              </select>
            </label>
          )}
          {dimensionOptions.length > 0 && (
            <label>
              <SlidersHorizontal size={16} />
              <select value={dimensionFilter} onChange={(e) => { setDimensionFilter(e.target.value); setPage(1) }}>
                {dimensionOptions.map((v) => <option key={v} value={v}>{v === 'All' ? 'All categories' : v}</option>)}
              </select>
            </label>
          )}
          <button
            type="button"
            className="secondary-button"
            style={{ padding: '7px 12px', fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            onClick={() => {
              try {
                const exportCols = columns.map(([key, label]) => ({ key, label }))
                const exportOrgName = (organization?.name || organization?.departmentName || '').trim()
                const exportJurisdiction = organization?.jurisdiction ||
                  (organization?.district ? `${organization.district}, ${organization.state || organization.region}` : '') ||
                  organization?.officeAddress ||
                  organization?.region ||
                  organization?.state ||
                  'Operational Registry'

                const csvContent = generateCsvContent(rows, exportCols, {
                  title: `${module.toUpperCase()} Registry Export`,
                  organization: exportOrgName,
                  organizationId: organization?.id || organization?.departmentId || '',
                  jurisdiction: exportJurisdiction,
                  state: organization?.state || organization?.region || '',
                  generatedBy: user?.displayName || user?.email || 'INFraVolt Operational System',
                })
                const safeName = `INFraVolt_${module}_${Date.now()}.csv`
                downloadCsvFile(safeName, csvContent)
              } catch (err) {
                console.warn('Export failed:', err)
              }
            }}
            title="Export Current Table as CSV"
          >
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map(([key, label]) => (
                <th key={key}>
                  {key === 'name' ? (
                    <button className="sort-button" onClick={() => setSortAscending(!sortAscending)}>
                      {label} {sortAscending ? <ArrowDown size={14} /> : <ArrowUpRight size={14} />}
                    </button>
                  ) : label}
                </th>
              ))}
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columns.length + 1} style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                    <Loader2 className="animate-spin" size={24} style={{ animation: 'spin 1s linear infinite' }} />
                    <span style={{ fontSize: '14.5px', fontWeight: 500 }}>Loading {module} data from database…</span>
                  </div>
                </td>
              </tr>
            ) : error ? (
              <tr>
                <td colSpan={columns.length + 1} style={{ textAlign: 'center', padding: '48px 20px', color: '#dc2626' }}>
                  <AlertTriangle size={28} style={{ margin: '0 auto 10px', color: '#dc2626' }} />
                  <b style={{ display: 'block', fontSize: '15px' }}>Database Access Error</b>
                  <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: '#b91c1c' }}>
                    {error.message || 'Permission denied or unable to retrieve records.'}
                  </p>
                </td>
              </tr>
            ) : currentRows.length ? (
              currentRows.map((row) => (
                <tr key={`${module}-${row.uid || row.assetId || row.id || row.projectId || row.assignmentId || row.surveyId}`}>
                  {columns.map(([key]) => (
                    <td key={key}>{renderCell(row, key, module)}</td>
                  ))}
                  <td style={{ textAlign: 'right' }}>
                    <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                      {['approvals'].includes(module) && row.status === 'Pending' && (
                        <button className="approve-button" onClick={() => setSelected(row)}>
                          <Check size={14} /> Review & Approve
                        </button>
                      )}
                      {['surveys'].includes(module) && role !== 'super-admin' && row.status === 'Submitted' && (
                        <button className="approve-button" onClick={() => updateRecord(row, 'Approved', 'Survey report officially approved.')}>
                          <Check size={14} /> Sign Off
                        </button>
                      )}
                      {module === 'assignments' && role === 'surveyor' && (
                        <button
                          className="row-link"
                          disabled={!getSurveyAssignmentAction(row.status) || !onStartSurvey}
                          onClick={() => onStartSurvey?.(row)}
                        >
                          {getSurveyAssignmentAction(row.status) === 'resume'
                            ? 'Resume Survey'
                            : getSurveyAssignmentAction(row.status) === 'view'
                              ? 'View Survey'
                              : getSurveyAssignmentAction(row.status) === 'continue'
                                ? 'Continue Survey'
                                : getSurveyAssignmentAction(row.status) === 'start'
                                  ? 'Start Survey'
                                  : 'Unavailable'}
                          <ArrowRight size={14} />
                        </button>
                      )}
                      {isInfrastructure && (role === 'department' || role === 'engineer') && onAssignAsset && (
                        <button
                          className="row-link"
                          style={{ color: 'var(--forest)', fontWeight: 600 }}
                          onClick={() => onAssignAsset(row)}
                        >
                          Dispatch Survey
                        </button>
                      )}
                      {module === 'users' && (
                        <>
                          <button className="row-link" onClick={() => setSelected(row)}>Manage Role</button>
                          <button
                            className="row-link"
                            onClick={async () => {
                              try {
                                if (row.status === 'Suspended' || row.rawStatus === 'suspended') {
                                  await updateRecord(row, 'Active', 'Account reactivated successfully.', 'Reinstated by Super Admin')
                                } else if (onSuspendUser) {
                                  onSuspendUser(row)
                                } else {
                                  await updateRecord(row, 'Suspended', 'Account suspended successfully.', 'Suspended by Super Admin')
                                }
                              } catch {
                                // Notification handled by updateRecord
                              }
                            }}
                          >
                            {row.status === 'Suspended' || row.rawStatus === 'suspended' ? 'Reactivate' : 'Suspend'}
                          </button>
                        </>
                      )}
                      <button className="icon-button" aria-label={`View ${row.name || row.id}`} onClick={() => setSelected(row)}>
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length + 1} style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--text-muted)' }}>
                  <Search size={28} style={{ margin: '0 auto 10px', opacity: 0.4 }} />
                  {search || (statusFilter !== 'All status') || (riskFilter !== 'All risk') || (dimensionFilter !== 'All') ? (
                    <>
                      <b>No matching records found</b>
                      <p style={{ margin: '4px 0 0', fontSize: '14px' }}>Try broadening your search query or filter options.</p>
                    </>
                  ) : (
                    <>
                      <b>
                        {module === 'projects'
                          ? 'No projects have been registered yet.'
                          : module === 'infrastructure' || module === 'inspection'
                            ? 'No infrastructure assets registered.'
                            : module === 'surveys' || module === 'history'
                              ? 'No field surveys submitted.'
                              : module === 'assignments'
                                ? 'No survey assignments created.'
                                : module === 'approvals'
                                  ? 'No approval history available.'
                                  : module === 'departments'
                                    ? 'No departments registered.'
                                    : module === 'users'
                                      ? 'No users registered.'
                                      : 'No records available.'}
                      </b>
                      <p style={{ margin: '4px 0 0', fontSize: '14px' }}>
                        {module === 'projects'
                          ? 'Authorized users can create a project to begin tracking milestones.'
                          : module === 'infrastructure'
                            ? 'Add infrastructure assets to populate the registry.'
                            : module === 'assignments'
                              ? 'Assign survey tasks to field surveyors to begin inspections.'
                              : 'Records will appear here once submitted or registered.'}
                      </p>
                    </>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="table-footer">
        <span>Showing <b>{rows.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, rows.length)}</b> of <b>{rows.length}</b> records</span>
        <div className="pagination">
          <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft size={18} />
          </button>
          <span>Page {page} of {pageCount}</span>
          <button aria-label="Next page" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </section>
  )
}

function getColumns(module) {
  if (module === 'departments') return [['id', 'Department ID'], ['name', 'Department'], ['region', 'Region'], ['organizationId', 'Parent Organization'], ['users', 'Personnel'], ['assets', 'Assets'], ['admin', 'Administrator'], ['status', 'Status']]
  if (module === 'users' || module === 'engineers') return [['id', 'User ID'], ['name', 'User Name'], ['email', 'Email Address'], ['role', 'Authorized Role'], ['department', 'Department'], ['status', 'Status'], ['lastActive', 'Last Active']]
  if (module === 'approvals') return [['id', 'Request ID'], ['name', 'Applicant / Organization'], ['type', 'Request Type'], ['submittedBy', 'Submitted By'], ['submitted', 'Submission Date'], ['status', 'Status']]
  if (module === 'audit') return [['id', 'Event ID'], ['name', 'User'], ['type', 'Action'], ['target', 'Target Entity'], ['time', 'Timestamp'], ['status', 'Outcome']]
  if (['infrastructure', 'risk', 'inspection'].includes(module)) return [['id', 'Asset ID'], ['name', 'Infrastructure Specification'], ['area', 'Area / Feeder'], ['type', 'Type'], ['condition', 'Condition'], ['risk', 'Risk Level'], ['assessed', 'Last Assessed']]
  if (module === 'surveys' || module === 'history') return [['id', 'Survey ID'], ['name', 'Target Location / Asset'], ['area', 'Area'], ['type', 'Asset Type'], ['priority', 'Priority'], ['assignee', 'Surveyor'], ['status', 'Status']]
  if (module === 'assignments') return [['id', 'Assignment ID'], ['name', 'Work Order Title'], ['area', 'Area'], ['type', 'Type'], ['priority', 'Priority'], ['deadline', 'Due Date'], ['status', 'Status']]
  return [['id', 'ID'], ['name', 'Title'], ['type', 'Type'], ['time', 'Date'], ['status', 'Status']]
}

function renderCell(row, key, module) {
  const value = row[key] ?? '—'
  if (key === 'status' || key === 'risk' || key === 'priority' || key === 'condition') {
    return <StatusPill value={value} />
  }
  if (key === 'name' && row.id) {
    let subtitle = row.email || row.area || row.type || row.detail || row.department || row.submittedBy || row.id
    if (['infrastructure', 'risk', 'inspection'].includes(module)) {
      subtitle = [row.capacity, row.age, row.type].filter(Boolean).join(' · ') || row.id
    }
    return (
      <div className="primary-cell">
        <b>{value}</b>
        <small>{subtitle}</small>
      </div>
    )
  }
  if (key === 'area') {
    if (['infrastructure', 'risk', 'inspection'].includes(module)) {
      return (
        <div className="area-cell">
          <b>{row.area}</b>
          {row.feeder && (
            <small style={{ display: 'block', color: 'var(--text-muted)', fontSize: '11.5px', marginTop: '2px' }}>
              {row.feeder}
            </small>
          )}
        </div>
      )
    }
  }
  if (key === 'progress') {
    return (
      <div className="progress-cell">
        <span><i style={{ width: `${value}%` }} /></span>
        <b>{value}%</b>
      </div>
    )
  }
  if (module === 'infrastructure' && key === 'type') {
    return <span className="type-cell">{value}</span>
  }
  return value
}

function StatusPill({ value }) {
  const normalized = String(value).toLowerCase()
  let color = 'neutral'
  if (/critical|rejected|suspended|delayed/.test(normalized)) color = 'red'
  else if (/high|pending|progress|submitted|review|correction/.test(normalized)) color = 'amber'
  else if (/active|approved|completed|good|excellent|successful|assessed/.test(normalized)) color = 'green'
  else if (/medium|fair|updated/.test(normalized)) color = 'blue'
  return <span className={`status-pill ${color}`}><i />{value}</span>
}

function SettingsPanel({ notify, pushStatus, onPushStatusChange }) {
  const { user } = useAuth()
  const [toggles, setToggles] = useState({ email: true, critical: true, weekly: false, mfa: true })
  const toggle = (k) => setToggles((c) => ({ ...c, [k]: !c[k] }))

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px' }}>
      <section className="panel" style={{ padding: '28px' }}>
        <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '19px', color: 'var(--text-heading)', marginBottom: '18px' }}>
          Profile & Account Preferences
        </h3>
        <div className="form-grid">
          <label className="form-field">
            <span>Full Name</span>
            <input defaultValue={user?.displayName || user?.name || ''} placeholder="Full Name" />
          </label>
          <label className="form-field">
            <span>Official Email Address</span>
            <input defaultValue={user?.email || ''} placeholder="user@organization.gov.in" />
          </label>
          <label className="form-field">
            <span>Department / Organization</span>
            <input defaultValue={user?.department || user?.departmentName || ''} placeholder="Organization Name" />
          </label>
          <label className="form-field">
            <span>Operational Timezone</span>
            <select defaultValue="Asia/Kolkata">
              <option value="Asia/Kolkata">India Standard Time (IST · UTC +5:30)</option>
              <option value="UTC">UTC Universal</option>
            </select>
          </label>
        </div>
        <button className="primary-button" style={{ marginTop: '20px' }} onClick={() => notify?.('Profile preferences updated.')}>
          Save Profile Changes
        </button>
      </section>

      <aside className="panel" style={{ padding: '28px' }}>
        <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '19px', color: 'var(--text-heading)', marginBottom: '18px' }}>
          Security & Notifications
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Browser Push Notifications */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--border-line)' }}>
            <div>
              <b style={{ display: 'block', fontSize: '14px' }}>Browser Push Notifications</b>
              <small style={{ color: 'var(--text-muted)', fontSize: '12.5px' }}>
                {pushStatus === 'granted'
                  ? 'Active · Delivers operational alerts to your browser'
                  : pushStatus === 'denied'
                    ? 'Blocked · Enable in browser permissions'
                    : 'Receive operational alerts when browser is open'}
              </small>
            </div>
            {pushStatus === 'granted' ? (
              <button
                type="button"
                className="secondary-button"
                style={{ padding: '4px 10px', fontSize: '12px' }}
                onClick={async () => {
                  await unregisterPush(user)
                  onPushStatusChange?.(getPushPermissionStatus())
                  notify?.('Browser push alerts disabled.')
                }}
              >
                Disable
              </button>
            ) : pushStatus === 'denied' ? (
              <span style={{ fontSize: '12px', color: '#dc2626', fontWeight: 600 }}>Blocked</span>
            ) : (
              <button
                type="button"
                className="primary-button"
                style={{ padding: '4px 12px', fontSize: '12px' }}
                onClick={async () => {
                  const res = await requestAndRegisterPush(user)
                  onPushStatusChange?.(getPushPermissionStatus())
                  if (res.granted) notify?.('Browser push alerts enabled!')
                  else if (res.error) notify?.(res.error)
                }}
              >
                Enable
              </button>
            )}
          </div>

          {[
            ['email', 'Email Alerts', 'Receive notifications on critical risk detections'],
            ['critical', 'Critical Safety Alerts', 'Instant push notifications for urgent life hazards'],
            ['weekly', 'Weekly Digest', 'Summary of regional grid reliability metrics'],
            ['mfa', 'Two-Factor Authentication', 'Enforce multi-factor verification on sign-in'],
          ].map(([key, title, desc]) => (
            <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--border-line)' }}>
              <div>
                <b style={{ display: 'block', fontSize: '14px' }}>{title}</b>
                <small style={{ color: 'var(--text-muted)', fontSize: '12.5px' }}>{desc}</small>
              </div>
              <input
                type="checkbox"
                checked={toggles[key]}
                onChange={() => toggle(key)}
                style={{ width: '20px', height: '20px', accentColor: 'var(--forest)', cursor: 'pointer' }}
              />
            </div>
          ))}
        </div>
      </aside>
    </div>
  )
}

function CreateModal({
  module,
  role,
  departments = [],
  surveyors = [],
  assets = [],
  initialValues = {},
  authenticatedDepartmentId = '',
  resolvedOrganization = null,
  orgResolveLoading = false,
  orgResolveError = '',
  isAuthLoading = false,
  profileError = '',
  usersLoading = false,
  usersError = null,
  onClose,
  onSave,
}) {
  logDiagnostic('CREATE_MODAL_RENDER', {
    module,
    role,
    surveyorsCount: (surveyors || []).length,
    usersLoading,
    hasUsersError: Boolean(usersError),
    usersErrorMessage: usersError?.message || null,
  })
  const [values, setValues] = useState(() => ({ ...(initialValues || {}) }))
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const departmentOptions = departments.filter(isOrganizationApproved)
  const adminDepartmentField = role === 'super-admin' ? [['departmentId', 'Owning Department']] : []
  const fields = module === 'departments'
    ? [['id', 'Department Code / ID (e.g. ED-005)'], ['name', 'Department Name'], ['region', 'Operational Region'], ['organizationId', 'Parent Organization ID (e.g. ORG-319468)'], ['admin', 'Administrator Name'], ['adminUid', 'Administrator User UID (optional)']]
    : module === 'users'
      ? [['name', 'Full Name'], ['email', 'Official Email'], ['role', 'Assigned Role'], ['department', 'Department']]
      : module === 'infrastructure'
        ? [['id', 'Asset ID (e.g. AST-1001)'], ['name', 'Specification'], ['area', 'Area / Street'], ['type', 'Type (Pole/Transformer/Line)'], ['capacity', 'Voltage Rating'], ['coordinates', 'GPS Coordinates (e.g. 18.5204, 73.8567)'], ...adminDepartmentField]
        : module === 'projects'
          ? [['name', 'Project Title'], ['department', 'Department'], ['lead', 'Lead Engineer'], ['budget', 'Budget (₹)'], ['deadline', 'Target Date'], ...adminDepartmentField]
          : module === 'assignments'
            ? [['name', 'Assignment Title'], ['assetId', 'Target Infrastructure Asset'], ['surveyorUid', 'Assigned Field Surveyor'], ['area', 'Target Area / Feeder'], ['priority', 'Inspection Priority'], ['deadline', 'Due Date'], ['instructions', 'Inspection Instructions']]
            : [['name', 'Title'], ['area', 'Target Area'], ['assignee', 'Assignee'], ['deadline', 'Due Date']]

  const title = ({
    departments: 'Register Electricity Department',
    users: 'Register Platform User',
    infrastructure: 'Add Infrastructure Asset',
    projects: 'Create Modernization Project',
    surveys: 'Dispatch Field Survey',
    assignments: 'Dispatch Field Survey Assignment',
    approvals: 'Submit Approval Request',
  })[module] || 'Create Record'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !isSubmitting && onClose()}>
      <div className="portal-modal" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <div className="eyebrow">NEW ENTRY</div>
            <h2>{title}</h2>
          </div>
          <button className="icon-button" aria-label="Close" onClick={onClose} disabled={isSubmitting}><X size={19} /></button>
        </div>
        <form onSubmit={async (e) => {
          e.preventDefault()
          if (isSubmitting) return
          setIsSubmitting(true)
          setSubmitError('')
          try {
            await onSave(values)
          } catch (err) {
            setSubmitError(err.message || 'Operation failed. Please check inputs and try again.')
          } finally {
            setIsSubmitting(false)
          }
        }}>
          {/* Department Ownership Status Banner for Infrastructure module in Department portal */}
          {module === 'infrastructure' && role === 'department' && (
            <div
              style={{
                marginBottom: '16px',
                padding: '10px 14px',
                borderRadius: '8px',
                background: (isAuthLoading || orgResolveLoading)
                  ? 'rgba(245, 158, 11, 0.08)'
                  : authenticatedDepartmentId
                    ? 'rgba(16, 185, 129, 0.08)'
                    : 'rgba(239, 68, 68, 0.08)',
                border: `1px solid ${
                  (isAuthLoading || orgResolveLoading)
                    ? 'rgba(245, 158, 11, 0.25)'
                    : authenticatedDepartmentId
                      ? 'rgba(16, 185, 129, 0.25)'
                      : 'rgba(239, 68, 68, 0.25)'
                }`,
                fontSize: '13px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontWeight: 600, color: 'var(--text, #f1f5f9)' }}>Owning Department:</span>
                {isAuthLoading || orgResolveLoading ? (
                  <span style={{ color: 'var(--amber, #f59e0b)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Loader2 className="animate-spin" size={14} /> Verifying department identity…
                  </span>
                ) : authenticatedDepartmentId ? (
                  <span style={{ color: 'var(--green, #10b981)', display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
                    <CheckCircle2 size={14} /> {resolvedOrganization?.name ? `${resolvedOrganization.name} (${authenticatedDepartmentId})` : authenticatedDepartmentId}
                  </span>
                ) : (
                  <span style={{ color: 'var(--red, #ef4444)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <ShieldAlert size={14} /> Verification required
                  </span>
                )}
              </div>
              {!isAuthLoading && !orgResolveLoading && !authenticatedDepartmentId && (
                <div style={{ marginTop: '6px', color: 'var(--red, #ef4444)', fontSize: '12px' }}>
                  {orgResolveError || profileError || 'Your signed-in account is not associated with an approved department. Asset registration requires verified department membership.'}
                </div>
              )}
            </div>
          )}
          {submitError && (
            <div style={{ color: 'var(--red, #ef4444)', marginBottom: '14px', fontSize: '13px', fontWeight: 500, padding: '8px 12px', background: 'rgba(239, 68, 68, 0.08)', borderRadius: '6px' }}>
              {submitError}
            </div>
          )}
          <div className="modal-fields">
            {fields.map(([key, label]) => (
              <label className="form-field" key={key}>
                <span>{label}</span>
                {key === 'departmentId' ? (
                  <select required value={values[key] || ''} onChange={(e) => setValues({ ...values, [key]: e.target.value })} disabled={isSubmitting}>
                    <option value="">Select an approved department</option>
                    {departmentOptions.map((department) => (
                      <option key={department.id} value={department.id}>{department.name} ({department.id})</option>
                    ))}
                  </select>
                ) : module === 'assignments' && key === 'assetId' && assets.length > 0 ? (
                  <select
                    required
                    value={values[key] || ''}
                    onChange={(e) => {
                      const sel = assets.find((a) => (a.assetId || a.id) === e.target.value)
                      setValues({
                        ...values,
                        assetId: e.target.value,
                        ...(sel?.area ? { area: sel.area } : {}),
                        ...(sel?.name ? { name: `Inspection · ${sel.name} (${e.target.value})` } : {}),
                      })
                    }}
                    disabled={isSubmitting}
                  >
                    <option value="">Select an infrastructure asset</option>
                    {assets.map((a) => (
                      <option key={a.assetId || a.id} value={a.assetId || a.id}>
                        {a.assetId || a.id} — {a.name || a.type} ({a.area})
                      </option>
                    ))}
                  </select>
                ) : module === 'assignments' && key === 'surveyorUid' ? (
                  <>
                    <select
                      required
                      value={values[key] || ''}
                      onChange={(e) => {
                        const srv = surveyors.find((s) => (s.uid || s.id) === e.target.value)
                        setValues({
                          ...values,
                          surveyorUid: e.target.value,
                          surveyorName: srv?.name || '',
                          assignee: srv?.name || '',
                        })
                      }}
                      disabled={isSubmitting || surveyors.length === 0}
                    >
                      <option value="">
                        {usersError
                          ? `Error: ${usersError.message || 'Permission denied loading field surveyors'}`
                          : usersLoading
                          ? 'Loading field surveyors…'
                          : surveyors.length > 0
                          ? 'Select an active field surveyor'
                          : 'No verified field surveyors available'}
                      </option>
                      {surveyors.map((s) => (
                        <option key={s.uid || s.id} value={s.uid || s.id}>
                          {s.name} ({s.email || s.role || 'Field Surveyor'})
                        </option>
                      ))}
                    </select>
                    {usersError && (
                      <div style={{ marginTop: '6px', color: 'var(--red, #ef4444)', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <AlertTriangle size={12} />
                        {usersError.message || 'Permission denied: Unable to access field surveyor directory.'}
                      </div>
                    )}
                  </>
                ) : module === 'assignments' && key === 'priority' ? (
                  <select
                    value={values[key] || 'Medium'}
                    onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                    disabled={isSubmitting}
                  >
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                ) : module === 'assignments' && key === 'instructions' ? (
                  <input
                    value={values[key] || ''}
                    placeholder="e.g. Verify clearance and transformer ground leakage"
                    onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                    disabled={isSubmitting}
                  />
                ) : key === 'adminUid' ? (
                  <input
                    value={values[key] || ''}
                    placeholder="e.g. Auth UID of Department Admin (optional)"
                    onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                    disabled={isSubmitting}
                  />
                ) : (
                  <input required value={values[key] || ''} onChange={(e) => setValues({ ...values, [key]: e.target.value })} disabled={isSubmitting} />
                )}
              </label>
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={isSubmitting}>Cancel</button>
            <button
              type="submit"
              className="primary-button"
              disabled={
                isSubmitting
                || (module === 'infrastructure' && role === 'department' && (isAuthLoading || orgResolveLoading || !authenticatedDepartmentId))
              }
            >
              {isSubmitting
                ? 'Saving…'
                : module === 'infrastructure' && role === 'department' && (isAuthLoading || orgResolveLoading)
                  ? <><Loader2 className="animate-spin" size={16} /> Verifying Department…</>
                  : module === 'infrastructure' && role === 'department' && !authenticatedDepartmentId
                    ? 'Department Required'
                    : <><Check size={16} /> Save Record</>}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function formatSurveyReportValue(value) {
  if (value === undefined || value === null || value === '') return 'Not recorded'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

function SurveyReportSections({ record }) {
  const street = record.streetDetails || {}
  const utilityAssessment = record.undergroundUtilities || {}
  const utilities = Array.isArray(utilityAssessment.utilitiesIdentified) ? utilityAssessment.utilitiesIdentified : []
  const floodTree = record.soilFloodAssessment || {}
  const photos = Array.isArray(record.photos) ? record.photos : []
  const sections = [
    {
      title: 'Location & Asset Identification',
      fields: [
        ['Survey ID', record.id],
        ['Assignment ID', record.assignmentId],
        ['Asset ID', record.assetId],
        ['Location', record.name || record.area],
        ['Asset Type', record.assetType || record.type],
      ],
    },
    {
      title: 'Street Details',
      fields: [
        ['Street Name', street.name],
        ['Municipal Ward', street.ward],
        ['Road Type', street.roadType],
        ['Road Condition', street.roadCondition || record.roadCondition],
        ['Road Width', street.width],
        ['Traffic', street.traffic],
        ['Footpath', street.footpath],
        ['Overhead Congestion', street.overheadCongestion],
      ],
    },
    {
      title: 'Physical & Mechanical Condition',
      fields: [
        ['Pole Material', record.poleMaterial],
        ['Pole Tilt', record.poleTilt],
        ['Foundation', record.foundation],
        ['Corrosion', record.corrosion],
      ],
    },
    {
      title: 'Electrical Health & Environmental Clearances',
      fields: [
        ['Conductor Type', record.conductorType],
        ['Risk Level', record.risk],
      ],
    },
    {
      title: 'GPS Information',
      fields: [
        ['Coordinates', record.coordinates],
        ['GPS Accuracy', record.gpsAccuracy],
        ['Captured At', record.gpsCapturedAt ? new Date(record.gpsCapturedAt).toLocaleString() : null],
      ],
    },
    {
      title: 'Underground Utility Assessment',
      fields: [
        ['Assessment Location', utilityAssessment.location],
        ['Overall Conflict Risk', utilityAssessment.overallConflictRisk],
        ['Trial Pit Survey', utilityAssessment.trialPitSurveyDone],
        ['GPR Radar', utilityAssessment.gprRadarCompleted],
        ['Recommendation', utilityAssessment.recommendation],
      ],
    },
    {
      title: 'Flood & Tree Records',
      fields: [
        ['Tree Clearance', record.treeClearance || floodTree.treeClearance],
        ['Waterlogging', record.waterlogging],
        ['Soil Type', floodTree.soilType],
        ['Bearing Capacity', floodTree.bearingCapacity],
        ['Soil Resistivity', floodTree.soilResistivity],
        ['Flood Risk', floodTree.floodRiskLevel],
        ['Drainage Adequacy', floodTree.drainageAdequacy],
        ['High Flood Level', floodTree.highFloodLevel],
        ['Transformer Plinth Requirement', floodTree.transformerPlinthReq],
        ['Pole Foundation Advice', floodTree.poleFoundationAdvice],
      ],
    },
    {
      title: 'Field Observations & Safety Concerns',
      fields: [
        ['Observations', record.observations],
        ['Urgent Safety Concern', record.safetyConcernFlag],
      ],
    },
    {
      title: 'Surveyor Submission Details',
      fields: [
        ['Surveyor', record.surveyorName || record.assignee],
        ['Surveyor UID', record.surveyorUid],
        ['Submission Status', record.status],
        ['Submitted Date', record.submittedDate],
        ['Submitted At', record.submittedAt ? new Date(record.submittedAt).toLocaleString() : null],
      ],
    },
  ]

  return (
    <section className="panel" style={{ padding: '20px', marginTop: '16px' }}>
      <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '19px', margin: '0 0 14px', color: 'var(--text-heading)' }}>
        Comprehensive Field Survey Report
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {sections.slice(0, 5).map((section) => (
          <div key={section.title} style={{ borderBottom: '1px solid var(--border-line)', paddingBottom: '12px' }}>
            <h4 style={{ fontSize: '15px', margin: '0 0 8px', color: 'var(--text-main)' }}>{section.title}</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px 14px' }}>
              {section.fields.map(([label, value]) => (
                <div key={label}>
                  <span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '12px' }}>{label}</span>
                  <b style={{ fontSize: '13.5px', overflowWrap: 'anywhere' }}>{formatSurveyReportValue(value)}</b>
                </div>
              ))}
            </div>
          </div>
        ))}

        <div style={{ borderBottom: '1px solid var(--border-line)', paddingBottom: '12px' }}>
          <h4 style={{ fontSize: '15px', margin: '0 0 8px', color: 'var(--text-main)' }}>Photo Evidence</h4>
          {photos.length ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '12px' }}>
              {photos.map((photo, index) => {
                const embeddedUrl = isSafeSurveyPhotoDataUrl(photo.dataUrl) ? photo.dataUrl : ''
                const downloadUrl = typeof photo.downloadURL === 'string' && /^https:\/\//i.test(photo.downloadURL)
                  ? photo.downloadURL
                  : ''
                const imageUrl = embeddedUrl || downloadUrl
                return (
                  <figure key={photo.documentId || photo.storagePath || index} style={{ margin: 0 }}>
                    {imageUrl ? (
                      embeddedUrl ? (
                        <img src={embeddedUrl} alt={photo.caption || photo.filename || `Survey evidence ${index + 1}`} style={{ width: '100%', height: '150px', objectFit: 'cover', borderRadius: '6px' }} />
                      ) : (
                        <a href={downloadUrl} target="_blank" rel="noreferrer" aria-label={`Open photo ${photo.filename || index + 1}`}>
                          <img src={downloadUrl} alt={photo.caption || photo.filename || `Survey evidence ${index + 1}`} style={{ width: '100%', height: '150px', objectFit: 'cover', borderRadius: '6px' }} />
                        </a>
                      )
                    ) : (
                      <div className="detail-note">Photo reference has no saved download URL.</div>
                    )}
                    <figcaption style={{ fontSize: '12px', marginTop: '5px', overflowWrap: 'anywhere' }}>
                      {photo.caption || photo.filename || photo.documentId || 'Survey photograph'}
                    </figcaption>
                  </figure>
                )
              })}
            </div>
          ) : <span style={{ color: 'var(--text-muted)' }}>Not recorded</span>}
        </div>

        {sections.slice(5).map((section) => (
          <div key={section.title} style={{ borderBottom: '1px solid var(--border-line)', paddingBottom: '12px' }}>
            <h4 style={{ fontSize: '15px', margin: '0 0 8px', color: 'var(--text-main)' }}>{section.title}</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px 14px' }}>
              {section.fields.map(([label, value]) => (
                <div key={label}>
                  <span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '12px' }}>{label}</span>
                  <b style={{ fontSize: '13.5px', overflowWrap: 'anywhere' }}>{formatSurveyReportValue(value)}</b>
                </div>
              ))}
            </div>
            {section.title === 'Underground Utility Assessment' && (
              utilities.length ? (
                <div className="table-scroll" style={{ marginTop: '10px' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Utility Type</th>
                        <th>Location</th>
                        <th>Approximate Depth</th>
                        <th>Condition</th>
                        <th>Potential Conflict</th>
                        <th>Field Observations</th>
                        <th>Additional Inspection</th>
                      </tr>
                    </thead>
                    <tbody>
                      {utilities.map((utility, index) => (
                        <tr key={`${utility.type || 'utility'}-${index}`}>
                          <td>{formatSurveyReportValue(utility.type)}</td>
                          <td>{formatSurveyReportValue(utility.location)}</td>
                          <td>{formatSurveyReportValue(utility.depth)}</td>
                          <td>{formatSurveyReportValue(utility.condition)}</td>
                          <td>{formatSurveyReportValue(utility.potentialConflict || utility.mitigation)}</td>
                          <td>{formatSurveyReportValue(utility.observations || utility.fieldObservations)}</td>
                          <td>{formatSurveyReportValue(utility.additionalInspectionRequired)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p style={{ margin: '8px 0 0', color: 'var(--text-muted)' }}>Utility-specific details: Not recorded</p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

function DetailModal({ record, onClose, onStatus, onRoleChange, onUpdateDepartment, departments = [], isSuperAdmin = false, notify }) {
  const [decisionNotes, setDecisionNotes] = useState('')
  const [nextRole, setNextRole] = useState(record.role === 'Applicant' ? 'Engineer' : (record.role || 'Engineer'))
  const [selectedDeptId, setSelectedDeptId] = useState(record.departmentId || '')
  const [orgIdVal, setOrgIdVal] = useState(record.organizationId || '')
  const [adminUidVal, setAdminUidVal] = useState(record.adminUid || '')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [actionError, setActionError] = useState('')
  const canDecide = ['Pending', 'Submitted', 'Under review'].includes(record.status)
  const isDepartmentRecord = Boolean(record.region || record.departmentCode || (record.id && record.id.startsWith('ED-')))

  const reject = async () => {
    if (!decisionNotes.trim()) {
      notify?.('Enter a decision reason before rejecting or requesting revision.')
      return
    }
    setIsSubmitting(true)
    setActionError('')
    try {
      await onStatus('Rejected', decisionNotes)
      onClose()
    } catch (err) {
      setActionError(err.message || 'Unable to reject account decision.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const approve = async () => {
    setIsSubmitting(true)
    setActionError('')
    try {
      await onStatus('Approved', decisionNotes, nextRole, selectedDeptId)
      onClose()
    } catch (err) {
      setActionError(err.message || 'Unable to persist approval.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="portal-modal detail-modal" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <div className="eyebrow">{record.id} · RECORD DETAILS</div>
            <h2>{record.name || record.title}</h2>
          </div>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X size={19} /></button>
        </div>

        <div className="detail-summary">
          {Object.entries(record)
            .filter(([k, val]) => (
              !['id', 'name', 'detail', 'rejectionReason', 'milestones', 'isRealtimeDatabaseUser', 'uid', 'rawRole', 'rawStatus'].includes(k)
              && !(val && typeof val === 'object')
            ))
            .map(([k, val]) => (
              <div key={k}>
                <span>{k.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase())}</span>
                <b>{k === 'status' || k === 'risk' || k === 'priority' ? <StatusPill value={val} /> : String(val)}</b>
              </div>
            ))}
        </div>

        {record.assignmentId && <SurveyReportSections record={record} />}

        {record.detail && (
          <div className="detail-note">
            <b>Engineering Observations & Findings</b>
            <p>{record.detail}</p>
          </div>
        )}

        {record.rejectionReason && (
          <div className="detail-note" style={{ borderLeftColor: '#dc2626' }}>
            <b>Decision Notes & Feedback</b>
            <p>{record.rejectionReason}</p>
          </div>
        )}

        {record.role && (
          <>
            <label className="form-field" style={{ marginTop: '16px' }}>
              <span>Authorized Role Assignment</span>
              <select value={nextRole} onChange={(e) => setNextRole(e.target.value)}>
                {['Department admin', 'Engineer', 'Field surveyor'].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            {isSuperAdmin && ['Department admin', 'Engineer', 'Field surveyor'].includes(nextRole) && (
              <label className="form-field" style={{ marginTop: '12px' }}>
                <span>Assigned Electricity Department</span>
                <select value={selectedDeptId} onChange={(e) => setSelectedDeptId(e.target.value)}>
                  <option value="">Select an approved department</option>
                  {(departments || []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name || d.id} ({d.id}){d.organizationId ? ` · Org: ${d.organizationId}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {isSuperAdmin && isDepartmentRecord && (
          <div style={{ marginTop: '16px', padding: '14px', background: 'rgba(59, 130, 246, 0.05)', border: '1px solid rgba(59, 130, 246, 0.2)', borderRadius: '8px' }}>
            <h4 style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: 600, color: 'var(--text-heading)' }}>
              Super Admin: Organization & Administrator Association
            </h4>
            <p style={{ margin: '0 0 12px', fontSize: '12.5px', color: 'var(--text-muted)' }}>
              Authoritative link between this electricity department and its parent organization. Propagates the organization ID to the assigned department administrator&apos;s trusted profile.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
              <label className="form-field">
                <span style={{ fontSize: '12px', fontWeight: 600 }}>Parent Organization ID</span>
                <input
                  type="text"
                  placeholder="e.g. ORG-319468"
                  value={orgIdVal}
                  onChange={(e) => setOrgIdVal(e.target.value)}
                />
              </label>
              <label className="form-field">
                <span style={{ fontSize: '12px', fontWeight: 600 }}>Assigned Administrator UID</span>
                <input
                  type="text"
                  placeholder="Auth UID of department admin"
                  value={adminUidVal}
                  onChange={(e) => setAdminUidVal(e.target.value)}
                />
              </label>
            </div>
            <button
              type="button"
              className="secondary-button"
              disabled={isSubmitting}
              onClick={async () => {
                if (!orgIdVal.trim()) {
                  notify?.('Enter a valid Parent Organization ID (e.g. ORG-319468).')
                  return
                }
                setIsSubmitting(true)
                try {
                  await onUpdateDepartment?.({
                    organizationId: orgIdVal.trim(),
                    adminUid: adminUidVal.trim() || null,
                  })
                  notify?.(`Department ${record.id} associated with organization ${orgIdVal.trim()} and admin synced.`)
                } catch (err) {
                  setActionError(err.message || 'Failed to update department organization association.')
                } finally {
                  setIsSubmitting(false)
                }
              }}
            >
              Save Organization & Admin Association
            </button>
          </div>
        )}

        {canDecide && (
          <label className="form-field" style={{ marginTop: '16px' }}>
            <span>Review Decision Notes / Remarks</span>
            <textarea rows={2} value={decisionNotes} onChange={(e) => setDecisionNotes(e.target.value)} placeholder="Enter audit review comments..." />
          </label>
        )}

        {actionError && (
          <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginTop: '14px' }}>
            <b>Error:</b> {actionError}
          </div>
        )}

        <div style={{ marginTop: '20px', borderTop: '1px solid var(--border-line)', paddingTop: '16px' }}>
          <h4 style={{ fontFamily: 'var(--serif-font)', fontSize: '16px', color: 'var(--text-heading)', margin: '0 0 10px' }}>
            Attached Documents & Ground Evidence
          </h4>
          <DocumentManagerModule
            isEmbedded={true}
            entityType={record.type ? 'infrastructure' : record.lead ? 'projects' : record.surveyor || record.assignmentId ? 'surveys' : 'general'}
            entityId={record.uid || record.id || record.assetId}
            entityName={record.name || record.title}
            targetUserUid={record.uid || (record.role || record.rawRole || record.email ? (record.uid || record.id) : null)}
            notify={notify}
          />
        </div>

        <div className="modal-actions">
          {record.role && (nextRole !== record.role || (selectedDeptId && selectedDeptId !== record.departmentId)) && (
            <button
              className="secondary-button"
              disabled={isSubmitting}
              onClick={async () => {
                setIsSubmitting(true)
                setActionError('')
                try {
                  await onRoleChange(nextRole, selectedDeptId)
                  onClose()
                } catch (err) {
                  setActionError(err.message || 'Unable to persist role change.')
                } finally {
                  setIsSubmitting(false)
                }
              }}
            >
              {isSubmitting ? 'Saving…' : 'Save Role Change'}
            </button>
          )}
          {canDecide ? (
            <>
              <button className="secondary-button" disabled={isSubmitting} onClick={reject}>
                Reject / Request Revision
              </button>
              <button className="primary-button" disabled={isSubmitting} onClick={approve}>
                <Check size={16} /> {isSubmitting ? 'Approving…' : 'Approve & Activate'}
              </button>
            </>
          ) : (
            <button className="primary-button" onClick={onClose}>Done</button>
          )}
        </div>
      </div>
    </div>
  )
}

export default PortalWorkspace
