# Sprint 1 review and retrospective

## Review checkpoint

The Class D SRS and Agile plan limit this increment to US-01–US-05. Registration and access decisions are recorded in [Sprint 1](sprint-1.md). The design and coordination branch is under review in [PR #1](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/1). This is a coordination checkpoint. Record the actual sprint review and participant feedback after the live demonstration.

| Evidence to attach | Status at checkpoint |
| --- | --- |
| Implementation PR with source, automated results and genuine contributions | [Draft PR #2](https://github.com/Dagmawi-Dev/Hospital-Workflow-Management-System/pull/2) contains the implementation. Review and merge are pending. |
| US-01 valid and invalid sign-in, logout and invalidated session | Local HTTP test passed with a substitute store. Hosted check pending. |
| US-02 role checks and denial of unrelated patient record access | Local role denial test passed. Verify the full role and record matrix on the hosted app. |
| US-03 both registration paths, generated IDs, invalid and duplicate cases, persistence | Reception registration passed locally with a substitute store. Verify both routes and duplicate handling on Atlas. |
| US-04 authorized search, retrieval and permitted field edits | Local reception workflow passed at mobile and desktop sizes. Verify hosted persistence. |
| US-05 permitted and denied audit events, restricted history, rollback on audit write failure | Local HTTP failure and denial checks passed. Verify live audit history and real MongoDB transaction rollback. |
| Responsive browser run, Vercel commit/build, Atlas connectivity and deployed workflow smoke test | Client build and local responsive smoke passed. [TenaHub](https://tenahub-app.vercel.app/) serves the public UI. Configure a Preview-scoped Atlas connection and verify the API before the live demo. |
| Research findings and genuine group contributions | Add a group-approved summary and links to reviewed PRs. Keep source responses private |

Record the implementation commit, test command or manual steps, environment, observed outcome and unresolved defects for each check.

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
