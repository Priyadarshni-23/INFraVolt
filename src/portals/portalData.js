import {
  Activity,
  AlertTriangle,
  Building2,
  Cable,
  Camera,
  ClipboardCheck,
  ClipboardList,
  Compass,
  CreditCard,
  FileBarChart,
  FileCheck2,
  FolderKanban,
  Gauge,
  HardHat,
  History,
  Layers3,
  MessageSquareWarning,
  Navigation,
  Network,
  ScrollText,
  Send,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Tags,
  Truck,
  UserRoundCheck,
  Users,
} from 'lucide-react'

export const portalConfigs = {
  'super-admin': {
    label: 'Super Admin',
    roleLabel: 'Platform administrator',
    title: 'Platform overview',
    greeting: 'Welcome back',
    navigation: [
      ['dashboard', 'Overview', Gauge],
      ['departments', 'Departments', Building2],
      ['users', 'User directory', Users],
      ['approvals', 'Approvals', UserRoundCheck],
      ['citizen-complaints', 'Citizen Complaints', MessageSquareWarning],
      ['subscriptions', 'Subscriptions', CreditCard],
      ['rate-approvals', 'Rate approvals', Tags],
      ['infrastructure', 'Infrastructure', Network],
      ['projects', 'Projects', FolderKanban],
      ['audit', 'Audit logs', ScrollText],
      ['settings', 'Platform settings', Settings],
    ],
  },
  department: {
    label: 'Electricity Department',
    roleLabel: 'Department administrator',
    title: 'Department overview',
    greeting: 'Welcome back',
    navigation: [
      ['dashboard', 'Overview', Gauge],
      ['citizen-complaints', 'Citizen Complaints', MessageSquareWarning],
      ['infrastructure', 'Infrastructure Registry', Layers3],
      ['comparator', 'Option Comparator', SlidersHorizontal],
      ['cost-estimator', 'Cost Estimator', Compass],
      ['rate-catalogue', 'Material & Labour Rate Catalogue', Tags],
      ['priority-engine', 'Priority Engine', ShieldAlert],
      ['reports', 'Report Generator', FileBarChart],
      ['projects', 'Project Management', FolderKanban],
      ['engineers', 'Engineers', HardHat],
      ['assignments', 'Team assignments', ClipboardList],
      ['surveys', 'Field surveys', ClipboardCheck],
      ['subscription', 'Subscription', CreditCard],
      ['settings', 'Settings', Settings],
    ],
  },
  engineer: {
    label: 'Engineer',
    roleLabel: 'Electrical engineer',
    title: 'Engineering overview',
    greeting: 'Welcome back',
    navigation: [
      ['dashboard', 'Overview', Gauge],
      ['surveyors', 'Assigned Surveyors', Users],
      ['inspection', 'Infrastructure Inspection', ClipboardCheck],
      ['approval-history', 'Approval History', History],
      ['complaint-work-orders', 'Complaint Work Orders', MessageSquareWarning],
      ['surveys', 'Survey Reviews', FileCheck2],
      ['projects', 'My projects', FolderKanban],
      ['settings', 'Preferences', Settings],
    ],
  },
  surveyor: {
    label: 'Field Surveyor',
    roleLabel: 'Field surveyor',
    title: 'Field operations',
    greeting: 'Welcome back',
    navigation: [
      ['dashboard', 'Overview', Gauge],
      ['assignments', 'Survey Assignments', ClipboardList],
      ['complaint-work-orders', 'Complaint Work Orders', MessageSquareWarning],
      ['street-details', 'Street Details', Building2],
      ['gps-location', 'GPS Location', Navigation],
      ['condition-form', 'Condition Assessment', ClipboardCheck],
      ['photos', 'Photo Upload', Camera],
      ['road-condition', 'Road Condition', Truck],
      ['underground', 'Underground Utility Info', Cable],
      ['flood-tree', 'Flood & Tree Records', AlertTriangle],
      ['new-survey', 'Survey Submission', Send],
      ['history', 'Survey History', Activity],
      ['settings', 'Preferences', Settings],
    ],
  },
}

/**
 * Production business record datasets.
 * Initialized strictly as empty datasets. No sample, demo, or placeholder records.
 * All records originate dynamically from Firebase Realtime Database or authorized user entries.
 */
export const departmentRows = []
export const userRows = []
export const infrastructureRows = []
export const projectRows = []
export const assignmentRows = []
export const surveyRows = []
export const approvalRows = []
export const auditRows = []
export const activityRows = []

/**
 * Engineering modernization archetype options for Option Comparator.
 */
export const solutionRows = [
  { id: 'SOL-01', name: 'Underground Cable Conversion', cost: '₹2.1 Cr / km', feasibility: 'Moderate (72%)', safety: '+92%', reliability: '+88%', maintenance: 'Low (₹28,000/km/yr)', duration: '8–10 months', reduction: '78%', pros: 'Zero overhead hazards, immune to wind and tree strikes, clean urban aesthetics.', cons: 'Higher upfront capital, complex utility coordination, longer fault locating time.' },
  { id: 'SOL-02', name: 'Aerial Bundled Cable (ABC)', cost: '₹84 L / km', feasibility: 'High (94%)', safety: '+74%', reliability: '+69%', maintenance: 'Medium (₹45,000/km/yr)', duration: '3–4 months', reduction: '62%', pros: 'Rapid deployment using existing poles, prevents conductor clashing and accidental touch.', cons: 'Prone to insulation breakdown in heavy pollution, still vulnerable to falling trees.' },
  { id: 'SOL-03', name: 'Covered Conductor System', cost: '₹1.2 Cr / km', feasibility: 'High (88%)', safety: '+81%', reliability: '+76%', maintenance: 'Low (₹36,000/km/yr)', duration: '5–6 months', reduction: '70%', pros: 'Balances cost and performance, handles momentary tree contact without tripping.', cons: 'Requires specialized non-tracking insulators and surge arresters at regular intervals.' },
  { id: 'SOL-04', name: 'Pole Replacement & Mechanical Reinforcement', cost: '₹46 L / km', feasibility: 'High (96%)', safety: '+58%', reliability: '+51%', maintenance: 'Medium (₹52,000/km/yr)', duration: '2–3 months', reduction: '49%', pros: 'Most economical option, strengthens structural integrity and resolves pole leaning immediately.', cons: 'Leaves bare conductors exposed to weather, birds, and vegetation contact.' },
]

export const dashboardData = {
  'super-admin': {
    stats: [],
    headline: 'Infrastructure intelligence across regional electricity networks.',
  },
  department: {
    stats: [],
    headline: 'Electricity network health, risk indicators, and capital planning.',
  },
  engineer: {
    stats: [],
    headline: 'Engineering feasibility, technical reviews, and network safety signoffs.',
  },
  surveyor: {
    stats: [],
    headline: 'Field data collection, GPS verification, and condition reporting.',
  },
}

export const assignedSurveyors = []
export const feasibilityRecords = []
export const undergroundUtilityData = []
export const soilAndFloodData = []
export const technicalRemarksList = []
export const approvalHistoryList = []
export const streetDetailsList = []

export const getModuleRows = () => []
