# Sprint 2 implementation checkpoint — Parts 1–5

This review branch incorporates Etsegenet's PR #4 and planning PR #5. It retains the existing Sprint 1 session and patient architecture, and builds on PR #4's doctor/appointment endpoints, atomic transaction design, partial unique indexes, audited decisions and notifications. The old automatic date/time generator and broad status endpoint have been replaced to match the Sprint 2 acceptance contract. Do not merge the old PR independently before resolving this integration.

## Implemented
- US-06: admin doctor create/edit, optional validated doctor-account link, explicit future half-hour publication/unpublication.
- US-07: search/filter directory and view published free slots, bounded range and cursor pagination.
- US-08: shared online/phone/walk-in booking with server-derived patient ownership or selected reception patient, canonical UTC timestamps, conditional slot claim and partial unique indexes for doctor and patient time, transaction with audit and notification.
- US-09: admin-only approval/rejection, approved schedule filter, authorized cancellation and bounded expiry processing, pending expiry reclaim at booking.
- US-10: owner-only appointment history and status notifications, reception selected-patient history, all three role flows in React. Status/slot conflicts are surfaced to users. Existing profile and audit workspaces remain.
- Existing secure cookie sessions and same-origin request rules remain in place.

## Contract choices
Prefixed UUID IDs (D-/S-/A-/N-) preserve PR #4's style. Doctor profiles use specialty (not specialization); optional numerical experience/fees are supported but not required or exposed by the new profile form. Status values are lowercase; approved replaces Accepted. New slot IDs replace arbitrary date/time strings. The old availability/status/notification routes are intentionally retired; the existing Vercel catch-all handles the routes described in sprint-2.md. Notification history includes pending requests as well as decisions. No completion endpoint, room assignment, doctor clinical access, SMS/email, or background scheduler in Sprint 2. Pending hold duration is currently a fixed 24 hours or slot start, whichever comes first; cancellation policy, duration and expiry should be confirmed by the Product Owner. Directory hides held slots until expiry processing or a direct stale-slot booking request reclaims them. Pagination uses stable ID ordering, with time displayed in Addis Ababa timezone. There is no automatic background expiry.

No migration or destructive operations were run. PR #4 was not merged into main; if its preview wrote legacy doctor/appointment records, they are not compatible with this contract and must be reviewed/migrated or isolated before acceptance. New directory/appointment lists exclude legacy schema records. Do not delete preview or production data casually.

## Local evidence
- npm test: 6 passing, 1 skipped (four Sprint 1 regression tests, strict input/timezone validation, HTTP flow and simulated transactional store).
- HTTP scenario covers actual application routes against a deterministic transactional substitute: role/ownership denial, account validation, slot publication, duplicate conflict, simultaneous requests, admin decisions, hold release, online/phone/walk-in, notification privacy, expiry and injected audit/notification failures.
- npm run build: TypeScript and Vite passed on Node 24.24.0; target is Node 22.
- Chromium browser smoke with mocked API responses passed for patient, reception and admin at 360px, with no horizontal overflow or browser errors in doctor/appointment screens. This is not a hosted or end-to-end database test.
- A real MongoDB replica-set test is included but not run: the available local MongoDB 8.3.16 binary aborted at startup (CPU discovery assertion in the execution environment). To run it against an isolated local replica set: HWMS_TEST_MONGO_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test. It generates and drops only a random test database. Never use an Atlas/production URI. Specifically verify transaction retries, expiry/reclaim and partial unique indexes against actual MongoDB.

## Remaining gates
Part 6: seed fictional isolated preview fixtures; test real MongoDB concurrency/rollback, target Node 22, run hosted preview role flows and further responsive browser checks. Bereket should review Figma alignment and UI; the shared Figma is not modified in this checkpoint. Record Jira acceptance and update the team mapping if needed. Part 7: independent high-reasoning review, security/performance, and final approval. No production DB operations, main merge or Jira closure performed by this implementation.
