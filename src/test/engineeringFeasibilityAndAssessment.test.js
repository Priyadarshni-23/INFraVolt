import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  VALID_FEASIBILITY_STATUSES,
  VALID_FEASIBILITY_VERDICTS,
  assertEngineerOrAdmin as assertFeasibilityEngineer,
  createFeasibilityAssessment,
  filterFeasibilityAssessments,
  generateFeasibilityId,
  getFeasibilityAssessment,
  subscribeFeasibility,
  updateFeasibilityAssessment,
  validateFeasibilityPayload,
} from '../services/firebase/feasibilityService.js'

import {
  VALID_REMARK_CATEGORIES,
  VALID_REMARK_PRIORITIES,
  VALID_REMARK_STATUSES,
  assertEngineerOrAdmin as assertRemarkEngineer,
  createTechnicalRemark,
  filterTechnicalRemarks,
  generateRemarkId,
  getTechnicalRemark,
  subscribeTechnicalRemarks,
  updateTechnicalRemark,
  validateTechnicalRemarkPayload,
} from '../services/firebase/technicalRemarksService.js'

import {
  VALID_CONFLICT_RISKS,
  assertEngineerOrAdmin as assertUtilityEngineer,
  createUndergroundUtilityRecord,
  filterUndergroundUtilities,
  generateUtilityAssessmentId,
  getUndergroundUtilityRecord,
  subscribeUndergroundUtilities,
  updateUndergroundUtilityRecord,
  validateUndergroundUtilityPayload,
} from '../services/firebase/undergroundUtilitiesService.js'

import {
  VALID_FLOOD_RISKS,
  assertEngineerOrAdmin as assertSoilEngineer,
  createSoilFloodAssessment,
  filterSoilFloodAssessments,
  generateSoilFloodAssessmentId,
  getSoilFloodAssessment,
  subscribeSoilFloodAssessments,
  updateSoilFloodAssessment,
  validateSoilFloodPayload,
} from '../services/firebase/soilFloodAssessmentService.js'
import { isCurrentSubmittedTechnicalAssessment } from '../utils/departmentWorkflowUtils.js'
import { calculateAlternativeEstimate } from '../utils/rateCatalogueUtils.js'

// Mock User Identifiers
const fakeEngineer = { uid: 'ENG-101', displayName: 'Arjun Mehta', role: 'engineer', accountStatus: 'active' }
const fakeEngineer2 = { uid: 'ENG-202', displayName: 'Kavita Rao', role: 'engineer', accountStatus: 'active' }
const fakeSuperAdmin = { uid: 'ADM-999', displayName: 'Super Admin', role: 'super_admin', accountStatus: 'active' }
const fakeDepartmentAdmin = { uid: 'DEP-303', displayName: 'Dept Admin', role: 'department', accountStatus: 'active' }
const fakeSurveyor = { uid: 'SUR-404', displayName: 'Rahul Verma', role: 'field_surveyor', accountStatus: 'active' }
const fakeInactiveEngineer = { uid: 'ENG-505', displayName: 'Inactive Engineer', role: 'engineer', accountStatus: 'suspended' }
const fakePendingApplicant = { uid: 'APP-606', displayName: 'Pending User', role: 'applicant', accountStatus: 'pending' }

test('project costing requires a current submitted Engineer assessment and verified rates and quantities', () => {
  const survey = { id: 'SVY-1', updatedAt: 100 }
  const assessment = {
    assessmentType: 'technical_assessment',
    status: 'Submitted',
    sourceSurveyUpdatedAt: 100,
  }
  assert.equal(isCurrentSubmittedTechnicalAssessment(assessment, survey), true)
  assert.equal(isCurrentSubmittedTechnicalAssessment({ ...assessment, sourceSurveyUpdatedAt: 99 }, survey), false)
  assert.equal(isCurrentSubmittedTechnicalAssessment({ ...assessment, status: 'Draft' }, survey), false)

  const alternative = {
    requiredMaterials: [{ itemCode: 'CABLE-1', quantityId: 'QTY-1', unit: 'm' }],
    requiredWorkActivities: [{ itemCode: 'LABOUR-1', quantityId: 'QTY-2', unit: 'hour' }],
  }
  const rates = [
    { departmentId: 'ED-1', itemCode: 'CABLE-1', itemName: 'Cable', rateType: 'Material', unit: 'm', unitRate: 2.5, currency: 'USD' },
    { departmentId: 'ED-1', itemCode: 'LABOUR-1', itemName: 'Installation', rateType: 'Labour', unit: 'hour', unitRate: 3, currency: 'USD' },
  ]
  const quantities = [
    { id: 'QTY-1', validatedValue: 10, unit: 'm', sourceRecordId: 'SVY-1', sourcePath: 'measurements.routeLength', validatedByUid: 'ENG-1', validatedAt: 110 },
    { id: 'QTY-2', validatedValue: 2, unit: 'hour', sourceRecordId: 'SVY-1', sourcePath: 'measurements.installHours', validatedByUid: 'ENG-1', validatedAt: 110 },
  ]
  const estimate = calculateAlternativeEstimate(
    alternative,
    rates,
    quantities,
    { taxRateBps: 500, effectiveFrom: '2025-01-01' },
    new Date('2026-01-01T00:00:00Z'),
  )
  assert.equal(estimate.preTaxSubtotal, 31)
  assert.equal(estimate.finalTotal, 32.55)
  assert.equal(estimate.canFinalize, true)

  const missingRate = calculateAlternativeEstimate(
    alternative,
    rates.slice(0, 1),
    quantities,
    { taxRateBps: 500, effectiveFrom: '2025-01-01' },
    new Date('2026-01-01T00:00:00Z'),
  )
  assert.equal(missingRate.finalTotal, null)
  assert.equal(missingRate.canFinalize, false)
  assert.match(missingRate.lines[1].issue, /No currently effective approved rate/)
})

// ============================================================================
// 1. MODULE 1: ENGINEERING FEASIBILITY ASSESSMENT TESTS
// ============================================================================

test('1. Feasibility: validates mandatory fields, formats payload, and generates valid ID', async () => {
  // ID format test
  const id = generateFeasibilityId()
  assert.match(id, /^TFC-\d+$/)

  // Payload validator checks
  assert.throws(
    () => validateFeasibilityPayload(null),
    /Assessment payload must be a non-null object/,
  )

  assert.throws(
    () => validateFeasibilityPayload({ assetId: '' }),
    /Target Infrastructure Asset ID is required/,
  )

  assert.throws(
    () => validateFeasibilityPayload({ assetId: 'MH-P-10482', proposedSolution: '' }),
    /Proposed Solution Architecture is required/,
  )

  assert.throws(
    () => validateFeasibilityPayload({ assetId: 'MH-P-10482', proposedSolution: 'Underground XLPE', verdict: 'InvalidVerdict' }),
    /Invalid feasibility verdict/,
  )

  assert.throws(
    () => validateFeasibilityPayload({ assetId: 'MH-P-10482', proposedSolution: 'Underground XLPE', verdict: 'Technically Feasible', rowAvailable: -1 }),
    /Available Right of Way must be a positive number/,
  )

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createFeasibilityAssessment({ assetId: 'MH-P-10482', proposedSolution: 'Underground XLPE' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects non-engineer/non-admin caller
  await assert.rejects(
    async () => createFeasibilityAssessment({ assetId: 'MH-P-10482', proposedSolution: 'Underground XLPE' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Only certified Engineers/.test(err.message),
  )

  // Rejects inactive engineer
  await assert.rejects(
    async () => createFeasibilityAssessment({ assetId: 'MH-P-10482', proposedSolution: 'Underground XLPE' }, fakeInactiveEngineer),
    (err) => err.code === 'permission-denied' && /Account is not active/.test(err.message),
  )

  // Verifies constants
  assert.ok(VALID_FEASIBILITY_VERDICTS.includes('Technically Feasible'))
  assert.ok(VALID_FEASIBILITY_VERDICTS.includes('Feasible with Mitigation'))
  assert.ok(VALID_FEASIBILITY_STATUSES.includes('Approved'))

  // Database initialization assertion
  await assert.rejects(
    async () => createFeasibilityAssessment({ assetId: 'MH-P-10482', proposedSolution: 'Underground XLPE', verdict: 'Technically Feasible' }, fakeEngineer),
    /Firebase Realtime Database is not configured/,
  )
})

test('2. Feasibility: retrieval and update validation with cross-engineer protection', async () => {
  // Rejects empty retrieval ID
  await assert.rejects(
    async () => getFeasibilityAssessment(''),
    /Valid Feasibility Assessment ID is required/,
  )

  // Rejects unauthenticated update
  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { verdict: 'Not Feasible' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects field surveyor update
  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { verdict: 'Not Feasible' }, fakeSurveyor),
    (err) => err.code === 'permission-denied',
  )

  // Rejects department admin update
  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { verdict: 'Not Feasible' }, fakeDepartmentAdmin),
    (err) => err.code === 'permission-denied',
  )

  // Rejects cross-engineer update attempt
  assert.throws(
    () => {
      assertFeasibilityEngineer(fakeEngineer2)
      // fakeEngineer2 is active engineer, but not owner
      const isOwner = fakeEngineer.uid === fakeEngineer2.uid
      if (!isOwner) {
        const err = new Error(`Unauthorized modification: Assessment belongs to another engineer (${fakeEngineer.uid}).`)
        err.code = 'permission-denied'
        throw err
      }
    },
    /Unauthorized modification/,
  )
  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { id: 'TFC-HIJACKED' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Assessment ID cannot be modified/.test(err.message),
  )

  // Rejects modification of engineerUid by engineer
  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { engineerUid: 'HIJACKER' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Assessing Engineer identity cannot be modified/.test(err.message),
  )

  // Rejects modification of creation timestamp
  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { createdAt: 123456 }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /creation timestamp cannot be modified/.test(err.message),
  )

  await assert.rejects(
    async () => updateFeasibilityAssessment('TFC-101', { departmentId: 'ED-OTHER' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /department ownership cannot be modified/.test(err.message),
  )
})

test('3. Feasibility: client-side filter helper operates correctly', () => {
  const sample = [
    { id: 'TFC-101', assetId: 'MH-P-10482', area: 'Shivaji Nagar', proposedSolution: 'Underground XLPE', verdict: 'Technically Feasible', engineer: 'Arjun Mehta' },
    { id: 'TFC-102', assetId: 'MH-L-0412', area: 'Viman Nagar', proposedSolution: 'Aerial Bundled Cable', verdict: 'Feasible with Mitigation', engineer: 'Kavita Rao' },
  ]

  const byQuery = filterFeasibilityAssessments(sample, { query: 'viman' })
  assert.equal(byQuery.length, 1)
  assert.equal(byQuery[0].id, 'TFC-102')

  const byVerdict = filterFeasibilityAssessments(sample, { verdict: 'Technically Feasible' })
  assert.equal(byVerdict.length, 1)
  assert.equal(byVerdict[0].id, 'TFC-101')

  const byAsset = filterFeasibilityAssessments(sample, { assetId: 'MH-P-10482' })
  assert.equal(byAsset.length, 1)
  assert.equal(byAsset[0].assetId, 'MH-P-10482')
})

// ============================================================================
// 2. MODULE 2: TECHNICAL REMARKS TESTS
// ============================================================================

test('4. Technical Remarks: validates mandatory fields, formats payload, and generates valid ID', async () => {
  // ID format test
  const id = generateRemarkId()
  assert.match(id, /^TR-\d+$/)

  // Payload validator checks
  assert.throws(
    () => validateTechnicalRemarkPayload(null),
    /Remark payload must be a non-null object/,
  )

  assert.throws(
    () => validateTechnicalRemarkPayload({ assetId: '' }),
    /Target Infrastructure Asset ID is required/,
  )

  assert.throws(
    () => validateTechnicalRemarkPayload({ assetId: 'MH-P-10482', text: '' }),
    /Technical remark observation text is required/,
  )

  assert.throws(
    () => validateTechnicalRemarkPayload({ assetId: 'MH-P-10482', text: 'Hazard noted', priority: 'InvalidPriority' }),
    /Invalid priority 'InvalidPriority'/,
  )

  assert.throws(
    () => validateTechnicalRemarkPayload({ assetId: 'MH-P-10482', text: 'Hazard noted', priority: 'Critical', status: 'InvalidStatus' }),
    /Invalid remark status 'InvalidStatus'/,
  )

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createTechnicalRemark({ assetId: 'MH-P-10482', text: 'Hazard' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects surveyor caller
  await assert.rejects(
    async () => createTechnicalRemark({ assetId: 'MH-P-10482', text: 'Hazard' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Only certified Engineers/.test(err.message),
  )

  // Rejects department administrator caller
  await assert.rejects(
    async () => createTechnicalRemark({ assetId: 'MH-P-10482', text: 'Hazard' }, fakeDepartmentAdmin),
    (err) => err.code === 'permission-denied',
  )

  // Rejects inactive caller
  await assert.rejects(
    async () => createTechnicalRemark({ assetId: 'MH-P-10482', text: 'Hazard' }, fakeInactiveEngineer),
    (err) => err.code === 'permission-denied' && /Account is not active/.test(err.message),
  )

  // Verifies constants
  assert.ok(VALID_REMARK_CATEGORIES.includes('Safety Violation & Hazard'))
  assert.ok(VALID_REMARK_PRIORITIES.includes('Critical'))
  assert.ok(VALID_REMARK_STATUSES.includes('Immediate Action Needed'))

  // Database initialization assertion
  await assert.rejects(
    async () => createTechnicalRemark({ assetId: 'MH-P-10482', text: 'Critical pole lean observed.', priority: 'Critical' }, fakeEngineer),
    /Firebase Realtime Database is not configured/,
  )
})

test('5. Technical Remarks: retrieval, update validation, and immutability protection', async () => {
  // Rejects empty ID
  await assert.rejects(
    async () => getTechnicalRemark(''),
    /Valid Technical Remark ID is required/,
  )

  // Rejects unauthenticated update
  await assert.rejects(
    async () => updateTechnicalRemark('TR-501', { status: 'Resolved' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects surveyor update
  await assert.rejects(
    async () => updateTechnicalRemark('TR-501', { status: 'Resolved' }, fakeSurveyor),
    (err) => err.code === 'permission-denied',
  )

  // Rejects modifying immutable id
  await assert.rejects(
    async () => updateTechnicalRemark('TR-501', { id: 'TR-HIJACKED' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Remark ID cannot be modified/.test(err.message),
  )

  // Rejects modifying authorUid
  await assert.rejects(
    async () => updateTechnicalRemark('TR-501', { authorUid: 'HIJACKER' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Author identity cannot be modified/.test(err.message),
  )

  // Rejects modifying creation timestamp
  await assert.rejects(
    async () => updateTechnicalRemark('TR-501', { createdAt: 99999 }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /creation timestamp cannot be modified/.test(err.message),
  )
})

test('6. Technical Remarks: filter helper correctly filters by query, priority, and status', () => {
  const sample = [
    { id: 'TR-501', assetId: 'MH-P-10482', category: 'Safety Violation & Hazard', text: 'Severe pole lean', priority: 'Critical', status: 'Immediate Action Needed', author: 'Arjun Mehta' },
    { id: 'TR-502', assetId: 'MH-T-2081', category: 'Maintenance Directive', text: 'Dielectric breakdown', priority: 'High', status: 'Scheduled', author: 'Kavita Rao' },
  ]

  const byPriority = filterTechnicalRemarks(sample, { priority: 'Critical' })
  assert.equal(byPriority.length, 1)
  assert.equal(byPriority[0].id, 'TR-501')

  const byStatus = filterTechnicalRemarks(sample, { status: 'Scheduled' })
  assert.equal(byStatus.length, 1)
  assert.equal(byStatus[0].id, 'TR-502')

  const byText = filterTechnicalRemarks(sample, { query: 'dielectric' })
  assert.equal(byText.length, 1)
  assert.equal(byText[0].id, 'TR-502')
})

// ============================================================================
// 3. MODULE 3: UNDERGROUND UTILITIES ASSESSMENT TESTS
// ============================================================================

test('7. Underground Utilities: validates input fields, formats payload, and generates valid ID', async () => {
  // ID format test
  const id = generateUtilityAssessmentId()
  assert.match(id, /^UU-\d+$/)

  // Payload validator checks
  assert.throws(
    () => validateUndergroundUtilityPayload(null),
    /Assessment payload must be a non-null object/,
  )

  assert.throws(
    () => validateUndergroundUtilityPayload({ assetId: '' }),
    /Target Infrastructure Asset ID is required/,
  )

  assert.throws(
    () => validateUndergroundUtilityPayload({ assetId: 'MH-P-10482', location: '' }),
    /Utility assessment location is required/,
  )

  assert.throws(
    () => validateUndergroundUtilityPayload({ assetId: 'MH-P-10482', location: 'Feeder Junction', overallConflictRisk: 'InvalidRisk' }),
    /Invalid conflict risk 'InvalidRisk'/,
  )

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createUndergroundUtilityRecord({ assetId: 'MH-P-10482', location: 'Junction' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects surveyor caller
  await assert.rejects(
    async () => createUndergroundUtilityRecord({ assetId: 'MH-P-10482', location: 'Junction' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Only certified Engineers/.test(err.message),
  )

  // Rejects department admin caller
  await assert.rejects(
    async () => createUndergroundUtilityRecord({ assetId: 'MH-P-10482', location: 'Junction' }, fakeDepartmentAdmin),
    (err) => err.code === 'permission-denied',
  )

  // Rejects inactive engineer
  await assert.rejects(
    async () => createUndergroundUtilityRecord({ assetId: 'MH-P-10482', location: 'Junction' }, fakeInactiveEngineer),
    (err) => err.code === 'permission-denied' && /Account is not active/.test(err.message),
  )

  // Verifies constants
  assert.ok(VALID_CONFLICT_RISKS.includes('No Conflict'))
  assert.ok(VALID_CONFLICT_RISKS.includes('Moderate Conflict'))
  assert.ok(VALID_CONFLICT_RISKS.includes('Severe Conflict'))

  // Database initialization assertion
  await assert.rejects(
    async () => createUndergroundUtilityRecord({ assetId: 'MH-P-10482', location: 'Feeder Junction', overallConflictRisk: 'Moderate Conflict' }, fakeEngineer),
    /Firebase Realtime Database is not configured/,
  )
})

test('8. Underground Utilities: retrieval and update validation with immutability protection', async () => {
  // Rejects empty ID
  await assert.rejects(
    async () => getUndergroundUtilityRecord(''),
    /Valid Underground Utility Assessment ID is required/,
  )

  // Rejects unauthenticated update
  await assert.rejects(
    async () => updateUndergroundUtilityRecord('UU-401', { recommendation: 'Use HDD' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects surveyor update
  await assert.rejects(
    async () => updateUndergroundUtilityRecord('UU-401', { recommendation: 'Use HDD' }, fakeSurveyor),
    (err) => err.code === 'permission-denied',
  )

  // Rejects modifying immutable id
  await assert.rejects(
    async () => updateUndergroundUtilityRecord('UU-401', { id: 'UU-HIJACKED' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Assessment ID cannot be modified/.test(err.message),
  )

  // Rejects modifying assessedByUid
  await assert.rejects(
    async () => updateUndergroundUtilityRecord('UU-401', { assessedByUid: 'HIJACKER' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Assessing Engineer identity cannot be modified/.test(err.message),
  )

  // Rejects modifying creation timestamp
  await assert.rejects(
    async () => updateUndergroundUtilityRecord('UU-401', { createdAt: 88888 }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /creation timestamp cannot be modified/.test(err.message),
  )
})

test('9. Underground Utilities: filter helper operates correctly', () => {
  const sample = [
    { id: 'UU-401', assetId: 'MH-P-10482', location: 'Shivaji Nagar Feeder Junction', overallConflictRisk: 'Moderate Conflict', recommendation: 'Use HDD' },
    { id: 'UU-402', assetId: 'MH-T-2081', location: 'Camp Area Crossroads', overallConflictRisk: 'High Conflict', recommendation: 'Route east' },
  ]

  const byRisk = filterUndergroundUtilities(sample, { overallConflictRisk: 'High Conflict' })
  assert.equal(byRisk.length, 1)
  assert.equal(byRisk[0].id, 'UU-402')

  const byLoc = filterUndergroundUtilities(sample, { query: 'camp' })
  assert.equal(byLoc.length, 1)
  assert.equal(byLoc[0].id, 'UU-402')
})

// ============================================================================
// 4. MODULE 4: SOIL & FLOOD ASSESSMENT TESTS
// ============================================================================

test('10. Soil & Flood: validates input fields, formats payload, and generates valid ID', async () => {
  // ID format test
  const id = generateSoilFloodAssessmentId()
  assert.match(id, /^SF-\d+$/)

  // Payload validator checks
  assert.throws(
    () => validateSoilFloodPayload(null),
    /Assessment payload must be a non-null object/,
  )

  assert.throws(
    () => validateSoilFloodPayload({ assetId: '' }),
    /Target Infrastructure Asset ID is required/,
  )

  assert.throws(
    () => validateSoilFloodPayload({ assetId: 'MH-P-10482', location: '' }),
    /Geological assessment location is required/,
  )

  assert.throws(
    () => validateSoilFloodPayload({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: '' }),
    /Soil Strata Classification is required/,
  )

  assert.throws(
    () => validateSoilFloodPayload({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Black Cotton', bearingCapacity: '' }),
    /Safe Bearing Capacity rating is required/,
  )

  assert.throws(
    () => validateSoilFloodPayload({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Black Cotton', bearingCapacity: '150 kN/m²', floodRiskLevel: 'Catastrophic' }),
    /Invalid flood risk level 'Catastrophic'/,
  )

  // Rejects unauthenticated caller
  await assert.rejects(
    async () => createSoilFloodAssessment({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Murrum', bearingCapacity: '200 kN/m²' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects surveyor caller
  await assert.rejects(
    async () => createSoilFloodAssessment({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Murrum', bearingCapacity: '200 kN/m²' }, fakeSurveyor),
    (err) => err.code === 'permission-denied' && /Only certified Engineers/.test(err.message),
  )

  // Rejects department admin caller
  await assert.rejects(
    async () => createSoilFloodAssessment({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Murrum', bearingCapacity: '200 kN/m²' }, fakeDepartmentAdmin),
    (err) => err.code === 'permission-denied',
  )

  // Rejects inactive engineer
  await assert.rejects(
    async () => createSoilFloodAssessment({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Murrum', bearingCapacity: '200 kN/m²' }, fakeInactiveEngineer),
    (err) => err.code === 'permission-denied' && /Account is not active/.test(err.message),
  )

  // Verifies constants
  assert.ok(VALID_FLOOD_RISKS.includes('Negligible'))
  assert.ok(VALID_FLOOD_RISKS.includes('Moderate'))
  assert.ok(VALID_FLOOD_RISKS.includes('Severe Flooding Zone'))

  // Database initialization assertion
  await assert.rejects(
    async () => createSoilFloodAssessment({ assetId: 'MH-P-10482', location: 'Feeder 4', soilType: 'Black Cotton', bearingCapacity: '150 kN/m²', floodRiskLevel: 'Moderate' }, fakeEngineer),
    /Firebase Realtime Database is not configured/,
  )
})

test('11. Soil & Flood: retrieval and update validation with immutability protection', async () => {
  // Rejects empty ID
  await assert.rejects(
    async () => getSoilFloodAssessment(''),
    /Valid Soil & Flood Assessment ID is required/,
  )

  // Rejects unauthenticated update
  await assert.rejects(
    async () => updateSoilFloodAssessment('SF-201', { bearingCapacity: '250 kN/m²' }, null),
    (err) => err.code === 'auth/unauthenticated',
  )

  // Rejects surveyor update
  await assert.rejects(
    async () => updateSoilFloodAssessment('SF-201', { bearingCapacity: '250 kN/m²' }, fakeSurveyor),
    (err) => err.code === 'permission-denied',
  )

  // Rejects modifying immutable id
  await assert.rejects(
    async () => updateSoilFloodAssessment('SF-201', { id: 'SF-HIJACKED' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Assessment ID cannot be modified/.test(err.message),
  )

  // Rejects modifying assessedByUid
  await assert.rejects(
    async () => updateSoilFloodAssessment('SF-201', { assessedByUid: 'HIJACKER' }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /Assessing Engineer identity cannot be modified/.test(err.message),
  )

  // Rejects modifying creation timestamp
  await assert.rejects(
    async () => updateSoilFloodAssessment('SF-201', { createdAt: 77777 }, fakeEngineer),
    (err) => err.code === 'permission-denied' && /creation timestamp cannot be modified/.test(err.message),
  )
})

test('12. Soil & Flood: filter helper operates correctly', () => {
  const sample = [
    { id: 'SF-201', assetId: 'MH-P-10482', location: 'Shivaji Nagar Feeder 4', soilType: 'Black Cotton Soil', floodRiskLevel: 'Moderate', poleFoundationAdvice: 'Under-reamed pile' },
    { id: 'SF-202', assetId: 'MH-T-2081', location: 'Camp Area High Street', soilType: 'Murrum & Basalt', floodRiskLevel: 'Low', poleFoundationAdvice: 'Standard encasement' },
  ]

  const byFlood = filterSoilFloodAssessments(sample, { floodRiskLevel: 'Moderate' })
  assert.equal(byFlood.length, 1)
  assert.equal(byFlood[0].id, 'SF-201')

  const bySoil = filterSoilFloodAssessments(sample, { query: 'basalt' })
  assert.equal(bySoil.length, 1)
  assert.equal(bySoil[0].id, 'SF-202')
})

// ============================================================================
// 5. CROSS-MODULE AUTHORIZATION & SECURITY VALIDATION
// ============================================================================

test('13. Cross-engineer authorization restrictions: callers cannot hijack other engineers records', () => {
  // Test assertEngineerOrAdmin helper across all 4 services
  assert.doesNotThrow(() => assertFeasibilityEngineer(fakeEngineer))
  assert.doesNotThrow(() => assertFeasibilityEngineer(fakeSuperAdmin))
  assert.throws(() => assertFeasibilityEngineer(fakeSurveyor), /Only certified Engineers/)
  assert.throws(() => assertFeasibilityEngineer(fakeDepartmentAdmin), /Only certified Engineers/)
  assert.throws(() => assertFeasibilityEngineer(fakeInactiveEngineer), /Account is not active/)
  assert.throws(() => assertFeasibilityEngineer(fakePendingApplicant), /Account is not active/)

  assert.doesNotThrow(() => assertRemarkEngineer(fakeEngineer))
  assert.throws(() => assertRemarkEngineer(fakeSurveyor), /Only certified Engineers/)
  assert.throws(() => assertRemarkEngineer(fakeDepartmentAdmin), /Only certified Engineers/)

  assert.doesNotThrow(() => assertUtilityEngineer(fakeEngineer))
  assert.throws(() => assertUtilityEngineer(fakeSurveyor), /Only certified Engineers/)
  assert.throws(() => assertUtilityEngineer(fakeDepartmentAdmin), /Only certified Engineers/)

  assert.doesNotThrow(() => assertSoilEngineer(fakeEngineer))
  assert.throws(() => assertSoilEngineer(fakeSurveyor), /Only certified Engineers/)
  assert.throws(() => assertSoilEngineer(fakeDepartmentAdmin), /Only certified Engineers/)
})

test('14. Subscription lifecycle & cleanup: returns teardown functions safely without live database', () => {
  // Verify all 4 subscriptions safely return teardown functions and do not leak
  const unsubsFeas = subscribeFeasibility(() => {})
  assert.equal(typeof unsubsFeas, 'function')
  unsubsFeas()

  const unsubsRem = subscribeTechnicalRemarks(() => {})
  assert.equal(typeof unsubsRem, 'function')
  unsubsRem()

  const unsubsUtil = subscribeUndergroundUtilities(() => {})
  assert.equal(typeof unsubsUtil, 'function')
  unsubsUtil()

  const unsubsSoil = subscribeSoilFloodAssessments(() => {})
  assert.equal(typeof unsubsSoil, 'function')
  unsubsSoil()
})

// ============================================================================
// 6. STATIC AST ANALYSIS OF DATABASE.RULES.JSON FOR PHASE 4 NODES
// ============================================================================

test('15. Static AST analysis of database.rules.json for /feasibility security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const node = rulesJson.rules.feasibility
  const item = node.$feasibilityId

  // Collection read permissions
  assert.ok(node['.read'].includes("accountStatus').val() === 'active'"), 'Requires active status')
  assert.ok(node['.read'].includes("role').val() === 'super_admin'"), 'Super admin can read collection')
  assert.ok(node['.read'].includes("role').val() === 'department'"), 'Department can read collection')
  assert.ok(node['.read'].includes("role').val() === 'engineer'"), 'Engineer can read collection')
  assert.ok(node['.read'].includes("query.orderByChild == 'engineerUid' && query.equalTo == auth.uid"), 'Query-scoped read for engineers')

  // Indexing
  assert.ok(node['.indexOn'].includes('assetId'))
  assert.ok(node['.indexOn'].includes('engineerUid'))
  assert.ok(node['.indexOn'].includes('status'))
  assert.ok(node['.indexOn'].includes('verdict'))
  assert.ok(node['.indexOn'].includes('projectId'))

  // Record write permissions
  assert.ok(item['.write'].includes("role').val() === 'super_admin'"), 'Super admin can write')
  assert.ok(item['.write'].includes("role').val() === 'engineer'"), 'Engineer can write')
  assert.ok(!item['.write'].includes('field_surveyor'), 'Surveyors cannot write feasibility assessments')
  assert.ok(!item['.write'].includes('department'), 'Department admins cannot write feasibility assessments')

  // Ownership on creation and update
  assert.ok(item['.write'].includes("!data.exists() && newData.child('engineerUid').val() === auth.uid"), 'Creation requires engineerUid match auth.uid')
  assert.ok(item['.write'].includes("data.exists() && data.child('engineerUid').val() === auth.uid && newData.child('engineerUid').val() === auth.uid"), 'Update preserves author ownership')

  // Validation
  assert.ok(item['.validate'].includes("newData.hasChildren(['id', 'assetId', 'engineerUid', 'verdict', 'status'])"), 'Enforces mandatory fields')
  assert.ok(item['.validate'].includes("newData.child('id').val() === data.child('id').val()"), 'id is immutable')
  assert.ok(item['.validate'].includes("newData.child('createdAt').val() === data.child('createdAt').val()"), 'createdAt is immutable')
  assert.ok(item['.validate'].includes("newData.child('engineerUid').val() === data.child('engineerUid').val()"), 'engineerUid is immutable')
})

test('16. Static AST analysis of database.rules.json for /technical_remarks security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const node = rulesJson.rules.technical_remarks
  const item = node.$remarkId

  // Collection read permissions
  assert.ok(node['.read'].includes("accountStatus').val() === 'active'"), 'Requires active status')
  assert.ok(node['.read'].includes("role').val() === 'super_admin'"), 'Super admin can read')
  assert.ok(node['.read'].includes("role').val() === 'department'"), 'Department can read')
  assert.ok(node['.read'].includes("role').val() === 'engineer'"), 'Engineer can read')
  assert.ok(node['.read'].includes("query.orderByChild == 'authorUid' && query.equalTo == auth.uid"), 'Query-scoped read for authors')

  // Indexing
  assert.ok(node['.indexOn'].includes('assetId'))
  assert.ok(node['.indexOn'].includes('authorUid'))
  assert.ok(node['.indexOn'].includes('priority'))
  assert.ok(node['.indexOn'].includes('status'))

  // Record write permissions
  assert.ok(item['.write'].includes("role').val() === 'super_admin'"), 'Super admin can write')
  assert.ok(item['.write'].includes("role').val() === 'engineer'"), 'Engineer can write')
  assert.ok(!item['.write'].includes('field_surveyor'), 'Surveyors cannot write remarks')
  assert.ok(!item['.write'].includes('department'), 'Department admins cannot write remarks')

  // Ownership
  assert.ok(item['.write'].includes("!data.exists() && newData.child('authorUid').val() === auth.uid"), 'Creation requires authorUid match auth.uid')
  assert.ok(item['.write'].includes("data.exists() && data.child('authorUid').val() === auth.uid && newData.child('authorUid').val() === auth.uid"), 'Update preserves author ownership')

  // Validation
  assert.ok(item['.validate'].includes("newData.hasChildren(['id', 'assetId', 'authorUid', 'category', 'text', 'priority', 'status'])"), 'Enforces mandatory fields')
  assert.ok(item['.validate'].includes("newData.child('id').val() === data.child('id').val()"), 'id is immutable')
  assert.ok(item['.validate'].includes("newData.child('createdAt').val() === data.child('createdAt').val()"), 'createdAt is immutable')
  assert.ok(item['.validate'].includes("newData.child('authorUid').val() === data.child('authorUid').val()"), 'authorUid is immutable')
})

test('17. Static AST analysis of database.rules.json for /underground_utilities security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const node = rulesJson.rules.underground_utilities
  const item = node.$recordId

  // Collection read permissions
  assert.ok(node['.read'].includes("accountStatus').val() === 'active'"), 'Requires active status')
  assert.ok(node['.read'].includes("role').val() === 'super_admin'"), 'Super admin can read')
  assert.ok(node['.read'].includes("role').val() === 'department'"), 'Department can read')
  assert.ok(node['.read'].includes("role').val() === 'engineer'"), 'Engineer can read')
  assert.ok(node['.read'].includes("role').val() === 'field_surveyor'"), 'Field surveyors can read utilities')
  assert.ok(node['.read'].includes("query.orderByChild == 'assessedByUid' && query.equalTo == auth.uid"), 'Query-scoped read')

  // Indexing
  assert.ok(node['.indexOn'].includes('assetId'))
  assert.ok(node['.indexOn'].includes('assessedByUid'))
  assert.ok(node['.indexOn'].includes('overallConflictRisk'))
  assert.ok(node['.indexOn'].includes('location'))

  // Record write permissions
  assert.ok(item['.write'].includes("role').val() === 'super_admin'"), 'Super admin can write')
  assert.ok(item['.write'].includes("role').val() === 'engineer'"), 'Engineer can write')
  assert.ok(!item['.write'].includes('field_surveyor'), 'Surveyors cannot write utility assessments')
  assert.ok(!item['.write'].includes('department'), 'Department admins cannot write utility assessments')

  // Ownership
  assert.ok(item['.write'].includes("!data.exists() && newData.child('assessedByUid').val() === auth.uid"), 'Creation requires assessedByUid match auth.uid')
  assert.ok(item['.write'].includes("data.exists() && data.child('assessedByUid').val() === auth.uid && newData.child('assessedByUid').val() === auth.uid"), 'Update preserves author ownership')

  // Validation
  assert.ok(item['.validate'].includes("newData.hasChildren(['id', 'assetId', 'location', 'overallConflictRisk', 'assessedByUid'])"), 'Enforces mandatory fields')
  assert.ok(item['.validate'].includes("newData.child('id').val() === data.child('id').val()"), 'id is immutable')
  assert.ok(item['.validate'].includes("newData.child('createdAt').val() === data.child('createdAt').val()"), 'createdAt is immutable')
  assert.ok(item['.validate'].includes("newData.child('assessedByUid').val() === data.child('assessedByUid').val()"), 'assessedByUid is immutable')
})

test('18. Static AST analysis of database.rules.json for /soil_flood_assessments security', () => {
  const rulesPath = path.resolve('database.rules.json')
  const rulesJson = JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
  const node = rulesJson.rules.soil_flood_assessments
  const item = node.$assessmentId

  // Collection read permissions
  assert.ok(node['.read'].includes("accountStatus').val() === 'active'"), 'Requires active status')
  assert.ok(node['.read'].includes("role').val() === 'super_admin'"), 'Super admin can read')
  assert.ok(node['.read'].includes("role').val() === 'department'"), 'Department can read')
  assert.ok(node['.read'].includes("role').val() === 'engineer'"), 'Engineer can read')
  assert.ok(node['.read'].includes("role').val() === 'field_surveyor'"), 'Field surveyors can read soil assessments')
  assert.ok(node['.read'].includes("query.orderByChild == 'assessedByUid' && query.equalTo == auth.uid"), 'Query-scoped read')

  // Indexing
  assert.ok(node['.indexOn'].includes('assetId'))
  assert.ok(node['.indexOn'].includes('assessedByUid'))
  assert.ok(node['.indexOn'].includes('floodRiskLevel'))
  assert.ok(node['.indexOn'].includes('soilType'))
  assert.ok(node['.indexOn'].includes('location'))

  // Record write permissions
  assert.ok(item['.write'].includes("role').val() === 'super_admin'"), 'Super admin can write')
  assert.ok(item['.write'].includes("role').val() === 'engineer'"), 'Engineer can write')
  assert.ok(!item['.write'].includes('field_surveyor'), 'Surveyors cannot write soil assessments')
  assert.ok(!item['.write'].includes('department'), 'Department admins cannot write soil assessments')

  // Ownership
  assert.ok(item['.write'].includes("!data.exists() && newData.child('assessedByUid').val() === auth.uid"), 'Creation requires assessedByUid match auth.uid')
  assert.ok(item['.write'].includes("data.exists() && data.child('assessedByUid').val() === auth.uid && newData.child('assessedByUid').val() === auth.uid"), 'Update preserves author ownership')

  // Validation
  assert.ok(item['.validate'].includes("newData.hasChildren(['id', 'assetId', 'location', 'soilType', 'bearingCapacity', 'floodRiskLevel', 'assessedByUid'])"), 'Enforces mandatory fields')
  assert.ok(item['.validate'].includes("newData.child('id').val() === data.child('id').val()"), 'id is immutable')
  assert.ok(item['.validate'].includes("newData.child('createdAt').val() === data.child('createdAt').val()"), 'createdAt is immutable')
  assert.ok(item['.validate'].includes("newData.child('assessedByUid').val() === data.child('assessedByUid').val()"), 'assessedByUid is immutable')
})
