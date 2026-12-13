# Project progress and handover

Last updated: December 13, 2026

## Project

Group 14 — Hospital Workflow Management System (CoSc3311, Addis Ababa University).

The product addresses outpatient coordination and unnecessary waiting. This increment establishes the registration and access foundation. Work is limited to Sprint 1; appointment scheduling, laboratory workflows, payments, chatbots and advanced analytics are deferred.

## Project locations

- Repository: https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System
- Deployment project: https://vercel.com/kokeb-academy/group14-hwms
[Open TenaHub](https://group14-hwms.vercel.app/) · [Desktop and mobile designs](https://www.figma.com/design/PT8NDqmm7CGdH2pM6wpDyS/?node-id=22-64)
- Database: separate MongoDB Atlas project, Group14-HWMS; use the hwms database.

Access to these resources requires authorized accounts. Do not include credentials, private research responses, student IDs, or actual patient information in this public repository.

## Current status

[Implementation PR #2](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/2) merged into main. The production readiness endpoint returned HTTP 200 on December 13. The [Sprint 1 review](sprint-1-review.md) distinguishes local testing from hosted checks. Use fictional records only.

## Sprint 1 work

| Story | Deliverable | Status |
| --- | --- | --- |
| US-01 | Secure sign-in and sign-out | Verified on preview |
| US-02 | Role and record-level authorization | Local checks passed, hosted role checks remain |
| US-03 | Patient registration with unique ID, including reception-assisted registration | Both paths verified on preview |
| US-04 | Authorized patient search, view and profile updates | Search and edit verified on preview |
| US-05 | Audit events for permitted and denied protected changes | Local checks passed, hosted admin review remains |

## Follow-up

- Verify the signed-in role matrix and administrator audit screen on the preview.
- Record team feedback, contributions and retrospective outcomes.
- Review the production database privileges and broad Atlas network access before the temporary network rule expires on December 17.
- Use [setup instructions](setup.md) and [the Sprint 1 decisions](sprint-1.md) for future pull requests.

<details>
<summary>Earlier development checkpoints (superseded)</summary>

## Coordination milestone · December 10, 2026

- Cross-checked US-01–US-05 against the Class D SRS and Agile plan. See [Sprint 1 acceptance and demo checks](sprint-1.md). See the finalized A-01 and A-04 implementation decisions in the same document.
- Added 13 editable Figma frames for sign-in, signup, reception, patient search, registration, profile, administration, auditing and feedback, including a mobile sign-in frame. Verified all 28 prototype destinations and both flow starts through the design file. Full mobile flows and interactive browser rehearsal remain pending.
- Confirmed Vercel project access and two production deployments sourced from this GitHub repository. The latest observed deployment built handover commit fd45795. No application deployment or Atlas runtime test was performed.
- Added [setup notes](setup.md). The next implementation milestone is a reviewed pull request covering authentication, patient records and audit persistence with actual test results. Keep implementation on a separate branch to avoid conflicts with coordination changes.

## Finalized decisions and implementation handoff · December 10, 2026

- Registration requires full name, phone number and date of birth. The server generates the patient ID and timestamps. Self-signup adds individual email/password credentials and links only the newly created profile. Reception creates profiles without accounts. There is no public claim or automatic link to an existing record.
- Patients view their own linked profiles. Reception registers, searches and updates permitted basic fields. Hospital administrators read audit events. Other staff receive no Sprint 1 patient-record or audit permissions.
- Use the existing Vercel project with a same-origin client and API. Production uses Atlas `hwms`; preview requires scoped credentials and `hwms_preview`. Application deployment, runtime DB connectivity and deployment acceptance remain pending.
- Updated the editable registration and signup screens, patient and administrator views, and search result fields. Verified prototype destination references. Browser rehearsal remains pending.
- Local development setup and AGENTS.md were reported complete. Start implementation on a separate branch from current main and use [the Sprint 1 decision record and acceptance checklist](sprint-1.md) from draft PR #1. Follow the local AGENTS.md. Submit actual tests and deployment results in the implementation PR.

## Design and acceptance checkpoint

- Added editable mobile flows through patient signup, reception registration and search, profile editing, and administrator audit history. Added reusable buttons, form fields and a patient result row, plus desktop editing, invalid input, empty results and save/sign-in failure states. All 60 prototype destinations resolved in the design file. Browser rehearsal is pending.
- Repository verification found main and the coordination branch, with no application implementation branch or shared AGENTS.md visible. Keep application work on its own branch. The local development environment and AGENTS.md have been reported ready.
- Vercel has built coordination previews from documentation commits. Application deployment, Atlas access verification and end-to-end acceptance remain pending until the implementation PR is available. See [review and evidence checklist](sprint-1-review.md).

## Backend implementation started

[Draft PR #2](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/2) contains the Express routes, MongoDB store and first tests on `sprint-1/foundation`. Use that branch as the shared backend baseline. The local suite passed two tests covering field validation and HTTP session, role and audit-failure behavior with a substitute store. MongoDB transactions, frontend integration, browser checks and Vercel application acceptance remain pending.

## React integration and preview checkpoint

- [Draft PR #2](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/2) now contains the React workflows, Express API, MongoDB store, fictional staff provisioning and Vercel build configuration.
- Node.js 22 build and two API/validation tests passed. A 390 px local Chromium run exercised invalid and valid sign-in, empty search, registration, lookup, editing and logout against the Express API with a substitute store. A disposable local MongoDB replica set could not start in the execution environment. Live persistence and transaction rollback remain unverified.
- The application preview at commit `f325e50` reported READY and served the app shell with HTTP 200. Its readiness endpoint returned HTTP 503. The only configured MONGODB_URI has Production scope. To verify hosted workflows, configure a dedicated Preview connection scoped to `hwms_preview`, redeploy, check readiness and provision fictional accounts. Production deployment remains pending.
- The existing Figma file now includes navigable invalid sign-in, validation, empty search and save failure examples. Verified 64 prototype destinations and both flow starts. Figma browser rehearsal remains pending.

## TenaHub interface refresh

The application preview uses a temporary deployment URL. The account screens use a light-blue navigation bar and centered forms. Signed-in workflows use role-specific navigation and responsive tables. The browser tab uses the TenaHub favicon. Node.js 22 build, both existing tests and desktop and mobile reception browser checks passed with a substitute store. Hosted workflow acceptance still requires the Preview-scoped database connection.

## Sprint 1 closeout checkpoint

1. Preview database: checked the current deployment at the temporary preview. The readiness endpoint returned HTTP 503 and Vercel lists MONGODB_URI for Production only. The Atlas management session requires sign-in before a scoped Preview connection can be provisioned.
2. Acceptance: the client build, two automated tests and desktop and mobile Chromium reception checks passed locally with a substitute store. Live registration, authorization, audit, persistence and rollback checks still require the Preview database.
3. Closeout: coordination PR #1 and implementation PR #2 remain open. The demo run sheet and acceptance checklist are in [Sprint 1 review](sprint-1-review.md). Complete live acceptance before merging implementation and showing it as done.

## Preview database connected · December 11, 2026

- Atlas Cluster0 is active. The Sprint 1 Vercel Preview branch has a sensitive database credential restricted to readWrite on hwms_preview. Preview /api/health returned HTTP 200 with the connected database. Production kept its existing configuration.
- Live verification found Vercel returned 404 on nested patient routes. The implementation branch now has explicit entry points. On the rebuilt preview, the self-profile and patient-record URLs returned the application's HTTP 401 for a signed-out request. Search and audit also returned 401 on the database-connected preview.
- Added fictional reception and administrator fixtures to hwms_preview. A separate acceptance runner was redirected to Vercel Authentication. Full signed-in workflow, persistence and forced rollback verification remain pending. Keep the implementation PR open until those checks and review are complete.
- Atlas still lists an unused scoped preview database user from the first provisioning attempt. The deployed preview uses the separate tenahub_preview_app user. The existing production database user has a wider role than the preview user and should be reviewed before release.

</details>
