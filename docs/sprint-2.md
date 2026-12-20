# Sprint 2 — Doctor directory and appointments

Planning checkpoint: 20 December 2026. Scope: US-06–10 (24 points), Jira HWMS-25–29 and HWMS-48. This is a proposed implementation contract, not a claim that Sprint 2 has been delivered.

## Baseline inspection

Reviewed main at commit [4205a4d](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/commit/4205a4d4b909c882e24b7f19cccbac939f659cf9), including the merged account/profile UI (PR #3). Current application uses React/TypeScript, Express, MongoDB native driver and same-origin Vercel API routing. Core files: `client/src/main.tsx`, `server/app.cjs`, `server/security.cjs`, `server/store.cjs`, `api/[...route].js`, `tests/api.test.cjs`. No doctor or appointment routes or collections in the inspected application. Keep the existing server-side revocable cookie sessions, scrypt, role checks, separate account/patient profiles, patient IDs and audit transactions.

Local workspace copies of the core source, tests, build configuration and lockfile matched the GitHub blob SHAs. Baseline: `npm test` passed 3/3; `npm run build` passed. Local Node 24.24.0 was used with installed lockfile dependencies; the repository targets Node 22, so repeat on Node 22 for release. The tests use substitute stores; neither live Atlas nor hosted acceptance was rechecked here. Previous Sprint 1 hosted role/audit checks remain recorded in [the review](sprint-1-review.md).

Sources: Group 14 SRS §3.2.2 (FR-07–14), BR-03–06, VT-03–05, NFR-5.2; Agile backlog US-06–10; updated TenaHub Sprint 1–5 developer mapping. CuraLink reference models/controllers and UI are useful for workflow layout; its separate date/time strings, caller-provided doctor name, unrestricted status strings and booking writes are not a concurrency or authorization design to copy. No Mongoose, JWT, payment, chatbot, diagnosis or laboratory expansion in this sprint.

## Traceability and acceptance

| Jira/story | Requirements | Points | Acceptance |
| --- | --- | ---: | --- |
| HWMS-25 / US-06 | FR-08 | 5 | Admin creates/updates doctors and published availability; protected changes audited. |
| HWMS-26 / US-07 | FR-07 | 3 | Patient/reception directory shows doctor ID, name, specialty and selectable future free slots. |
| HWMS-27 / US-08 | FR-09, 10, 13 | 8 | Online/phone/walk-in requests share one reservation mechanism; exactly one success and one 409 for two simultaneous valid requests to the same slot. Valid cancellation/expiry releases hold. |
| HWMS-28 / US-09 | FR-11, 12 | 5 | Admin sees pending requests, approves or rejects; approval retains slot, rejection releases it; approved schedule derived from records. |
| HWMS-29 / US-10 | FR-14, appointment portion of FR-25 | 3 | Patient sees own history and in-app decision including confirmed date/time; reception relays selected patient's details after identity verification. |
| Total | | 24 | All acceptance evidence recorded before Jira closure. |

## Architecture and data

Keep one application and one database. Organize the new backend as a small appointment module (validation/route handlers and persistence methods), integrated with `createApp` and `createStore` rather than duplicating authentication or rewriting Sprint 1. Extract new UI into focused components under `client/src/` and add workspace navigation in main.tsx. Keep the existing `/api` helper and error shape; no new runtime dependency anticipated. Provision new collections/indexes through the existing store.init path before any new route writes.

| Collection | Core fields and indexes |
| --- | --- |
| doctors | doctorId (server-generated UUID, unique), optional accountId linked only to an existing active doctor account (unique sparse; omit if not linked), fullName, specialty, normalized specialty/name search fields, createdAt, updatedAt. Index specialty/name for directory. Admin manages profile; no general account-provisioning UI until Sprint 4. Seed fictional doctor accounts for future Sprint 3; no doctor patient access yet. |
| availabilitySlots | slotId (unique UUID), doctorId, startAt (BSON Date), endAt, published, activeAppointmentId (null when free), createdAt, updatedAt. Unique (doctorId,startAt); index (doctorId,published,startAt). Time key immutable; unpublish an unoccupied slot and create a new one to change its time. No deletion of historical records. |
| appointments | appointmentId (unique UUID), patientId (existing P-... identifier), doctorId, slotId, startAt/endAt snapshot, channel (online/phone/walk-in), status, active boolean, requestedBy (session actor), createdAt/updatedAt, optional pendingExpiresAt, decisionBy/decisionAt. Partial unique index on (doctorId,startAt) where active=true; index patientId+startAt and status+startAt, doctorId+status+startAt. No sensitive profile data or caller-provided names. |
| appointmentNotifications | notificationId (unique UUID), appointmentId, patientId, type (approved/rejected/cancelled/expired), status, startAt, createdAt. Index (patientId,createdAt); event uniqueness per appointment and transition. Patient access resolved via account's linked patientId, so reception-created profiles without accounts can still have status history. Notification acknowledgement/general notification center deferred. |
| audit | Reuse existing restricted audit collection: actor, action, target reference, timestamp, outcome. No credentials, free-text clinical data or patient field values. |

## Policy decisions proposed for Product Owner agreement

SRS leaves slot duration and cancellation/expiry policy unresolved. Defaults for this prototype (confirm in Jira before acceptance):
- 30-minute fixed, non-overlapping slots aligned to :00 or :30 Addis Ababa local time. API accepts explicit ISO-8601 zone/offset, converts to UTC and validates actual future instants and alignment; UI displays Africa/Addis_Ababa (UTC+03:00). Slot end derived server-side, not accepted from client.
- Pending holds expire after a configurable 24 hours or at slot start, whichever is earlier. Approval requires pending, unexpired, future appointment. Approved future appointments do not expire automatically. Never use TTL indexes to delete appointments or history.
- Patients may cancel their own future pending/approved requests; authorized reception may cancel on the selected patient's behalf after identity verification; admin may cancel future appointments. Record actor and reason code if needed, not clinical details. Approval/rejection is admin-only. Terminal states cannot reopen. Rescheduling is FR-27, outside this sprint.
- Expiry is an audited state transition, not a deletion: provide bounded admin expiry processing, and safely reclaim an expired hold at booking time if necessary. Directory excludes occupied slots until released; administrator UI exposes expired pending holds and a permitted sweep action. Any later recurring job must use the same transition and be separately confirmed on Vercel. Do not claim automatic background expiry without a scheduled worker.

## Reservation invariant and state machine

A published future availability slot is selectable only if it has no active appointment. Pending and approved appointments retain the exact slot; rejected, cancelled and expired appointments release it.

```mermaid
stateDiagram-v2
    [*] --> pending: reserve
    pending --> approved: admin approves
    pending --> rejected: admin rejects
    pending --> cancelled: authorized cancellation
    pending --> expired: configured expiry
    approved --> cancelled: authorized future cancellation
```

Booking must use one MongoDB transaction, on a replica set:
1. Authenticate, validate body/role/channel; derive patient identity from session for online or use a verified patient ID for reception. Never trust supplied actor/account/role/status.
2. Read the referenced patient, doctor and matching slot, validate future/published slot. Atomically claim the slot using a conditional update with `activeAppointmentId: null`, and include published/start time predicates. If expired, transition the old pending reservation with the same transactional rules before reclaiming. A competing slot edit/booking touches the same slot document and triggers conflict/retry.
3. Insert pending appointment with active=true; the partial unique index independently prohibits two active bookings on doctor/time. Insert audit in same transaction. Return 201 only after commit; return domain-specific 409 for slot conflicts, not the existing patient-duplicate error.
4. For each decision/cancel/expiry, compare-and-set current allowed appointment status (and expiry/future conditions as applicable), update active flag and the matching slot claim, append audit and notification in the same transaction. On approval keep the claim. Release only when the slot points to this appointment. No successful response if any write fails. Retry transient conflicts using MongoDB transaction behavior; no external side effects inside retried transactions.

The claim plus partial unique index is a deliberate consistency safeguard. Test competing requests against a real isolated replica set, not only a fake store. Stale UI results are never proof of availability: handle 409 by refreshing and asking for another slot.

## API contract

All routes are under /api; preserve JSON error shape {error: string}, 401 no session, 403 wrong role, 404 absent/out-of-scope record, 400 invalid input, 409 stale/conflict, 503 storage failure. Validate identifiers, date ranges, enumerations and body allowlists; cap response and query sizes (default 50, max 100, stable cursor/order); do not return password hash, account credentials, token or unnecessary patient details. Use existing secure cookie and same-origin JSON handling; allow role lists in access helper without weakening existing single-role checks. Protected writes audit success atomically and denied access where actor/target are known.

| Method / path | Role | Request / response |
| --- | --- | --- |
| POST /doctors | admin | {fullName,specialty,accountId?} → 201 doctor summary |
| PATCH /doctors/:doctorId | admin | {fullName?,specialty?,accountId?} → updated summary; validate account link, no role changes |
| GET /doctors?q=&specialty=&cursor= | patient, reception, admin | {items:[{doctorId,fullName,specialty}],nextCursor}; admin sees own management fields only as needed |
| POST /doctors/:doctorId/slots | admin | {startAt} → 201 {slotId,doctorId,startAt,endAt,published}; publish by default |
| PATCH /doctors/:doctorId/slots/:slotId | admin | {published:boolean} → edited slot; conflict if attempting to unpublish an occupied slot |
| GET /doctors/:doctorId/slots?from=&to= | patient, reception, admin | Bounded (max 31 days), future published/free slots for patient/reception; admin can see occupied/unpublished states for management |
| POST /appointments | patient, reception | {doctorId,slotId,channel,patientId?}. Patient channel online, profile derived from session; reject explicit patientId on patient request. Reception channel phone/walk-in, valid patientId required. Identity verification by reception UI/process. → 201 appointment DTO |
| GET /me/appointments?cursor= | patient | Own appointments only (includes terminal history), doctor display name, date/time, status. |
| GET /patients/:patientId/appointments?cursor= | reception | Selected patient's history after permitted lookup; no unrelated bulk access. |
| GET /appointments?status=pending&cursor= | admin | Pending requests and minimal references (patient ID/name, doctor ID/name, slot, status); status filter permits approved schedule view and terminal history. |
| PATCH /appointments/:appointmentId/decision | admin | {decision:"approved"\|"rejected"} → updated DTO; pending only |
| POST /appointments/:appointmentId/cancel | patient owner, reception, admin | {} (or allowed reason code) → cancelled DTO; permitted future requests only |
| POST /appointments/expire | admin | {} → bounded count of expired pending holds; idempotent maintenance |
| GET /me/appointment-notifications?cursor= | patient | Own status messages only; approved messages include confirmed time; reception reads status from selected patient history |

Appointment DTO: appointmentId, patientId (own or permitted), doctorId, doctorName (server-resolved), startAt,endAt,status,channel,createdAt,updatedAt; include minimal patient name only for permitted admin/reception contexts. Doctor-specific clinical workspace and patient access begin in Sprint 3 (FR-15/16); approved appointment records already provide the source of truth for that schedule. No reminder SMS/email/telephony integration.

## UI and role flows

- Admin: existing Audit navigation preserved; add Doctors (profile create/edit), Availability (date/time publish/unpublish, occupied states), Appointments (pending decision queue, approved schedule, expiry action).
- Reception: existing patient search/profile preserved; select verified patient, browse doctors, choose slot, specify phone/walk-in, submit, read status/history and relay confirmed time.
- Patient: existing profile preserved; add Doctors, Book appointment, My appointments and status notifications; show empty, loading, error, pending/approved/rejected/cancelled/expired states; refresh after conflict or decision.
- Bereket leads shared Figma and visual consistency, including desktop/mobile, error feedback, accessible labels and history navigation. Keep fictional data only. No full UI redesign or copying proprietary assets.

## Implementation sequence and review gates

| Part | Proposed branch/PR | Scope | Recommended model |
| --- | --- | --- | --- |
| 1 | sprint-2/architecture | Baseline and this contract; no application changes | Medium |
| 2 | sprint-2/doctors | Doctor/slot persistence, indexes, validation/admin/directory APIs and tests | Instant |
| 3 | sprint-2/reservations | Atomic booking, patient/reception ownership, real DB concurrency tests | Medium |
| 4 | sprint-2/decisions | Decision/cancellation/expiry, notification and audit transactions, status/schedule APIs | Instant + Medium review |
| 5 | sprint-2/frontend | All three role flows, directory/filters, responsive UI, Figma alignment | Instant |
| 6 | sprint-2/integration | Merge integration on a review branch, seed demo fixtures, docs, regression and preview rehearsal | Instant |
| 7 | review/final | High-reasoning security, concurrency, performance and regression review; follow-up PR only if changes needed | High |

These are review units; Part 1 is a documentation PR. For dependent work, create each feature branch from the accepted predecessor (or a designated integration branch), and target its actual base so PRs stay reviewable. Rebase when accepted predecessors merge. Only Dagmawi approves/merges main; no direct pushes to main. Keep existing seven-person mapping: Elianna data/directory APIs; Fenet directory UI; Gelila workflow UI; Etsegenet backend security/booking; Bereket UI/Figma; Bezawit Jira coordination; Dagmawi product decisions/integration. Actual contributions should be represented accurately.

## Testing and release criteria

- Existing 3 Sprint 1 tests and frontend build remain passing. Repeat in Node 22 and exact locked dependencies.
- Test invalid doctor/slot references, unknown fields, malformed/ambiguous dates, past slots, duplicate doctor/time, occupied slot unpublish, invalid role and owner access. Directory returns only free published future slots. Verify phone/walk-in use the same reservation method as web.
- VT-03: online, phone and walk-in separate valid slots save pending once. VT-04: use two independent simultaneous sessions with a real MongoDB replica set; exactly one 201, one 409, one active DB record and one claim. Race a booking against slot edit and decision against cancellation/expiry; verify consistent results.
- VT-05: approve retains slot and updates approved schedule, reject/cancel/expire releases; terminal/duplicate decision blocked; patient sees own notifications and confirmed date/time; unauthorized unrelated patient cannot see history or notifications.
- Inject audit/notification failures: roll back appointment, claim, and decision changes; no false success. Test query bounds and indexes, session expiry/revocation, receipt of 409 and responsive UI at 360px.
- Seed fictional accounts/profiles only in isolated development/preview DB. Existing deploy adapter uses hwms in production and hwms_preview otherwise; verify preview credentials are scoped, indexes initialize, and health check succeeds before a demo. Never run destructive schema or test operations against production. Repeat signed-in Sprint 1 role/audit checks from previous review.
- Collect test output, screenshots of each role, Jira acceptance evidence and Figma links. No Sprint 2 acceptance claim until tests and Product Owner review pass; no assertion of reduced waiting time without measured baseline.

Next: implement Part 2 against these contracts. Confirm proposed duration/cancellation/expiry rules with Product Owner before accepting FR-13.
