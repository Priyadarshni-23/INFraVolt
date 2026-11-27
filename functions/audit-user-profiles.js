const admin = require('firebase-admin')

const PROJECT_ID = 'infra-a5e62'
const DATABASE_URL = 'https://infra-a5e62-default-rtdb.asia-southeast1.firebasedatabase.app'

function normalizedEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function normalizedRole(value) {
  const role = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return ({
    'super-admin': 'super_admin',
    electricity_department: 'department',
    surveyor: 'field_surveyor',
  })[role] || role
}

function normalizedStatus(value) {
  const status = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return status === 'approved' ? 'active' : status
}

function appendGroup(groups, key, item) {
  if (!key) return
  const group = groups.get(key) || []
  group.push(item)
  groups.set(key, group)
}

function buildAuditReport(usersByKey, authUsers, auditedAt = new Date().toISOString()) {
  const authByUid = new Map(authUsers.map((user) => [user.uid, user]))
  const authByEmail = new Map()
  for (const user of authUsers) {
    appendGroup(authByEmail, normalizedEmail(user.email), user)
  }

  const records = Object.entries(usersByKey || {}).map(([key, value]) => {
    const isObject = value !== null && typeof value === 'object' && !Array.isArray(value)
    const profile = isObject ? value : {}
    return {
      key,
      profile,
      profileUid: typeof profile.uid === 'string' ? profile.uid.trim() : '',
      email: normalizedEmail(profile.email),
      role: normalizedRole(profile.role),
      accountStatus: normalizedStatus(profile.accountStatus),
      status: normalizedStatus(profile.status),
      findings: new Set(isObject ? [] : ['malformed_profile']),
    }
  })

  const recordsByIdentity = new Map()
  const recordsByEmail = new Map()
  const recordsByKey = new Map(records.map((record) => [record.key, record]))
  for (const record of records) {
    appendGroup(recordsByIdentity, record.profileUid || record.key, record)
    appendGroup(recordsByEmail, record.email, record)

    if (!record.profileUid) record.findings.add('missing_profile_uid')
    if (record.profileUid && record.profileUid !== record.key) record.findings.add('path_uid_mismatch')
    if (!record.role) record.findings.add('missing_role')
    if (!record.accountStatus && !record.status) record.findings.add('missing_account_status')
    if (
      record.accountStatus
      && record.status
      && record.accountStatus !== record.status
    ) {
      record.findings.add('conflicting_status_fields')
    }
    if (
      !authByUid.has(record.key)
      && (!record.profileUid || !authByUid.has(record.profileUid))
    ) {
      record.findings.add('orphaned_profile')
    }
    if (record.role === 'super_admin') record.findings.add('protected_super_admin_record')
    const matchingAuthUsers = authByEmail.get(record.email) || []
    const identity = record.profileUid || record.key
    if (matchingAuthUsers.some((authUser) => authUser.uid !== identity)) {
      record.findings.add('email_matches_different_auth_uid')
    }
  }

  for (const [uid, matches] of recordsByIdentity) {
    if (matches.length > 1) {
      matches.forEach((record) => record.findings.add('duplicate_profiles_for_uid'))
    }
    const roles = new Set(matches.map((record) => record.role).filter(Boolean))
    const statuses = new Set(
      matches.map((record) => record.accountStatus || record.status).filter(Boolean),
    )
    if (roles.size > 1) {
      matches.forEach((record) => record.findings.add('conflicting_roles_for_uid'))
    }
    if (statuses.size > 1) {
      matches.forEach((record) => record.findings.add('conflicting_statuses_for_uid'))
    }
    const authUser = authByUid.get(uid)
    if (authUser?.email) {
      const authEmail = normalizedEmail(authUser.email)
      matches
        .filter((record) => record.email && record.email !== authEmail)
        .forEach((record) => record.findings.add('profile_email_differs_from_auth'))
    }
  }

  for (const matches of recordsByEmail.values()) {
    const identities = new Set(matches.map((record) => record.profileUid || record.key))
    if (matches.length > 1 && identities.size > 1) {
      matches.forEach((record) => record.findings.add('duplicate_email_across_profile_uids'))
    }
  }

  const duplicateAuthEmails = [...authByEmail.entries()]
    .filter(([, users]) => users.length > 1)
    .map(([email, users]) => ({
      email,
      uids: users.map((user) => user.uid).sort(),
    }))

  const profileFindings = records
    .filter((record) => record.findings.size > 0)
    .map((record) => ({
      path: `users/${record.key}`,
      profileUid: record.profileUid || null,
      email: record.email || null,
      role: record.profile.role || null,
      accountStatus: record.profile.accountStatus || null,
      status: record.profile.status || null,
      authUserExistsForPathUid: authByUid.has(record.key),
      authUserExistsForProfileUid: Boolean(record.profileUid && authByUid.has(record.profileUid)),
      findings: [...record.findings].sort(),
    }))

  const authMappings = authUsers
    .map((user) => {
      const pathRecord = recordsByKey.get(user.uid)
      const canonical = pathRecord?.profileUid === user.uid ? pathRecord : null
      const relatedRecords = records.filter((record) => record.profileUid === user.uid)
      return {
        uid: user.uid,
        email: user.email || null,
        canonicalPath: canonical ? `users/${user.uid}` : null,
        canonicalRole: canonical?.profile.role || null,
        canonicalAccountStatus: canonical?.profile.accountStatus || canonical?.profile.status || null,
        pathCandidateNeedsReview: Boolean(pathRecord && !canonical),
        noncanonicalPaths: relatedRecords
          .filter((record) => record.key !== user.uid)
          .map((record) => `users/${record.key}`)
          .sort(),
      }
    })
    .sort((a, b) => a.uid.localeCompare(b.uid))

  const missingCanonicalProfiles = authMappings.filter((mapping) => !mapping.canonicalPath)
  const orphanedProfiles = profileFindings.filter((record) => record.findings.includes('orphaned_profile'))
  const duplicateProfiles = profileFindings.filter((record) =>
    record.findings.includes('duplicate_profiles_for_uid'))
  const uidMismatches = profileFindings.filter((record) =>
    record.findings.includes('path_uid_mismatch'))
  const roleConflicts = profileFindings.filter((record) =>
    record.findings.includes('conflicting_roles_for_uid'))
  const statusConflicts = profileFindings.filter((record) =>
    record.findings.includes('conflicting_statuses_for_uid')
    || record.findings.includes('conflicting_status_fields'))
  const duplicateProfileEmails = [...recordsByEmail.entries()]
    .filter(([, matches]) => matches.length > 1)
    .map(([email, matches]) => ({
      email,
      records: matches.map((record) => ({
        path: `users/${record.key}`,
        uid: record.profileUid || null,
      })),
    }))

  return {
    projectId: PROJECT_ID,
    auditedAt,
    authUserCount: authUsers.length,
    databaseProfileCount: records.length,
    duplicateAuthEmails,
    duplicateProfileEmails,
    duplicateProfiles,
    uidMismatches,
    orphanedProfiles,
    missingCanonicalProfiles,
    roleConflicts,
    statusConflicts,
    profileFindings,
    authMappings,
  }
}

function renderAuditReport(report) {
  const lines = [
    'INFraVolt Firebase User Audit (READ ONLY)',
    `Project: ${report.projectId}`,
    `Audited at (UTC): ${report.auditedAt}`,
    `Firebase Authentication users: ${report.authUserCount}`,
    `Realtime Database /users records: ${report.databaseProfileCount}`,
    '',
    'Identity and consistency summary:',
    `- Auth users missing a canonical profile: ${report.missingCanonicalProfiles.length}`,
    `- Duplicate profile groups/records: ${report.duplicateProfiles.length}`,
    `- UID/path mismatches: ${report.uidMismatches.length}`,
    `- Orphaned profile records: ${report.orphanedProfiles.length}`,
    `- Duplicate Auth email groups: ${report.duplicateAuthEmails.length}`,
    `- Duplicate Realtime Database email groups: ${report.duplicateProfileEmails.length}`,
    `- Conflicting role records: ${report.roleConflicts.length}`,
    `- Conflicting status records: ${report.statusConflicts.length}`,
    '',
    'Canonical profile rule:',
    'A profile is canonical only when users/{authUid} exists and its profile.uid exactly equals that Auth UID.',
    'Email matches alone are not used to establish identity or justify merging.',
    '',
    'Auth UID to profile mapping:',
  ]

  if (!report.authMappings.length) lines.push('- No Auth users returned.')
  for (const mapping of report.authMappings) {
    const identity = `- UID ${mapping.uid} | email ${mapping.email || '(none)'}`
    if (mapping.canonicalPath) {
      lines.push(
        `${identity} | canonical ${mapping.canonicalPath} | role ${mapping.canonicalRole || '(missing)'} | status ${mapping.canonicalAccountStatus || '(missing)'}`,
      )
    } else {
      lines.push(`${identity} | canonical profile: NONE`)
    }
    if (mapping.pathCandidateNeedsReview) {
      lines.push('  - A record exists at the UID path but its profile.uid does not match; manual review.')
    }
    for (const path of mapping.noncanonicalPaths) {
      lines.push(`  - Noncanonical same-UID record: ${path}; manual review.`)
    }
  }

  lines.push('', 'Duplicate email groups (review only; not proof of shared identity):')
  if (!report.duplicateAuthEmails.length && !report.duplicateProfileEmails.length) {
    lines.push('- None detected.')
  }
  for (const group of report.duplicateAuthEmails) {
    lines.push(`- Auth email ${group.email}: UIDs ${group.uids.join(', ')}`)
  }
  for (const group of report.duplicateProfileEmails) {
    lines.push(`- Profile email ${group.email}:`)
    for (const record of group.records) {
      lines.push(`  - ${record.path} | profile UID ${record.uid || '(missing)'}`)
    }
  }

  lines.push('', 'Profiles requiring review:')
  if (!report.profileFindings.length) lines.push('- No record-level findings detected.')
  for (const record of report.profileFindings) {
    lines.push(
      `- ${record.path} | profile UID ${record.profileUid || '(missing)'} | email ${record.email || '(missing)'} | role ${record.role || '(missing)'} | accountStatus ${record.accountStatus || '(missing)'} | status ${record.status || '(missing)'}`,
    )
    lines.push(`  - Findings: ${record.findings.join(', ')}`)
  }

  lines.push(
    '',
    'Recommended actions:',
    '- Treat every finding as an audit candidate, not an automatic merge/delete instruction.',
    '- Only records with the same verified Auth UID can be considered for a merge; resolve role/status conflicts manually.',
    '- Keep records with different UIDs, email-only matches, orphaned identities, or Super Admin roles under manual review.',
    '- This script performs no merge, update, approval, rejection, suspension, or deletion.',
    '',
    'The report contains user identifiers and email addresses. Store and share it securely.',
  )
  return lines.join('\n')
}

async function fetchAllAuthUsers(auth) {
  const users = []
  let pageToken
  do {
    const page = await auth.listUsers(1000, pageToken)
    users.push(...page.users)
    pageToken = page.pageToken
  } while (pageToken)
  return users
}

async function runAudit() {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('GOOGLE_APPLICATION_CREDENTIALS is not set in this CMD session.')
  }

  const app = admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    projectId: PROJECT_ID,
    databaseURL: DATABASE_URL,
  })

  try {
    const [snapshot, authUsers] = await Promise.all([
      admin.database(app).ref('users').get(),
      fetchAllAuthUsers(admin.auth(app)),
    ])
    const report = buildAuditReport(snapshot.val() || {}, authUsers)
    process.stdout.write(`${renderAuditReport(report)}\n`)
  } finally {
    await app.delete()
  }
}

if (require.main === module) {
  runAudit().catch((error) => {
    const errorCode = typeof error.code === 'string' ? error.code : 'unknown'
    console.error(`Audit failed (${errorCode}). No Firebase records were changed.`)
    console.error('Check that the configured service account can read Realtime Database and list Auth users for infra-a5e62.')
    process.exitCode = 1
  })
}

module.exports = { buildAuditReport, renderAuditReport }
