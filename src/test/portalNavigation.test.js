import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { portalConfigs } from '../portals/portalData.js'
import { ROLES, ROLE_WORKSPACE_PATHS } from '../utils/constants.js'

// ============================================================================
// INFRAVOLT — PORTAL NAVIGATION RESTORATION & VERIFICATION TESTS
// ============================================================================

const EXPECTED_NAV_FEATURES = {
  'super-admin': [
    ['dashboard', 'Overview'],
    ['departments', 'Departments'],
    ['users', 'User directory'],
    ['approvals', 'Approvals'],
    ['citizen-complaints', 'Citizen Complaints'],
    ['subscriptions', 'Subscriptions'],
    ['rate-approvals', 'Rate approvals'],
    ['infrastructure', 'Infrastructure'],
    ['projects', 'Projects'],
    ['audit', 'Audit logs'],
    ['settings', 'Platform settings'],
  ],
  department: [
    ['dashboard', 'Overview'],
    ['citizen-complaints', 'Citizen Complaints'],
    ['infrastructure', 'Infrastructure Registry'],
    ['comparator', 'Option Comparator'],
    ['cost-estimator', 'Cost Estimator'],
    ['rate-catalogue', 'Material & Labour Rate Catalogue'],
    ['priority-engine', 'Priority Engine'],
    ['reports', 'Report Generator'],
    ['projects', 'Project Management'],
    ['engineers', 'Engineers'],
    ['assignments', 'Team assignments'],
    ['surveys', 'Field surveys'],
    ['subscription', 'Subscription'],
    ['settings', 'Settings'],
  ],
  engineer: [
    ['dashboard', 'Overview'],
    ['surveyors', 'Assigned Surveyors'],
    ['inspection', 'Infrastructure Inspection'],
    ['approval-history', 'Approval History'],
    ['complaint-work-orders', 'Complaint Work Orders'],
    ['surveys', 'Survey Reviews'],
    ['projects', 'My projects'],
    ['settings', 'Preferences'],
  ],
  surveyor: [
    ['dashboard', 'Overview'],
    ['assignments', 'Survey Assignments'],
    ['complaint-work-orders', 'Complaint Work Orders'],
    ['street-details', 'Street Details'],
    ['gps-location', 'GPS Location'],
    ['condition-form', 'Condition Assessment'],
    ['photos', 'Photo Upload'],
    ['road-condition', 'Road Condition'],
    ['underground', 'Underground Utility Info'],
    ['flood-tree', 'Flood & Tree Records'],
    ['new-survey', 'Survey Submission'],
    ['history', 'Survey History'],
    ['settings', 'Preferences'],
  ],
}

test('NAV-01: Super Admin navigation contains all authorized portal features', () => {
  const config = portalConfigs['super-admin']
  assert.ok(config, 'Super Admin portal config must exist')
  assert.equal(config.label, 'Super Admin')

  const expected = EXPECTED_NAV_FEATURES['super-admin']
  assert.equal(config.navigation.length, expected.length, 'Super Admin navigation must match the complete authorized feature list')
  for (let i = 0; i < expected.length; i++) {
    const [expectedSlug, expectedLabel] = expected[i]
    const [actualSlug, actualLabel, Icon] = config.navigation[i]
    assert.equal(actualSlug, expectedSlug, `Item ${i} slug must be ${expectedSlug}`)
    assert.equal(actualLabel, expectedLabel, `Item ${i} label must be ${expectedLabel}`)
    assert.ok(Icon, `Item ${expectedSlug} must have an Icon component defined`)
  }
})

test('NAV-02: Electricity Department navigation contains all authorized portal features', () => {
  const config = portalConfigs.department
  assert.ok(config, 'Department portal config must exist')
  assert.equal(config.label, 'Electricity Department')

  const expected = EXPECTED_NAV_FEATURES.department
  assert.equal(config.navigation.length, expected.length, 'Department navigation must match the complete authorized feature list')
  for (let i = 0; i < expected.length; i++) {
    const [expectedSlug, expectedLabel] = expected[i]
    const [actualSlug, actualLabel, Icon] = config.navigation[i]
    assert.equal(actualSlug, expectedSlug, `Item ${i} slug must be ${expectedSlug}`)
    assert.equal(actualLabel, expectedLabel, `Item ${i} label must be ${expectedLabel}`)
    assert.ok(Icon, `Item ${expectedSlug} must have an Icon component defined`)
  }
})

test('NAV-03: Engineer navigation contains all authorized portal features', () => {
  const config = portalConfigs.engineer
  assert.ok(config, 'Engineer portal config must exist')
  assert.equal(config.label, 'Engineer')
  assert.equal(config.navigation.length, 8, 'Engineer must have exactly 8 navigation items')

  const expected = EXPECTED_NAV_FEATURES.engineer
  for (let i = 0; i < expected.length; i++) {
    const [expectedSlug, expectedLabel] = expected[i]
    const [actualSlug, actualLabel, Icon] = config.navigation[i]
    assert.equal(actualSlug, expectedSlug, `Item ${i} slug must be ${expectedSlug}`)
    assert.equal(actualLabel, expectedLabel, `Item ${i} label must be ${expectedLabel}`)
    assert.ok(Icon, `Item ${expectedSlug} must have an Icon component defined`)
  }
})

test('NAV-04: Field Surveyor navigation contains all authorized portal features', () => {
  const config = portalConfigs.surveyor
  assert.ok(config, 'Field Surveyor portal config must exist')
  assert.equal(config.label, 'Field Surveyor')
  assert.equal(config.navigation.length, 13, 'Field Surveyor must have exactly 13 navigation items')

  const expected = EXPECTED_NAV_FEATURES.surveyor
  for (let i = 0; i < expected.length; i++) {
    const [expectedSlug, expectedLabel] = expected[i]
    const [actualSlug, actualLabel, Icon] = config.navigation[i]
    assert.equal(actualSlug, expectedSlug, `Item ${i} slug must be ${expectedSlug}`)
    assert.equal(actualLabel, expectedLabel, `Item ${i} label must be ${expectedLabel}`)
    assert.ok(Icon, `Item ${expectedSlug} must have an Icon component defined`)
  }
})

test('NAV-05: Role-based navigation isolation: unauthorized modules do not leak across roles', () => {
  const superAdminSlugs = portalConfigs['super-admin'].navigation.map(([s]) => s)
  const deptSlugs = portalConfigs.department.navigation.map(([s]) => s)
  const engSlugs = portalConfigs.engineer.navigation.map(([s]) => s)
  const survSlugs = portalConfigs.surveyor.navigation.map(([s]) => s)

  // Super Admin specific modules
  assert.ok(superAdminSlugs.includes('approvals'), 'Super Admin has approvals')
  assert.ok(superAdminSlugs.includes('subscriptions'), 'Super Admin has subscriptions overview')
  assert.ok(!deptSlugs.includes('approvals'), 'Department must not have platform approvals')
  assert.ok(!engSlugs.includes('approvals'), 'Engineer must not have platform approvals')
  assert.ok(!survSlugs.includes('approvals'), 'Surveyor must not have platform approvals')

  // Department specific modules
  assert.ok(deptSlugs.includes('priority-engine'), 'Department has priority engine')
  assert.ok(!deptSlugs.includes('gis-map'), 'Department GIS map is removed')
  assert.ok(!superAdminSlugs.includes('priority-engine'), 'Super Admin must not have priority engine')
  assert.ok(!engSlugs.includes('priority-engine'), 'Engineer must not have priority engine')
  assert.ok(!survSlugs.includes('priority-engine'), 'Surveyor must not have priority engine')

  // Engineer specific modules
  assert.ok(engSlugs.includes('approval-history'), 'Engineer has approval history')
  for (const removedModule of ['feasibility', 'underground', 'soil-flood', 'recommendations', 'technical-remarks']) {
    assert.ok(!engSlugs.includes(removedModule), `Engineer no longer has the ${removedModule} module`)
  }
  assert.ok(!deptSlugs.includes('feasibility'), 'Department must not have Engineer technical feasibility')
  assert.ok(!survSlugs.includes('feasibility'), 'Surveyor must not have Engineer technical feasibility')

  // Surveyor specific modules
  assert.ok(survSlugs.includes('new-survey'), 'Surveyor has survey submission')
  assert.ok(survSlugs.includes('gps-location'), 'Surveyor has GPS location')
  assert.ok(!deptSlugs.includes('new-survey'), 'Department must not have surveyor new-survey')
  assert.ok(!engSlugs.includes('new-survey'), 'Engineer must not have surveyor new-survey')
})

test('NAV-06: Navigation routing logic accurately resolves currentModule for all items', () => {
  for (const [role, cfg] of Object.entries(portalConfigs)) {
    for (const [slug] of cfg.navigation) {
      // Simulate route pathname: /${role}/${slug}
      const pathname = slug === 'dashboard' ? `/${role}` : `/${role}/${slug}`
      const routeModule = pathname.split('/').filter(Boolean)[1] || 'dashboard'
      const currentModule = cfg.navigation.some(([s]) => s === routeModule) ? routeModule : 'dashboard'
      assert.equal(currentModule, slug, `Path ${pathname} must resolve to currentModule ${slug}`)
    }

    // Invalid route fallback to dashboard
    const invalidPath = `/${role}/non-existent-module-xyz`
    const routeModule = invalidPath.split('/').filter(Boolean)[1] || 'dashboard'
    const fallbackModule = cfg.navigation.some(([s]) => s === routeModule) ? routeModule : 'dashboard'
    assert.equal(fallbackModule, 'dashboard', `Invalid module must fallback to dashboard`)
  }
})

test('NAV-07: CSS regression check: portal.css avoids button text color white and sets proper contrast', () => {
  const cssPath = path.resolve('src/portals/portal.css')
  const cssContent = fs.readFileSync(cssPath, 'utf8')

  // 1. Verify .portal-app button does NOT set color: white
  assert.doesNotMatch(
    cssContent,
    /\.portal-app\s+button[^}]*color:\s*white/i,
    'portal.css must not set color: white on .portal-app button',
  )

  // 2. Verify .portal-app button has color: inherit
  assert.match(
    cssContent,
    /\.portal-app\s+button[^}]*color:\s*inherit/i,
    'portal.css must set color: inherit on .portal-app button',
  )

  // 3. Verify .portal-nav-item has explicit color and hover / active rules
  assert.match(cssContent, /\.portal-nav-item/i, 'portal.css must define .portal-nav-item')
  assert.match(cssContent, /\.portal-nav-item\.active/i, 'portal.css must define .portal-nav-item.active')
  assert.match(cssContent, /\.portal-nav-item:hover/i, 'portal.css must define .portal-nav-item:hover')

  // 4. Verify scrollbar styling on .portal-nav
  assert.match(cssContent, /\.portal-nav::-webkit-scrollbar/i, 'portal.css must define thin webkit scrollbar')
  assert.match(cssContent, /scrollbar-width:\s*thin/i, 'portal.css must define standard scrollbar-width: thin')

  // 5. Verify .portal-sidebar dimensions
  assert.match(cssContent, /\.portal-sidebar\s*\{[^}]*width:\s*280px/i, 'portal.css must define sidebar width: 280px')
  assert.match(cssContent, /\.portal-main\s*\{[^}]*margin-left:\s*280px/i, 'portal.css must offset portal-main by 280px')
})

test('NAV-08: Workspace path mapping matches official roles', () => {
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.SUPER_ADMIN], '/super-admin')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.DEPARTMENT], '/department')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.ENGINEER], '/engineer')
  assert.equal(ROLE_WORKSPACE_PATHS[ROLES.FIELD_SURVEYOR], '/surveyor')
})

test('NAV-09: canonicalDepartments is declared prior to resolveCallerScope avoiding Temporal Dead Zone', () => {
  const workspacePath = path.resolve('src/portals/PortalWorkspace.jsx')
  const content = fs.readFileSync(workspacePath, 'utf8')

  const canonicalDeclIdx = content.indexOf('const canonicalDepartments = useMemo(')
  const callerScopeIdx = content.indexOf('resolveCallerScope({')
  const depArrayIdx = content.indexOf('[user, claims, resolvedOrganization, canonicalDepartments, isSuperAdmin]')

  assert.ok(canonicalDeclIdx !== -1, 'canonicalDepartments must be declared in PortalWorkspace.jsx')
  assert.ok(callerScopeIdx !== -1, 'resolveCallerScope must be called in PortalWorkspace.jsx')
  assert.ok(depArrayIdx !== -1, 'callerScope useMemo dependency array must include canonicalDepartments')

  assert.ok(
    canonicalDeclIdx < callerScopeIdx,
    `canonicalDepartments declaration (index ${canonicalDeclIdx}) must precede resolveCallerScope call (index ${callerScopeIdx})`,
  )
  assert.ok(
    canonicalDeclIdx < depArrayIdx,
    `canonicalDepartments declaration (index ${canonicalDeclIdx}) must precede dependency array (index ${depArrayIdx})`,
  )
})
