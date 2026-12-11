# Sprint 1 review and retrospective

## Review checkpoint

The Class D SRS and Agile plan limit this increment to US-01–US-05. Registration and access decisions are recorded in [Sprint 1](sprint-1.md). The design and coordination branch is under review in [PR #1](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/1). This is a coordination checkpoint. Record the actual sprint review and participant feedback after the live demonstration.

Implementation verified against foundation commit `2da2b6b2dc0803f9c4764b04db80f614adc18b50` on December 11, 2026. The [deployed preview](https://group14-hwms-anphqsbz2-kokeb-academy.vercel.app/) uses the Atlas preview database. The preview health endpoint reported ready. After sign-out, the session lookup, patient self-profile, reception search and audit endpoints each returned the application's sign-in-required response. The shared Figma file includes [the current desktop and mobile screens](https://www.figma.com/design/PT8NDqmm7CGdH2pM6wpDyS/?node-id=22-64) with 20 editable frames and 70 checked prototype links.

| Story | Verified | Remaining preview evidence |
| --- | --- | --- |
| US-01 · Sign-in and sessions | Reception sign-in, failed sign-in and sign-out observed on the preview. Atlas no longer contained the test session after sign-out. Isolated MongoDB passed inactive accounts, expired sessions and logout replay rejection. | Repeat inactive and expired-session checks on the preview if required for hosted sign-off. |
| US-02 · Role and record access | An isolated MongoDB replica set passed the role checks, including patient ownership, cross-patient rejection and restricted audit access. | Exercise the signed-in preview role matrix. |
| US-03 · Patient registration | Both paths generated IDs and persisted fictional records in Atlas. The preview blocked a future birth date and rejected duplicate self-signup without creating a second account. Isolated MongoDB passed both duplicate paths and audit-failure rollback. | Repeat assisted duplicate and invalid registration cases on the preview if required for hosted sign-off. |
| US-04 · Search and profile updates | Reception found the record by ID and name, changed the phone and reopened it. Atlas contained the updated value. Isolated MongoDB confirmed invalid or forbidden edits preserved the original record. | Repeat negative edit checks on the preview if required for hosted sign-off. |
| US-05 · Audit history | Atlas contained permitted registration and update events and denied sign-ins. The isolated replica set verified admin-only audit access and rolled back updates and both registration paths when audit writes failed. | Open the audit UI as administrator and verify restricted access for other preview roles. |
| Build and responsive behavior | `npm test` and `npm run build` passed. Chromium checks passed at 390px and 1280px against the Express API and an isolated MongoDB 7.0.24 replica set. Covered public landing, self-signup and own-profile display, inactive and wrong-password rejection, reception create/search/edit/duplicate rejection, the save-failure message with successful database rollback, administrator audit and refresh, other-staff access denial, and logout. No page-wide horizontal overflow occurred on the checked screens, and no uncaught browser errors were observed. | Record any feedback from the group demonstration. |

[Draft implementation PR #2](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/2) remains open for review. The team review, participant feedback, genuine contributions and retrospective should be recorded after the group demonstration. Before production, review the production database credential scope and the broad Atlas network entry.

## Retrospective notes

- Keep requirements, design and implementation decisions in the shared repository so the implementation branch can reference the same baseline.
- Capture code, local test output and review evidence as early as possible. Ready deployment status alone does not demonstrate acceptance.
- Add team feedback and agreed follow-up actions after the review. Keep appointment and scheduling objectives in the next sprint.

## Three-minute demonstration

| Time | Narration and action |
| --- | --- |
| 0:00–0:25 | Explain the waiting problem, cite one group-verified research finding if available and state the Sprint 1 goal. |
| 0:25–0:45 | Show the Figma flow alongside the working Vercel app and explain the reception and patient paths. |
| 0:45–1:05 | Sign in with a fictional reception account and show its permitted workspace. |
| 1:05–1:45 | Search before creating a patient, show one validation message, save and read the generated patient ID. |
| 1:45–2:15 | Search by that ID, edit one permitted field and reopen it to show persistence. |
| 2:15–2:40 | Demonstrate a denied action with an unprivileged account and view the audit entries as administrator. |
| 2:40–3:00 | Show the implementation PR and actual test evidence. Close with the next sprint's appointment objectives. |

Use the deployed build as the primary demo once it passes the smoke checks. The editable Figma prototype can support a rehearsal while the application checks are pending.
