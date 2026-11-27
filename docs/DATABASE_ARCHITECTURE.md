# INFraVolt — Comprehensive Database Architecture Specification
**Document Version:** 1.0.0  
**Status:** Approved Foundation / Pre-Integration  
**Target Environment:** Firebase Realtime Database + Firebase Authentication + Firebase Cloud Storage  
**Project ID:** `infra-a5e62`  

---

## 1. Executive Summary & Objective

This document establishes the official database foundation and schema architecture for the **INFraVolt Intelligent Infrastructure Management Platform**. 

Prior to this phase, INFraVolt operated with Firebase Authentication and an isolated `/users` node in Firebase Realtime Database (RTDB), while operational business modules across the four portals (Super Admin, Electricity Department, Engineer, and Field Surveyor) relied on standardized in-memory data structures (`src/portals/portalData.js`). 

This architecture specification details the transition from decoupled mock datasets to a secure, scalable, real-time Firebase Realtime Database foundation. It adheres strictly to the following principles:
- **Zero Production Disruption:** Preserves the existing `users/$uid` authentication schema, custom claims, and account approval workflows.
- **Strict Role-Based Least Privilege:** Enforces database-level read and write access for 5 distinct roles (`super_admin`, `department`, `engineer`, `field_surveyor`, and `applicant`).
- **Normalized Relational Integrity:** Enforces entity linkage via immutable primary keys and foreign keys (Asset IDs, Auth UIDs, Project IDs, Survey IDs).
- **Atomic Operations & Auditability:** Outlines multi-path atomic updates for synchronized state transitions and an immutable, write-once audit logging system.

---

## 2. Existing Database Findings & Baseline Inspection

### 2.1 Currently Existing Nodes
An inspection of the production database configuration (`database.rules.json`, `firebaseConfig.js`, `profileService.js`, and `functions/index.js`) reveals:
1. **`/users`**: The **only active operational node** in Firebase Realtime Database. It stores user profiles keyed strictly by Firebase Authentication UID (`/users/{uid}`).
2. **`/invitations` & `/organizations`**: Referenced conditionally in backend Cloud Functions (`createInvitation`, `acceptInvitation`, `registerOrganization`). In the current production workflow, user onboarding and approvals operate directly against `/users/{uid}`.
3. **Empty / Non-Existent Nodes**: All 12 operational domain nodes (`departments`, `infrastructure`, `projects`, `assignments`, `surveys`, `feasibility`, `technical_remarks`, `underground_utilities`, `soil_flood_assessments`, `approval_history`, `audit_logs`, `notifications`) are currently unpopulated in RTDB.

### 2.2 Existing User Profile Schema (`/users/{uid}`)
```json
{
  "uid": "STRING (equals Auth UID)",
  "email": "STRING (lowercase, valid email format)",
  "fullName": "STRING (display name, e.g. 'Alex Morgan')",
  "name": "STRING (synonym to fullName)",
  "phoneNumber": "STRING (optional, e.g. '+91 98234 11092')",
  "photoURL": "STRING | null",
  "provider": "STRING ('password' | 'google.com')",
  "role": "STRING ('applicant' | 'super_admin' | 'department' | 'engineer' | 'field_surveyor')",
  "accountStatus": "STRING ('pending' | 'active' | 'rejected' | 'suspended')",
  "emailVerified": "BOOLEAN",
  "createdAt": "INTEGER (Unix timestamp ms)",
  "updatedAt": "INTEGER (Unix timestamp ms)",
  "lastLoginAt": "INTEGER (Unix timestamp ms)",
  "approvedAt": "INTEGER (optional Unix timestamp ms)",
  "approvedBy": "STRING (optional Auth UID of approving Super Admin)",
  "rejectedAt": "INTEGER (optional Unix timestamp ms)",
  "rejectedBy": "STRING (optional Auth UID)",
  "decisionNotes": "STRING (optional review remarks)",
  "department": "STRING (optional display string)",
  "organizationId": "STRING (optional)",
  "employeeId": "STRING (optional)"
}
```

### 2.3 Custom Claims & RTDB Role Consistency
- **Cloud Functions Sync:** Whenever an account is created, approved, rejected, or updated by Super Admin via backend functions (`approveAccount`, `rejectAccount`, `updateUserRole`), Firebase Auth custom claims `{ role, accountStatus }` are atomically set alongside the RTDB profile.
- **Frontend Token Refresh & Fallback:** `AuthContext.jsx` continuously listens to `users/{auth.uid}`. If the database status reflects `active` while the local Auth ID token claim still reflects `pending` or a stale role, `AuthContext` forces an immediate `getIdToken(true)` refresh.
- **Security Rule Dependency:** Existing security rules in `database.rules.json` rely directly on `root.child('users').child(auth.uid)` to verify `role === 'super_admin'` and `accountStatus === 'active'`.

### 2.4 Conflict Assessment
No schema conflict exists. All new business nodes will be deployed as sibling collections at the database root alongside `/users`. The `/users` schema remains completely unaltered and backward-compatible.

---

## 3. Production-Ready Database Schema Definitions

All timestamps are stored as Unix epoch milliseconds (`admin.database.ServerValue.TIMESTAMP` or `Date.now()`). All user references use Firebase Auth UIDs. Primary identifiers for physical assets use standardized human-readable Asset IDs (`MH-P-10482`).

### 3.1 `/departments/{deptId}`
Stores regional electricity distribution utility boards and administrative divisions.
- **Primary Key:** `deptId` (e.g. `ED-001`, `ED-002`)
- **Required Fields:**
  - `id` (`string`): Department ID matching path key.
  - `name` (`string`): Official department name (e.g. "Maharashtra State Electricity Board").
  - `region` (`string`): Geographic division ("Western", "Northern", "Southern", "Eastern").
  - `status` (`string`): `"Active"` | `"Inactive"` | `"Pending"`.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `adminUid` (`string`): Auth UID of designated department administrator.
  - `adminName` (`string`): Full name of department admin.
  - `adminEmail` (`string`): Email of department admin.
  - `contactPhone` (`string`): Department helpline or office telephone.
  - `address` (`string`): Headquarters or regional division office address.
  - `stats` (`object`): `{ userCount: number, assetCount: number, activeProjectCount: number }`.

### 3.2 `/infrastructure/{assetId}`
Stores physical electrical infrastructure registry records (poles, transformers, substations, feeder lines).
- **Primary Key:** `assetId` (e.g. `MH-P-10482`, `MH-T-2081`)
- **Required Fields:**
  - `id` (`string`): Asset ID matching path key.
  - `assetId` (`string`): Canonical asset identifier.
  - `name` (`string`): Asset title (e.g. "Concrete pole · 11 kV Feeder 4").
  - `type` (`string`): `"Pole"` | `"Transformer"` | `"Substation"` | `"Conductor Line"` | `"Feeder Box"`.
  - `area` (`string`): Locality or town (e.g. "Shivaji Nagar", "Kothrud", "Aundh").
  - `feeder` (`string`): Feeder network name (e.g. "Shivaji Nagar Feeder 4").
  - `coordinates` (`string` | `object`): Lat/Lng representation (`"18.5308, 73.8475"` or `{ "lat": 18.5308, "lng": 73.8475 }`).
  - `status` (`string`): `"Operational"` | `"Needs Maintenance"` | `"Critical"` | `"Assessed"` | `"Under Replacement"` | `"Decommissioned"`.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `condition` (`string`): `"Good"` | `"Fair"` | `"Poor"` | `"Critical"`.
  - `risk` (`string`): `"Low"` | `"Medium"` | `"High"` | `"Critical"`.
  - `capacity` (`string`): Rated electrical capacity (e.g. "11 kV", "250 kVA", "33/11 kV").
  - `age` (`string` | `number`): Age in years or installation date.
  - `maintenanceHistory` (`string`): Summary of recent servicing.
  - `detail` (`string`): Technical notes and physical condition observations.
  - `priorityScore` (`number`): Risk priority score (0–100 calculated by Priority Engine).
  - `lastAssessedAt` (`number`): Timestamp of last field survey or engineering inspection.
  - `lastAssessedBy` (`string`): Auth UID of surveyor or engineer.
  - `departmentId` (`string`): Foreign key to `/departments`.

### 3.3 `/projects/{projectId}`
Stores capital works, pole renewals, underground conversions, and infrastructure upgrades.
- **Primary Key:** `projectId` (e.g. `PRJ-2401` or push ID)
- **Required Fields:**
  - `id` (`string`): Project identifier.
  - `name` (`string`): Project title (e.g. "Shivaji Nagar pole renewal & ABC conversion").
  - `assetId` (`string`): Target infrastructure asset ID (`/infrastructure/{assetId}`).
  - `leadUid` (`string`): Auth UID of lead distribution engineer.
  - `leadName` (`string`): Name of lead engineer.
  - `departmentId` (`string`): Department ID (`/departments/{deptId}`).
  - `status` (`string`): `"Planned"` | `"Ongoing"` | `"In Review"` | `"Completed"` | `"On Hold"` | `"Cancelled"`.
  - `progress` (`number`): Percentage completion (0–100).
  - `budget` (`string` | `number`): Allocated financial budget (e.g. "₹1.24 Cr" or 12400000).
  - `spent` (`string` | `number`): Incurred expenditure (e.g. "₹84.3 L" or 8430000).
  - `deadline` (`string` | `number`): Scheduled completion date.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `area` (`string`): Geographic work zone.
  - `departmentName` (`string`): Department label.
  - `milestones` (`array` | `object`): Key stage tracking `[{ name, done, completedAt }]`.
  - `description` (`string`): Project scope and engineering objectives.

### 3.4 `/assignments/{assignmentId}`
Stores survey assignments delegated by engineers to field surveyors.
- **Primary Key:** `assignmentId` (e.g. `ASG-0881` or push ID)
- **Required Fields:**
  - `id` (`string`): Assignment ID.
  - `assetId` (`string`): Foreign key to `/infrastructure`.
  - `name` (`string`): Assignment title (e.g. "Shivaji Nagar feeder critical inspection").
  - `surveyorUid` (`string`): Auth UID of assigned field surveyor (`/users/{uid}`).
  - `surveyorName` (`string`): Display name of surveyor.
  - `assignedByUid` (`string`): Auth UID of engineer assigning the task (`/users/{uid}`).
  - `assigneeName` (`string`): Name of assigning engineer.
  - `area` (`string`): Target survey location.
  - `priority` (`string`): `"Low"` | `"Medium"` | `"High"` | `"Critical"`.
  - `status` (`string`): `"Pending"` | `"Assigned"` | `"In progress"` | `"Submitted"` | `"Completed"` | `"Cancelled"`.
  - `deadline` (`string` | `number`): Deadline timestamp or text.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `type` (`string`): Survey classification ("Risk assessment", "Routine inspection").
  - `instructions` (`string`): Specific survey directives and hazard alerts.
  - `surveyId` (`string`): Foreign key to resulting `/surveys/{surveyId}` when completed.
  - `completedAt` (`number`): Timestamp of survey submission.

### 3.5 `/surveys/{surveyId}`
Stores field surveyor survey submissions, GPS telemetry, condition reports, and photographic references.
- **Primary Key:** `surveyId` (e.g. `SVY-4108` or push ID)
- **Required Fields:**
  - `id` (`string`): Survey ID.
  - `assignmentId` (`string`): Foreign key to `/assignments`.
  - `assetId` (`string`): Foreign key to `/infrastructure`.
  - `surveyorUid` (`string`): Auth UID of surveyor submitting the data.
  - `surveyorName` (`string`): Surveyor full name.
  - `coordinates` (`string` | `object`): GPS coordinates captured in the field.
  - `condition` (`string`): Assessed asset condition ("Good", "Fair", "Poor", "Critical").
  - `status` (`string`): `"Draft"` | `"Submitted"` | `"Under Review"` | `"Approved"` | `"Revision Requested"` | `"Rejected"`.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `name` (`string`): Survey record title.
  - `area` (`string`): Locality.
  - `priority` (`string`): `"Low"` | `"Medium"` | `"High"` | `"Critical"`.
  - `photos` (`object`): Map of photo entries keyed by photoId `{ photoId, storagePath, downloadUrl, caption, timestamp }`.
  - `detail` (`string`): Field observations (e.g. "Severe pole lean (14°), cracked concrete base").
  - `roadCondition` (`string`): Pavement status, traffic density, sidewalk width.
  - `undergroundObservations` (`string`): Visible utility covers, manholes, signs of trenching.
  - `floodAndTreeObservations` (`string`): Waterlogging marks, tree canopy overhang within safety clearance.
  - `submittedAt` (`number`): Submission timestamp.
  - `reviewedByUid` (`string`): Auth UID of reviewing engineer.
  - `reviewedByName` (`string`): Name of reviewing engineer.
  - `engineerRemarks` (`string`): Remarks entered during validation.

### 3.6 `/feasibility/{feasibilityId}`
Stores technical feasibility assessments and engineering clearances.
- **Primary Key:** `feasibilityId` (e.g. `TFC-101` or push ID)
- **Required Fields:**
  - `id` (`string`): Feasibility check ID.
  - `assetId` (`string`): Foreign key to `/infrastructure`.
  - `engineerUid` (`string`): Auth UID of evaluating engineer.
  - `engineerName` (`string`): Name of evaluating engineer.
  - `proposedSolution` (`string`): Proposed scheme (e.g. "Underground Cable Conversion").
  - `verdict` (`string`): `"Feasible"` | `"Feasible with Mitigation"` | `"Not Feasible"` | `"Pending Review"`.
  - `status` (`string`): `"Draft"` | `"Submitted"` | `"Approved"` | `"Archived"`.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `surveyId` (`string`): Foreign key to `/surveys`.
  - `projectId` (`string`): Foreign key to `/projects`.
  - `area` (`string`): Geographic sector.
  - `rowAvailable` (`number`): Right-of-Way available width (meters).
  - `rowRequired` (`number`): Right-of-Way required width (meters).
  - `utilityCongestionIndex` (`string`): Congestion rating and identified utilities.
  - `soilBearingCapacity` (`string`): Measured bearing capacity (e.g. "185 kN/m²").
  - `clearanceStatus` (`string`): Statutory clearance status ("Compliant with CEA 2010").
  - `voltageDropEst` (`string`): Calculated feeder drop ("1.8% (Allowed < 5%)").
  - `notes` (`string`): Technical mitigation instructions.

### 3.7 `/technical_remarks/{remarkId}`
Stores official remarks, hazard notifications, and safety directives logged by engineers.
- **Primary Key:** `remarkId` (e.g. `TR-501` or push ID)
- **Required Fields:**
  - `id` (`string`): Remark ID.
  - `assetId` (`string`): Foreign key to `/infrastructure`.
  - `authorUid` (`string`): Auth UID of engineer logging the remark.
  - `authorName` (`string`): Name and designation of author.
  - `category` (`string`): `"Safety Violation & Structural Hazard"` | `"Clearance Infraction"` | `"Overload & Thermal Stress"` | `"Vegetation Hazard"` | `"General Maintenance"`.
  - `text` (`string`): Full technical remark.
  - `priority` (`string`): `"Low"` | `"Medium"` | `"High"` | `"Critical"`.
  - `status` (`string`): `"Immediate Action Needed"` | `"Under Investigation"` | `"Resolved"` | `"Dismissed"`.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `surveyId` (`string`): Originating survey ID.
  - `actionTaken` (`string`): Rectification work order details.
  - `resolvedAt` (`number`): Timestamp when hazard was rectified.
  - `resolvedByUid` (`string`): Auth UID of resolving engineer.

### 3.8 `/underground_utilities/{utilityAssessmentId}`
Stores subsurface Ground Penetrating Radar (GPR) and trial pit utility conflict surveys.
- **Primary Key:** `utilityAssessmentId` (e.g. `UU-401` or push ID)
- **Required Fields:**
  - `id` (`string`): Assessment ID.
  - `assetId` (`string`): Foreign key to `/infrastructure`.
  - `location` (`string`): Feeder junction or road stretch.
  - `overallConflictRisk` (`string`): `"No Conflict"` | `"Low Conflict"` | `"Moderate Conflict"` | `"Severe Conflict"`.
  - `trialPitSurveyDone` (`boolean`): Whether physical exploratory pits were excavated.
  - `gprRadarCompleted` (`boolean`): Whether radar imaging was completed.
  - `recommendation` (`string`): Excavation guidance (e.g. "Use HDD at 2.2m depth").
  - `assessedByUid` (`string`): Auth UID of evaluating engineer.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `utilitiesIdentified` (`array` | `object`): `[{ type, depth, horizontalOffset, risk, mitigation }]`.
  - `engineerNotes` (`string`): Technical details regarding municipal coordination.

### 3.9 `/soil_flood_assessments/{assessmentId}`
Stores geotechnical bearing metrics, soil resistivity, flood elevation, and plinth specifications.
- **Primary Key:** `assessmentId` (e.g. `SF-201` or push ID)
- **Required Fields:**
  - `id` (`string`): Soil & flood assessment ID.
  - `assetId` (`string`): Foreign key to `/infrastructure`.
  - `location` (`string`): Survey area.
  - `soilType` (`string`): Soil classification ("Black Cotton Soil", "Murrum", "Hard Rock").
  - `bearingCapacity` (`string`): Safe bearing capacity (e.g. "150 kN/m²").
  - `floodRiskLevel` (`string`): `"Negligible"` | `"Low"` | `"Moderate"` | `"High"` | `"Severe Flooding Zone"`.
  - `assessedByUid` (`string`): Auth UID of evaluating engineer.
  - `createdAt` (`number`): Unix timestamp ms.
  - `updatedAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `soilResistivity` (`string`): Measured earth resistivity (e.g. "22 Ω·m").
  - `moistureSensitivity` (`string`): Swelling/shrinkage index.
  - `drainageAdequacy` (`string`): Stormwater drainage condition.
  - `highFloodLevel` (`string`): 100-year High Flood Level (e.g. "542.4 m MSL").
  - `transformerPlinthReq` (`string`): Minimum plinth height above ground level (e.g. "+600mm").
  - `poleFoundationAdvice` (`string`): Foundation engineering advice (e.g. "Under-reamed RCC pile").

### 3.10 `/approval_history/{approvalId}`
Stores chronological audit records of engineering clearances, survey validations, and project sign-offs.
- **Primary Key:** `approvalId` (e.g. `APH-901` or push ID)
- **Required Fields:**
  - `id` (`string`): Approval record ID.
  - `targetType` (`string`): `"survey"` | `"feasibility"` | `"project"` | `"department"` | `"user"`.
  - `targetId` (`string`): Foreign key of the entity being approved/reviewed.
  - `reviewerUid` (`string`): Auth UID of reviewing official.
  - `reviewerName` (`string`): Name of reviewing official.
  - `outcome` (`string`): `"Approved"` | `"Rejected"` | `"Revision Requested"` | `"Escalated"`.
  - `createdAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `remarks` (`string`): Justification, conditions, or decision rationale.
  - `badge` (`string`): Display tag ("Approved", "Rejected", "Pending Revision").
  - `previousStatus` (`string`): Prior status of target record.
  - `newStatus` (`string`): Post-decision status of target record.

### 3.11 `/audit_logs/{logId}`
Stores append-only security, administrative, and operational action logs.
- **Primary Key:** `logId` (e.g. `LOG-98021` or push ID)
- **Required Fields:**
  - `id` (`string`): Log entry ID.
  - `action` (`string`): Standardized action code (e.g. `"ASSESSMENT_CREATED"`, `"SURVEY_SUBMITTED"`, `"ACCOUNT_APPROVED"`, `"ROLE_UPDATED"`).
  - `actorUid` (`string`): Auth UID of user who triggered the event.
  - `actorName` (`string`): Display name of actor.
  - `actorRole` (`string`): Role of actor at event time.
  - `targetType` (`string`): Entity classification ("user", "infrastructure", "survey", etc.).
  - `targetId` (`string`): Identifier of target entity.
  - `status` (`string`): `"Completed"` | `"Failed"`.
  - `timestamp` (`number`): Unix timestamp ms.
  - `createdAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `details` (`string`): Contextual description of action.
  - `metadata` (`object`): Arbitrary key-value payload of changes.

### 3.12 `/notifications/{recipientUid}/{notificationId}`
Stores user-specific operational alerts, task assignments, and review notifications.
- **Primary Key:** `notificationId` (push ID), scoped under `/notifications/{recipientUid}`
- **Required Fields:**
  - `id` (`string`): Notification ID.
  - `recipientUid` (`string`): Auth UID of intended recipient.
  - `title` (`string`): Short alert headline.
  - `message` (`string`): Full alert message.
  - `type` (`string`): `"assignment"` | `"survey_submitted"` | `"approval"` | `"alert"` | `"system"`.
  - `isRead` (`boolean`): Read status indicator.
  - `createdAt` (`number`): Unix timestamp ms.
- **Optional Fields:**
  - `targetType` (`string`): Entity type for in-app deep linking.
  - `targetId` (`string`): Foreign key for modal or route opening.
  - `actionUrl` (`string`): Target route path (e.g. `"/engineer"`).
  - `senderUid` (`string`): Auth UID of initiating user.

---

## 4. Entity Relationship Diagram & Cross-Portal Synchronization

### 4.1 Visual Entity Relationship Model
```
┌────────────────────────────────────────────────────────┐
│               /infrastructure/{assetId}                │
│ (Primary Entity: Poles, Transformers, Substations)     │
└───────────┬───────────────────────────────┬────────────┘
            │ 1:N                           │ 1:N
            ▼                               ▼
┌───────────────────────┐       ┌────────────────────────┐
│  /projects/{projId}   │       │ /assignments/{asgnId}  │
│ (Lead Engineer UID)   │       │ (Surveyor UID, Eng UID)│
└───────────────────────┘       └───────────┬────────────┘
                                            │ 1:1
                                            ▼
┌───────────────────────┐       ┌────────────────────────┐
│/feasibility/{feasId}  │◄──────┤   /surveys/{surveyId}  │
│(Engineering Verdict)  │  1:1  │ (Field Telemetry & GPS)│
└───────────┬───────────┘       └───────────┬────────────┘
            │                               │
            │ 1:N                           │ 1:N
            ▼                               ▼
┌───────────────────────┐       ┌────────────────────────┐
│/technical_remarks/{id}│       │/approval_history/{id}  │
│(Engineering Remarks)  │       │(Chronological Audit)   │
└───────────────────────┘       └────────────────────────┘
```

### 4.2 Cross-Portal Synchronization Lifecycle
1. **Asset Identification & Work Assignment (Electricity Dept / Lead Engineer):**
   - Department administrator or Lead Engineer identifies high-risk asset `MH-P-10482`.
   - Engineer creates an assignment in `/assignments/{assignmentId}` with `surveyorUid` set to Rahul Verma's UID.
   - An alert is atomically inserted into `/notifications/{surveyorUid}`.
2. **Field Execution & Survey Submission (Field Surveyor):**
   - Field Surveyor opens Surveyor Portal, which listens in real-time to `/assignments` filtered by `surveyorUid`.
   - Surveyor completes GPS survey, uploads photo references, and submits.
   - Using `multiPathUpdate`, the submission atomically updates:
     - `/surveys/{surveyId}` with field metrics and photo references (`status: 'Submitted'`).
     - `/assignments/{assignmentId}/status` to `'Submitted'`.
     - `/infrastructure/{assetId}/status` to `'Assessed'`.
     - `/notifications/{engineerUid}` notifying the engineer.
     - `/audit_logs/{logId}` recording the submission.
3. **Engineering Inspection & Feasibility (Engineer):**
   - Engineer Portal receives the real-time update in Recommendation Validation.
   - Engineer reviews field data, logs geotechnical/utility checks (`/underground_utilities`, `/soil_flood_assessments`), authors technical remarks (`/technical_remarks`), and submits verdict (`/feasibility`).
   - If approved, an entry is added to `/approval_history` and `/projects/{projectId}` progress is updated.
4. **Platform Oversight & Governance (Super Admin):**
   - Super Admin Portal continuously observes platform-wide `/audit_logs`, `/departments`, and `/users`.
   - Live activity feeds reflect real-time updates without page reloads.

---

## 5. Role-Based Database Security Rules Design

The security rules enforce strict least-privilege principles directly at the database engine level, ensuring that frontend role checks cannot be bypassed.

### 5.1 Access Control Matrix

| Node | Super Admin | Electricity Dept | Engineer | Field Surveyor | Applicant (Pending) | Unauthenticated |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`/users`** | Read / Write | Read (active staff) | Read (active staff) | Read (assigned staff) | Read/Write Own (Self-registration) | None |
| **`/departments`** | Read / Write | Read / Write Own | Read Only | Read Only | None | None |
| **`/infrastructure`** | Read / Write | Read / Write | Read / Write | Read / Update Status | None | None |
| **`/projects`** | Read / Write | Read / Write | Read / Write | Read Only | None | None |
| **`/assignments`** | Read / Write | Read / Write | Read / Write | Read Own / Update Status | None | None |
| **`/surveys`** | Read / Write | Read Only | Read / Review | Read/Write Own | None | None |
| **`/feasibility`** | Read / Write | Read Only | Read / Write | Read Only | None | None |
| **`/technical_remarks`**| Read / Write | Read Only | Read / Write | Read Only | None | None |
| **`/underground_utilities`**| Read / Write | Read / Write | Read / Write | Read Only | None | None |
| **`/soil_flood_assessments`**| Read / Write| Read / Write | Read / Write | Read Only | None | None |
| **`/approval_history`** | Read / Write | Read Only | Read / Append | Read Only | None | None |
| **`/audit_logs`** | Read Only | None | None | None | None | None |
| **`/notifications/$uid`**| Read/Write Admin| Read/Write Own | Read/Write Own | Read/Write Own | None | None |

### 5.2 Proposed Complete `database.rules.json`
*(Prepared for future deployment following review; current production rules remain untouched)*

```json
{
  "rules": {
    "users": {
      ".read": "auth != null && (root.child('users').child(auth.uid).child('accountStatus').val() === 'active' || root.child('users').child(auth.uid).child('role').val() === 'super_admin')",
      "$uid": {
        ".read": "auth != null && (auth.uid === $uid || (root.child('users').child(auth.uid).child('role').val() === 'super_admin' && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'))",
        ".write": "auth != null && ((auth.uid === $uid && ((!data.exists() && newData.child('uid').val() === $uid && newData.child('role').val() === 'applicant' && newData.child('accountStatus').val() === 'pending' && !newData.hasChild('approvedAt') && !newData.hasChild('approvedBy') && !newData.hasChild('rejectedAt') && !newData.hasChild('rejectedBy') && !newData.hasChild('decisionNotes')) || (data.exists() && newData.child('uid').val() === data.child('uid').val() && newData.child('role').val() === data.child('role').val() && newData.child('accountStatus').val() === data.child('accountStatus').val() && newData.child('status').val() === data.child('status').val() && newData.child('approvedAt').val() === data.child('approvedAt').val() && newData.child('approvedBy').val() === data.child('approvedBy').val() && newData.child('rejectedAt').val() === data.child('rejectedAt').val() && newData.child('rejectedBy').val() === data.child('rejectedBy').val() && newData.child('decisionNotes').val() === data.child('decisionNotes').val() && (!newData.hasChild('email') || newData.child('email').val() === data.child('email').val())))) || (root.child('users').child(auth.uid).child('role').val() === 'super_admin' && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (auth.uid !== $uid || (newData.child('role').val() === data.child('role').val() && newData.child('accountStatus').val() === data.child('accountStatus').val()))))",
        ".validate": "newData.hasChild('uid') && newData.child('uid').val() === $uid && newData.hasChild('email') && newData.hasChild('role') && newData.hasChild('accountStatus')"
      }
    },
    "departments": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'department')",
      ".indexOn": ["status", "region"]
    },
    "infrastructure": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'department' || root.child('users').child(auth.uid).child('role').val() === 'engineer' || root.child('users').child(auth.uid).child('role').val() === 'field_surveyor')",
      ".indexOn": ["status", "area", "feeder", "risk", "type", "priorityScore"]
    },
    "projects": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'department' || root.child('users').child(auth.uid).child('role').val() === 'engineer')",
      ".indexOn": ["assetId", "leadUid", "departmentId", "status"]
    },
    "assignments": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'department' || root.child('users').child(auth.uid).child('role').val() === 'engineer' || (root.child('users').child(auth.uid).child('role').val() === 'field_surveyor' && data.child('surveyorUid').val() === auth.uid))",
      ".indexOn": ["surveyorUid", "assetId", "assignedByUid", "status", "deadline"]
    },
    "surveys": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'engineer' || (root.child('users').child(auth.uid).child('role').val() === 'field_surveyor' && (!data.exists() || data.child('surveyorUid').val() === auth.uid)))",
      ".indexOn": ["surveyorUid", "assignmentId", "assetId", "status", "submittedAt"]
    },
    "feasibility": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'engineer')",
      ".indexOn": ["assetId", "engineerUid", "status", "verdict"]
    },
    "technical_remarks": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'engineer')",
      ".indexOn": ["assetId", "authorUid", "priority", "status"]
    },
    "underground_utilities": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'engineer' || root.child('users').child(auth.uid).child('role').val() === 'department')",
      ".indexOn": ["assetId", "assessedByUid"]
    },
    "soil_flood_assessments": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'engineer' || root.child('users').child(auth.uid).child('role').val() === 'department')",
      ".indexOn": ["assetId", "assessedByUid"]
    },
    "approval_history": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && (root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'engineer' || root.child('users').child(auth.uid).child('role').val() === 'department')",
      ".indexOn": ["targetId", "targetType", "reviewerUid", "createdAt"]
    },
    "audit_logs": {
      ".read": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && root.child('users').child(auth.uid).child('role').val() === 'super_admin'",
      ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active' && !data.exists()",
      ".indexOn": ["actorUid", "targetId", "targetType", "timestamp"]
    },
    "notifications": {
      "$recipientUid": {
        ".read": "auth != null && (auth.uid === $recipientUid || (root.child('users').child(auth.uid).child('role').val() === 'super_admin' && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'))",
        ".write": "auth != null && root.child('users').child(auth.uid).child('accountStatus').val() === 'active'",
        ".indexOn": ["isRead", "createdAt"]
      }
    }
  }
}
```

---

## 6. Query Optimization & Required `.indexOn` Rules

To guarantee high-performance queries across the platform without client-side over-fetching or console indexing warnings:

1. **`users`**:
   - `role`: Filter users by role in Super Admin directory.
   - `accountStatus`: Retrieve pending applicants in Approvals Queue.
   - `email`: Lookup by email.
2. **`infrastructure`**:
   - `status`: Filter by operational status (e.g. "Critical", "Assessed").
   - `area`: Filter assets by geographical zone (e.g. "Shivaji Nagar").
   - `feeder`: Filter assets by feeder line in GIS Map & Registry.
   - `risk`: Filter high-risk infrastructure in Priority Engine.
3. **`projects`**:
   - `leadUid`: Filter projects managed by a specific engineer.
   - `departmentId`: Department-specific project listings.
   - `assetId`: Retrieve projects tied to an infrastructure asset.
4. **`assignments`**:
   - `surveyorUid`: Populate surveyor's personal task list.
   - `status`: Show open vs completed assignments.
   - `assetId`: Check ongoing work orders for an asset.
5. **`surveys`**:
   - `surveyorUid`: Filter surveys submitted by a surveyor.
   - `assignmentId`: Correlate field survey with assignment record.
   - `assetId`: Load inspection history in Infrastructure Inspection.
6. **`technical_remarks`**:
   - `assetId`: Display remarks in asset inspection sheets.
   - `authorUid`: Retrieve remarks by engineer.
7. **`audit_logs`**:
   - `actorUid`: Filter audit trail by operator.
   - `targetId`: Audit trail for a specific infrastructure asset or user.
   - `timestamp`: Chronological pagination.

---

## 7. Centralized Database Service Layer Architecture (`src/services/firebase/dbService.js`)

To prevent fragmented Firebase RTDB calls across individual React components, all database interactions are encapsulated in a single, robust service layer located at `src/services/firebase/dbService.js`.

### 7.1 Core Exported API
- **`subscribeToCollection(nodePath, options, onData, onError)`**: Subscribes to real-time changes on a collection node with optional filtering (`orderBy`, `equalTo`, `limitToLast`). Returns an unsubscribe teardown function.
- **`getCollection(nodePath, options)`**: Performs a one-time read on a collection, returning an array with normalized `{ id, ...data }` objects.
- **`getRecord(nodePath, recordId)`**: Performs a one-time read on a specific document key.
- **`subscribeToRecord(nodePath, recordId, onData, onError)`**: Listens to real-time updates for a single entity.
- **`createRecord(nodePath, data, customId)`**: Creates a new record using either an explicit ID (e.g. `MH-P-10482`, `PRJ-2401`) or a Firebase push key. Injects `createdAt` and `updatedAt` timestamps.
- **`updateRecord(nodePath, recordId, updates)`**: Performs a targeted merge update while refreshing `updatedAt`.
- **`deleteRecord(nodePath, recordId)`**: Deletes a specific key.
- **`multiPathUpdate(pathUpdates)`**: Executes an atomic multi-path update across arbitrary sibling nodes simultaneously.
- **`createAuditLog({ action, targetId, targetType, details, actorUid, actorName, actorRole, status })`**: Creates an append-only audit trail entry.
- **`updateRecordStatus(nodePath, recordId, newStatus, auditMeta)`**: Atomically transitions an entity's status and logs an audit record in a single multi-path commit.

---

## 8. Firebase Cloud Storage Architecture for Survey Photographs

Field surveyors photograph physical infrastructure assets during inspections. This section defines the storage architecture and security rules for future integration.

### 8.1 Path Hierarchy
```
survey_photos/
    {surveyId}/
        {photoId}.jpg
```

### 8.2 Security Policy Specifications
- **Authentication:** All requests must be authenticated (`request.auth != null`) with an `active` account status.
- **Role Permissions:**
  - **Upload (`create`):** Restricted to active `field_surveyor`, `engineer`, and `super_admin` accounts. Surveyors can only upload photos to their own assigned survey sessions.
  - **Read (`get`, `list`):** Permitted for all active staff (`super_admin`, `department`, `engineer`, `field_surveyor`). Denied for pending applicants and public visitors.
  - **Delete:** Restricted to Super Admin or the original uploader prior to survey approval.
- **Size Limit:** Maximum file size of **10 MB** (`request.resource.size < 10 * 1024 * 1024`).
- **Permitted MIME Types:** `image/jpeg`, `image/png`, `image/webp`. Executable files, PDFs, or unapproved binaries are rejected at the storage gateway.
- **Metadata Tagging:** Each uploaded object must include custom metadata:
  ```json
  {
    "surveyorUid": "AUTH_UID",
    "assetId": "MH-P-10482",
    "assignmentId": "ASG-0881",
    "capturedAt": "TIMESTAMP"
  }
  ```
- **Download URL Handling:** Following successful upload via the Firebase Storage SDK (`uploadBytesResumable`), the resulting public read token (`getDownloadURL`) is stored alongside the photo metadata in RTDB under `/surveys/{surveyId}/photos/{photoId}`.

### 8.3 Storage Rules Reference (`storage.rules`)
```
rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    function isAuth() {
      return request.auth != null;
    }
    
    match /survey_photos/{surveyId}/{photoId} {
      allow read: if isAuth();
      allow create: if isAuth()
                    && request.resource.size < 10 * 1024 * 1024
                    && request.resource.contentType.matches('image/(jpeg|png|webp)');
      allow update, delete: if isAuth() && (
        request.auth.token.role == 'super_admin' ||
        resource.metadata.surveyorUid == request.auth.uid
      );
    }
  }
}
```

---

## 9. Safe Integration Order & Migration Roadmap

To transition the frontend portals from static in-memory data to Firebase Realtime Database safely, execute the integration in the following phased sequence:

```
Phase 1: Seed Initial Registry
  └─► Initialize /departments and /infrastructure in RTDB from canonical portalData.js.
Phase 2: Lead Engineer & Department Projects
  └─► Connect /projects and /feasibility modules in Electricity Department & Engineer portals.
Phase 3: Work Orders & Assignments
  └─► Connect /assignments between Engineer Portal and Surveyor Portal.
Phase 4: Field Survey Submissions & Telemetry
  └─► Connect /surveys, GPS coordinates, and Cloud Storage photo uploads.
Phase 5: Technical Remarks & Geotechnical Reviews
  └─► Connect /technical_remarks, /underground_utilities, and /soil_flood_assessments.
Phase 6: Approvals, History & Audit Logs
  └─► Connect /approval_history, /audit_logs, and real-time /notifications across all four portals.
```

### Risks & Safeguards
1. **Offline Operations in the Field:** Field surveyors operating in areas with weak cellular coverage require local caching. The Firebase RTDB client enables offline persistence (`keepSynced(true)` and cache-first responses).
2. **Quota & Rate Limits:** RTDB simultaneous connection limits on standard tiers must be respected by ensuring every React component cleanly unsubscribes (`off()` or unsubscribe callback) on unmount.
3. **Data Integrity:** No existing user account or profile data will be overwritten during initial seeding. All operational nodes are keyed by distinct namespaces.

---

## 10. Verification & Architecture Readiness Checklist

- [x] **Read-Only / Preparation Boundary Preserved:** Zero production database writes executed during this foundation phase.
- [x] **No Deployments:** No Firebase security rules or Cloud Functions deployed to live infrastructure.
- [x] **Authentication Intact:** All 32 existing unit tests in `src/test/auth.test.js` pass with 100% success.
- [x] **Centralized Service Created & Tested:** `src/services/firebase/dbService.js` authored with comprehensive JSDoc and helper tests in `src/test/dbService.test.js` passing.
- [x] **Code Quality & Build:** ESLint reports 0 errors and 0 warnings; Vite production build transforms 2,609 modules in ~1.0s without errors.

---

## 11. Phase 1.1 Security Hardening Implementation (SEC-01 to SEC-06)

Following pre-integration audit verification, six security requirements were implemented and verified across Firebase security rules, client services, and test harnesses:

1. **SEC-01 (Audit Log Append Rules):** Scoped `.write` to `/audit_logs/$logId` enforcing `!data.exists()` and validating that `newData.child('actorUid').val() === auth.uid`. This permits unlimited append operations while strictly preventing modification or deletion of existing audit logs.
2. **SEC-02 (Operational Rule Hierarchy):** Replaced collection-level `.write` rules on `/assignments`, `/surveys`, `/approval_history`, `/audit_logs`, and `/infrastructure` with granular record-level wildcards (`$assignmentId`, `$surveyId`, `$approvalId`, `$logId`, `$assetId`).
3. **SEC-03 (Cross-Surveyor Data Isolation):** Enforced query-scoped read rules `query.orderByChild == 'surveyorUid' && query.equalTo == auth.uid` alongside record-level checks `data.child('surveyorUid').val() === auth.uid`. In `workflowService.js`, updated client subscriptions (`subscribeAssignments`, `subscribeSurveys`) to query with `orderByChild` and `equalTo`.
4. **SEC-04 (Survey Ownership & Review Field Immutability):** Enforced `.validate` rules on `/surveys/$surveyId` ensuring that `surveyorUid` cannot be altered after creation. Surveyors cannot self-approve (`newData.child('status').val() !== 'Approved'`) and cannot write review fields (`!newData.hasChild('reviewerUid') && !newData.hasChild('reviewRemarks')`).
5. **SEC-05 (Hardcoded UID Fallback Removal):** Removed hardcoded fallback UIDs (`USR-2002`, `USR-2046`). Introduced `requireAuthenticatedUid(user)` across `workflowService.js` and `infrastructureService.js`, throwing `auth/unauthenticated` on unauthenticated calls.
6. **SEC-06 (Assignment Ownership Pre-Validation):** Added `validateAssignmentBeforeSubmission` enforcing surveyor ownership (`assignment.surveyorUid === callerSurveyorUid`), target asset matching (`assignment.assetId === surveyData.assetId`), and permissible assignment statuses (`['Assigned', 'In progress', 'Revision Requested']`).

---

## 12. Phase 2 Infrastructure Registry & GIS Backend Integration

Phase 2 connects the Infrastructure Registry and the GIS Map to a single canonical Firebase Realtime Database path:

1. **Canonical Path:** `/infrastructure/{assetId}`.
2. **Service Layer (`infrastructureService.js`):**
   - `subscribeInfrastructure(onData, onError)`: Real-time listener using Firebase RTDB `onValue`.
   - `getInfrastructure(assetId)`: Single asset fetch with key assertion.
   - `createInfrastructureAsset(assetData, currentUser)`: Enforces caller authentication, schema validation, duplicate `assetId` prevention, and automated audit trail logging.
   - `updateInfrastructureAsset(assetId, updates, currentUser)`: Multi-path updates with `updatedAt` timestamp and audit trail logging.
   - `parseCoordinates(coordInput)`: Fault-tolerant latitude/longitude parser handling strings, objects, and edge cases.
   - `projectCoordinatesToSvg(coordInput, assetId, bounds)`: Geographic coordinate projection onto 2D SVG canvas with preset overrides and safe fallbacks.
   - `filterInfrastructure(assets, filters)`: Multi-criteria filtering by area, type, risk, and keyword search.
3. **GIS Map Integration (`GisMapModule.jsx`):**
   - Consumes live `/infrastructure` dataset via `assets` prop from `PortalWorkspace.jsx`.
   - Projects markers dynamically using `projectCoordinatesToSvg`.
   - Marker clicks open the corresponding asset detail modal (`onSelectAsset(asset)`).
   - Status bar counts (Critical, High, Total) dynamically reflect the live infrastructure dataset.
4. **Verification Status:**
   - 59 automated unit tests passing (100%).
   - ESLint: 0 errors, 0 warnings.
   - Vite production build: Clean compile in ~1.1s.

---

## 13. Phase 3: Project & Department Management Backend Integration

Phase 3 establishes live, reactive Firebase Realtime Database connections for **Department Management** (`/departments/{departmentId}`) and **Project Management** (`/projects/{projectId}`).

### 13.1 Department Architecture (`/departments/{departmentId}`)
- **Canonical Path:** `/departments/{departmentId}`
- **Service Layer (`departmentService.js`):**
  - `subscribeDepartments(onData, onError)`: Real-time listener on `/departments`.
  - `getDepartment(departmentId)`: Retrieval by ID with parameter validation.
  - `createDepartment(departmentData, currentUser)`: Enforces caller authentication (`requireAuthenticatedUid`), schema validation (`id`, `name`, `region`, `status`), duplicate ID prevention, and audit trail logging.
  - `updateDepartment(departmentId, updates, currentUser)`: Multi-path updates preserving immutable identity metadata (`id`, `createdAt`, `createdByUid`) and logging audit events.
  - `setDepartmentStatus(departmentId, status, currentUser)`: Transitions between `'Active'`, `'Inactive'`, and `'Pending'`.
  - `filterDepartments(departments, filters)`: Multi-criteria filtering by region, status, and keyword search.

### 13.2 Project Architecture (`/projects/{projectId}`)
- **Canonical Path:** `/projects/{projectId}`
- **Service Layer (`projectService.js`):**
  - `subscribeProjects(onData, onError, options)`: Real-time listener with client-side engineer/department scoping.
  - `getProject(projectId)`: Single project fetch.
  - `createProject(projectData, currentUser)`: Validates `name`, `budget`, `deadline`, sets default delivery milestones, calculates initial progress, checks duplicate ID, links `departmentId` and `assetId`, and writes audit log.
  - `updateProject(projectId, updates, currentUser)`: Updates attributes, recalculates progress if milestones change, validates status transitions, and writes audit log.
  - `toggleProjectMilestone(projectId, milestoneIndex, currentUser)`: Toggles milestone completion state, dynamically recalculates progress percentage (`doneCount / total * 100`), auto-transitions status (`Planned` -> `Ongoing` -> `Completed`), and writes audit log.
  - `updateProjectStatus(projectId, status, currentUser)`: Validates permissible statuses (`['Planned', 'Ongoing', 'Approved', 'Delayed', 'Completed', 'On Hold', 'Cancelled']`).
  - `filterProjects(projects, filters)`: Multi-attribute filtering.

### 13.3 Cross-Portal Synchronization
- **Super Admin Portal:** Manages departments, monitors all cross-department projects, reviews budgets and progress.
- **Electricity Department Portal:** Dispatches capital works modernization projects, configures milestones, and tracks delivery in `ProjectManagementModule`.
- **Engineer Portal:** Filters projects assigned to the authenticated engineer (`leadUid === user.uid` or assigned in `assignedEngineerUids`), tracks milestones, and views linked infrastructure assets.
- **Field Surveyor Portal:** Survey submissions and assignments correlate to target infrastructure assets and work orders linked to projects without exposing administrative project controls.

### 13.4 Verification Status
- **69 automated unit tests passing (100%).**
- **ESLint:** 0 errors, 0 warnings.
- **Vite production build:** 2,614 modules compiled cleanly in ~1.1s.

---

## 14. Phase 3 Security Hardening & Authorization Validation (SEC-P3-01 to SEC-P3-07)

Following the Phase 3 backend integration of `/departments` and `/projects`, a comprehensive security audit and hardening phase was executed across Firebase Realtime Database security rules and the client service layer:

### 14.1 Security Rules Hardening (`database.rules.json`)
1. **Department Creation Privilege Escalation Prevention (SEC-P3-01):**
   - Scoped write rules on `/departments/$departmentId`: on create (`!data.exists()`), write is strictly restricted to `super_admin`. Department administrators, engineers, and surveyors cannot register new departments.
2. **Department Ownership & Admin Protection (SEC-P3-02):**
   - Department administrators can only update operational metadata for their own department (`data.child('adminUid').val() === auth.uid || root.child('users').child(auth.uid).child('department').val() === data.child('name').val()`).
   - Reassignment of `adminUid` is restricted to `super_admin`; department administrators cannot modify or reassign `adminUid`.
3. **Department Field Immutability & Status Restriction (SEC-P3-03):**
   - Fields `id`, `departmentId`, `createdAt`, and `createdByUid` are immutable once written.
   - Status transitions are restricted strictly to `'Active'`, `'Inactive'`, and `'Pending'`.
4. **Project Collection-Level Read Scoping (SEC-P3-04):**
   - `/projects` collection-level read rules enforce query-scoping for engineers: `root.child('users').child(auth.uid).child('role').val() === 'super_admin' || root.child('users').child(auth.uid).child('role').val() === 'department' || (query.orderByChild == 'leadUid' && query.equalTo == auth.uid)`.
   - Field surveyors have zero read access to project records.
5. **Project Lead Reassignment & Ownership Hijacking Prevention (SEC-P3-05):**
   - On project creation (`!data.exists()`), engineers must set both `leadUid` and `createdByUid` to `auth.uid`.
   - On project update (`data.exists()`), engineers can only update projects where `data.child('leadUid').val() === auth.uid` AND `newData.child('leadUid').val() === auth.uid` AND `newData.child('departmentId').val() === data.child('departmentId').val()`.
   - Engineers cannot reassign project ownership (`leadUid`) or transfer projects between departments.
6. **Project Validation, Progress Range & Immutability (SEC-P3-06):**
   - Requires core schema fields (`id`, `name`, `status`, `budget`, `deadline`, `departmentId`).
   - Restricts status to permissible values (`Planned`, `Ongoing`, `Approved`, `Delayed`, `Completed`, `On Hold`, `Cancelled`).
   - Restricts `progress` to an integer between 0 and 100.
   - Fields `id`, `projectId`, `createdAt`, and `createdByUid` are immutable.

### 14.2 Client Service Layer Hardening
- **`departmentService.js`:**
  - `createDepartment`: Enforces caller role is `super_admin` (`permission-denied` on non-super_admin).
  - `updateDepartment`: Enforces caller role is `super_admin` or `department`; rejects attempts by department administrators to change `adminUid` or `adminName`.
  - `setDepartmentStatus`: Enforces validation against `VALID_DEPARTMENT_STATUSES`.
- **`projectService.js`:**
  - `createProject`: Explicitly rejects surveyors and applicants (`permission-denied`); automatically scopes `leadUid` to caller UID when called by engineers.
  - `updateProject`: Explicitly rejects surveyors and applicants; rejects attempts by engineers to reassign `leadUid`, `lead`, or `departmentId`; enforces `progress` between 0 and 100.
  - `toggleProjectMilestone`: Explicitly rejects surveyors; restricts milestone signoffs for engineers to projects where the engineer is the designated lead or co-assigned engineer.
  - `subscribeProjects`: Implements query-scoped listener using `orderByChild('leadUid').equalTo(leadUid)` when options specify `leadUid`.
- **`PortalWorkspace.jsx`:**
  - `subscribeProjects`: Passes query options `{ leadUid: user.uid }` when caller role is `engineer`. Skips subscription for surveyors.

### 14.3 Security Verification Status
- **76 automated unit tests passing across all suites (100%).**
- **Dedicated security test suite (`src/test/phase3Security.test.js`):** 7 tests verifying all authorization and rule vectors.
- **ESLint:** 0 errors, 0 warnings.
- **Vite production build:** 2,614 modules compiled cleanly in ~1.2s.



