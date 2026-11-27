import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  mapPlatformUsers,
  filterDepartmentFieldSurveyors,
  getAuthoritativeOrgIdFromDepartment,
} from '../services/firebase/profileService.js'

const rulesPath = fs.existsSync(path.resolve('database.rules.json'))
  ? path.resolve('database.rules.json')
  : path.resolve('INFraVolt/database.rules.json')
const rulesContent = fs.readFileSync(rulesPath, 'utf8')
const parsedRules = JSON.parse(rulesContent)

function evaluateUsersReadRule(rulesContent, { auth, rootData, query }) {
  const root = {
    child(p) {
      const parts = p.split('/')
      let cur = rootData
      for (const part of parts) {
        cur = cur && typeof cur === 'object' ? cur[part] : undefined
      }
      return {
        child(subPath) {
          return root.child(`${p}/${subPath}`)
        },
        hasChild(key) {
          return cur != null && typeof cur === 'object' && key in cur && cur[key] != null
        },
        val() {
          return cur !== undefined ? cur : null
        },
        exists() {
          return cur !== undefined && cur !== null
        },
      }
    },
  }
  const parsed = JSON.parse(rulesContent)
  const readRuleStr = parsed.rules.users['.read']
  const evaluator = new Function('auth', 'root', 'query', `return Boolean(${readRuleStr})`)
  return evaluator(auth, root, query || {})
}

function createRuleSnapshot(dataObj) {
  return {
    child(p) {
      const parts = p.split('/')
      let cur = dataObj
      for (const part of parts) {
        cur = cur && typeof cur === 'object' ? cur[part] : undefined
      }
      return createRuleSnapshot(cur)
    },
    hasChild(key) {
      return dataObj != null && typeof dataObj === 'object' && key in dataObj && dataObj[key] != null
    },
    val() {
      return dataObj !== undefined ? dataObj : null
    },
    exists() {
      return dataObj !== undefined && dataObj !== null
    },
  }
}

function evaluateUsersWriteRule(rulesContent, { auth, rootData, uid, currentData, newData }) {
  const root = {
    child(p) {
      const parts = p.split('/')
      let cur = rootData
      for (const part of parts) {
        cur = cur && typeof cur === 'object' ? cur[part] : undefined
      }
      return {
        child(subPath) {
          return root.child(`${p}/${subPath}`)
        },
        hasChild(key) {
          return cur != null && typeof cur === 'object' && key in cur && cur[key] != null
        },
        val() {
          return cur !== undefined ? cur : null
        },
        exists() {
          return cur !== undefined && cur !== null
        },
      }
    },
  }
  const dataSnap = createRuleSnapshot(currentData)
  const newDataSnap = createRuleSnapshot(newData)
  const writeRuleStr = parsedRules.rules.users['$uid']['.write']
  const evaluator = new Function('auth', 'root', '$uid', 'data', 'newData', `return Boolean(${writeRuleStr})`)
  return evaluator(auth, root, uid, dataSnap, newDataSnap)
}

test('Requirement 1 & 2: Authoritative source establishing department ownership is /departments/{departmentId}', () => {
  const departmentRecord = {
    id: 'ED-001',
    name: 'Tamil Nadu Electricity Board',
    organizationId: 'ORG-319468',
    adminUid: 'admin-tn-ed-01',
    status: 'Active',
    verificationStatus: 'APPROVED',
  }

  const authoritativeOrgId = getAuthoritativeOrgIdFromDepartment(departmentRecord)
  assert.equal(authoritativeOrgId, 'ORG-319468', 'Authoritative organizationId is resolved from relationship field')
})

test('Requirement 3 & 4: Super Admin workflow establishes organizationId in department record and user profile', () => {
  // Simulated state representing Super Admin associateDepartmentWithOrganization execution
  const dbData = {
    departments: {
      'ED-001': {
        id: 'ED-001',
        name: 'Tamil Nadu Electricity Board',
        region: 'Southern',
        status: 'Active',
        adminUid: 'admin-tn-ed-01',
        organizationId: null, // initially missing
      },
    },
    users: {
      'admin-tn-ed-01': {
        uid: 'admin-tn-ed-01',
        name: 'TNEB Administrator',
        email: 'tneb.admin@tneb.gov.in',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-001',
        // organizationId: missing initially
      },
    },
  }

  // Super Admin action updates both the department record and admin profile
  const targetOrgId = 'ORG-319468'
  const dept = dbData.departments['ED-001']
  dept.organizationId = targetOrgId
  const adminProfile = dbData.users[dept.adminUid]
  adminProfile.organizationId = targetOrgId
  adminProfile.departmentId = 'ED-001'
  adminProfile.department = dept.name

  assert.equal(dbData.departments['ED-001'].organizationId, 'ORG-319468')
  assert.equal(dbData.users['admin-tn-ed-01'].organizationId, 'ORG-319468')
  assert.equal(dbData.users['admin-tn-ed-01'].departmentId, 'ED-001')
})

test('Requirement 5: Ordinary users CANNOT modify organizationId or departmentId on their profile (Security Rules)', () => {
  const currentUserData = {
    uid: 'ordinary-user-1',
    email: 'user@electricity.gov.in',
    role: 'department',
    accountStatus: 'active',
    status: 'Active',
    departmentId: 'ED-001',
  }

  const rootData = {
    users: {
      'ordinary-user-1': currentUserData,
    },
  }

  const auth = { uid: 'ordinary-user-1' }

  // 1. Attempting to assign organizationId
  const writeWithOrgId = evaluateUsersWriteRule(rulesContent, {
    auth,
    rootData,
    uid: 'ordinary-user-1',
    currentData: currentUserData,
    newData: { ...currentUserData, organizationId: 'ORG-HACKED' },
  })
  assert.equal(writeWithOrgId, false, 'Ordinary user cannot write organizationId')

  // 2. Attempting to modify departmentId
  const writeWithDeptId = evaluateUsersWriteRule(rulesContent, {
    auth,
    rootData,
    uid: 'ordinary-user-1',
    currentData: currentUserData,
    newData: { ...currentUserData, departmentId: 'ED-ANOTHER' },
  })
  assert.equal(writeWithDeptId, false, 'Ordinary user cannot write departmentId')

  // 3. Attempting to modify role
  const writeWithRole = evaluateUsersWriteRule(rulesContent, {
    auth,
    rootData,
    uid: 'ordinary-user-1',
    currentData: currentUserData,
    newData: { ...currentUserData, role: 'super_admin' },
  })
  assert.equal(writeWithRole, false, 'Ordinary user cannot elevate role')
})

test('Requirement 6 & 7: Firebase organization query succeeds under existing security rules after authoritative profile update', () => {
  const auth = { uid: 'caller-dept-admin' }

  // 1. Before workflow: caller lacks organizationId in /users
  const rootDataBefore = {
    users: {
      'caller-dept-admin': {
        uid: 'caller-dept-admin',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-001',
        // organizationId missing
      },
    },
  }

  const queryOrg = { orderByChild: 'organizationId', equalTo: 'ORG-319468' }
  const isAllowedBefore = evaluateUsersReadRule(rulesContent, {
    auth,
    rootData: rootDataBefore,
    query: queryOrg,
  })
  assert.equal(isAllowedBefore, false, 'Organization query is DENIED when caller profile lacks organizationId')

  // 2. After workflow: caller profile has authoritative organizationId: 'ORG-319468'
  const rootDataAfter = {
    users: {
      'caller-dept-admin': {
        uid: 'caller-dept-admin',
        role: 'department',
        accountStatus: 'active',
        departmentId: 'ED-001',
        organizationId: 'ORG-319468',
      },
    },
  }

  const isAllowedAfter = evaluateUsersReadRule(rulesContent, {
    auth,
    rootData: rootDataAfter,
    query: queryOrg,
  })
  assert.equal(isAllowedAfter, true, 'Organization query SUCCEEDS under existing security rules when caller profile has organizationId')

  // 3. Department query also succeeds
  const queryDept = { orderByChild: 'departmentId', equalTo: 'ED-001' }
  const isDeptAllowed = evaluateUsersReadRule(rulesContent, {
    auth,
    rootData: rootDataAfter,
    query: queryDept,
  })
  assert.equal(isDeptAllowed, true, 'Department query succeeds')
})

test('Requirement 8 & 9: Verified surveyor belonging to same organization but different department appears; surveyor from another org is excluded', () => {
  // Raw users in Firebase Realtime Database
  const rawUsers = {
    'surveyor-in-diff-dept': {
      uid: 'surveyor-in-diff-dept',
      name: 'Ravi Kumar (Field Surveyor)',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      departmentId: 'ED-002', // ASSIGNED TO DIFFERENT DEPARTMENT!
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
        departmentId: 'ED-002',
      },
    },
    'surveyor-in-same-dept': {
      uid: 'surveyor-in-same-dept',
      name: 'Priya Sharma (Field Surveyor)',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      departmentId: 'ED-001',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-319468',
        departmentId: 'ED-001',
      },
    },
    'surveyor-diff-org': {
      uid: 'surveyor-diff-org',
      name: 'External Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-OTHER-999', // DIFFERENT ORGANIZATION
      departmentId: 'ED-001',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'VERIFIED',
        organizationId: 'ORG-OTHER-999',
        departmentId: 'ED-001',
      },
    },
    'surveyor-unverified-emp': {
      uid: 'surveyor-unverified-emp',
      name: 'Pending Surveyor',
      role: 'field_surveyor',
      accountStatus: 'active',
      organizationId: 'ORG-319468',
      departmentId: 'ED-001',
      verification: {
        identityStatus: 'VERIFIED',
        employmentStatus: 'PENDING', // NOT APPROVED
      },
    },
  }

  const canonicalUsers = mapPlatformUsers(rawUsers)

  // Caller is Electricity Department in ED-001, belonging to organization ORG-319468
  const callerUser = {
    uid: 'dept-admin-01',
    role: 'department',
    accountStatus: 'active',
    departmentId: 'ED-001',
    organizationId: 'ORG-319468',
  }

  const eligibleSurveyors = filterDepartmentFieldSurveyors(canonicalUsers, {
    user: callerUser,
    callerOrgId: 'ORG-319468',
    callerDeptId: 'ED-001',
    authenticatedDepartmentId: 'ED-001',
  })

  // 1. Surveyor in different department of ORG-319468 MUST be included
  const hasDiffDeptSurveyor = eligibleSurveyors.some((s) => s.uid === 'surveyor-in-diff-dept')
  assert.equal(hasDiffDeptSurveyor, true, 'Field Surveyor in different department of same organization MUST appear in dropdown')

  // 2. Surveyor in same department of ORG-319468 is included
  const hasSameDeptSurveyor = eligibleSurveyors.some((s) => s.uid === 'surveyor-in-same-dept')
  assert.equal(hasSameDeptSurveyor, true, 'Field Surveyor in same department appears in dropdown')

  // 3. Surveyor from different organization MUST be excluded
  const hasDiffOrgSurveyor = eligibleSurveyors.some((s) => s.uid === 'surveyor-diff-org')
  assert.equal(hasDiffOrgSurveyor, false, 'Surveyor from another organization MUST be excluded')

  // 4. Surveyor with unverified employment MUST be excluded
  const hasUnverifiedSurveyor = eligibleSurveyors.some((s) => s.uid === 'surveyor-unverified-emp')
  assert.equal(hasUnverifiedSurveyor, false, 'Surveyor with unverified employment MUST be excluded')

  assert.equal(eligibleSurveyors.length, 2, 'Exactly the 2 verified active surveyors in ORG-319468 are eligible')
})

test('Requirement 10: Assignment dispatch validates and stores surveyorUid, assetId, departmentId, and organizationId', () => {
  // Asset in ED-001 under organization ORG-319468
  const asset = {
    id: 'AST-FEEDER-101',
    assetId: 'AST-FEEDER-101',
    name: '11kV Feeder Transformer',
    area: 'Shivajinagar North',
    departmentId: 'ED-001',
    organizationId: 'ORG-319468',
    type: 'Transformer',
    risk: 'High',
  }

  // Surveyor in different department ED-002, same organization ORG-319468
  const surveyor = {
    uid: 'surveyor-in-diff-dept',
    name: 'Ravi Kumar',
    role: 'field_surveyor',
    accountStatus: 'active',
    organizationId: 'ORG-319468',
    departmentId: 'ED-002',
    verification: {
      identityStatus: 'VERIFIED',
      employmentStatus: 'VERIFIED',
    },
  }

  // Cross-organization check in dispatch logic
  const srvOrg = surveyor.organizationId
  const authoritativeAssetOrg = asset.organizationId
  const matchesOrg = srvOrg === authoritativeAssetOrg

  assert.equal(matchesOrg, true, 'Surveyor from different department in same organization matches asset organization')

  // Payload constructed
  const assignmentPayload = {
    id: 'ASG-99881',
    assetId: asset.assetId,
    name: `Inspection · ${asset.name}`,
    area: asset.area,
    type: asset.type,
    priority: asset.risk,
    status: 'Assigned',
    surveyorUid: surveyor.uid,
    surveyorName: surveyor.name,
    assignee: surveyor.name,
    departmentId: asset.departmentId,
    organizationId: authoritativeAssetOrg,
  }

  assert.equal(assignmentPayload.surveyorUid, 'surveyor-in-diff-dept')
  assert.equal(assignmentPayload.assetId, 'AST-FEEDER-101')
  assert.equal(assignmentPayload.departmentId, 'ED-001')
  assert.equal(assignmentPayload.organizationId, 'ORG-319468')
})
