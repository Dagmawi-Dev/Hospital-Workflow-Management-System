# Sprint 1 · Access and registration

The Class D final SRS and Agile plan define US-01 through US-05 (21 estimated story points over two weeks). The proposal establishes the outpatient registration context. The repository currently has no application acceptance evidence.

| Story | SRS | Acceptance evidence to collect |
| --- | --- | --- |
| US-01 | FR-01, FR-03 | Valid active account signs in. Wrong credentials and inactive accounts fail. Logout revokes the session and expired sessions cannot reach protected endpoints. Sign-in attempts are audited. |
| US-02 | FR-02, ETH-01 | Test server-side role and record checks on every protected route, including a patient requesting another patient's record directly and staff requesting restricted fields. |
| US-03 | FR-04, FR-06 | Both registration paths produce a unique patient ID and dated record. Reception can register a patient without a login account. Invalid input and duplicate cases receive safe feedback. A failed data or audit write returns failure. |
| US-04 | FR-05, FR-06 | Authorized staff can search by ID or name and edit permitted fields. Search returns only permitted fields. Invalid or forbidden updates preserve the previous record. |
| US-05 | FR-24, NFR-ETH-03 | Audit authorized and denied protected changes with actor where known, time, action, subject and outcome. Verify access is restricted and audit failure prevents a protected change from being reported as successful. |

## Finalized Sprint 1 implementation decisions

These decisions resolve SRS A-01 and A-04 for this increment. The acceptance baseline remains US-01–US-05, FR-01–06 and the Sprint 1 portion of FR-24.

### Registration and account linking

- Both registration paths require full name, phone number as the contact field, and date of birth as the minimum demographic field. Trim names without restricting them to ASCII. Normalize and validate phone numbers, and store birth date as a valid calendar date without a time zone. Reject future dates. The server generates the immutable unique patient ID and creation/update timestamps.
- Patient self-registration additionally requires an individual sign-in email and password. Normalize the email for uniqueness and hash the password. Create the user, patient profile, one-to-one link and audit event in one transaction. A failed attempt leaves no partial account or profile.
- Reception-assisted registration creates a patient profile with no account link. Reception enters no credentials. Patients cannot claim an existing profile by typing a patient ID, name, phone number or birth date. Linking an already registered record requires a future verified identity workflow. In Sprint 1 route those users to reception for assisted service.
- Apply database uniqueness to patient IDs, normalized login emails and active account-to-profile links. Check exact normalized name, birth date and phone matches as potential duplicate profiles. Handle concurrent duplicates consistently, keep repeat submissions from creating another record, and never auto-link on a match. Authorized reception can locate an existing match. Public signup gets generic failure feedback without any patient record or account-existence details.

### Role permissions

| Role | Allowed in Sprint 1 |
| --- | --- |
| Patient | Self-register, sign in/out and view only the profile linked to the authenticated account. |
| Reception | Sign in/out, register patients, search by exact ID or by name, view basic profiles and correct full name, phone and birth date. Search results show patient ID and full name. Open the permitted record to see the other fields. |
| Hospital administrator | Sign in/out and read restricted audit events. No patient search or profile updates through the administrator role. |
| Other staff | Active provisioned accounts can sign in/out. No Sprint 1 patient-record or audit permissions. |

Use server-side session identity and role/record checks on every protected route. Derive patient ownership from the stored link. Reject changes to patient ID, account link, role and timestamps through profile updates. Check role before reading patient contents. Audit sign-in attempts and permitted or denied protected changes using actor where known, action, target reference, timestamp and outcome. Keep credentials, session tokens and patient field values out of audit events. Commit the permitted mutation with its audit record, or fail the operation. A denied request stays denied even if its audit write fails. Record the audit write failure without leaking protected data.

### Deployment configuration

Use the existing `kokeb-academy/group14-hwms` project, Node.js 22, a React/TypeScript client and same-origin Express API under `/api`. Keep `main` as production and verify a branch preview first. Set the build and output paths after the implementation establishes the actual repository layout. Use HTTPS and server-side revocable sessions with Secure, HttpOnly, SameSite cookies in deployed environments. Keep secrets server-side and out of git.
 
The production `MONGODB_URI` is already configured for the Atlas Group14-HWMS project. Use the `hwms` database in production and a separate `hwms_preview` database with scoped preview credentials for preview. Verify actual privileges and Atlas network connectivity before deploying the demo. If preview credentials are unavailable, run integration locally and keep hosted preview acceptance pending. Use synthetic seed records only. Run a sanitized readiness check, exercise the five story flows on the preview, and record the commit, deployment URL, results and any pending checks before production.


## Implementation handoff

1. Follow the local AGENTS.md and confirm the implementation branch starts from current main. Use this decision record from draft PR #1 while it is under review.
2. Implement the data constraints, sessions and authorization first. Then connect reception registration, patient signup, lookup, profile updates and audit history to the editable Figma flows.
3. Test both registration paths, duplicate and retry behavior, cross-patient access, forbidden writes, session revocation and audit-write rollback. Record responsive checks and deployed smoke results in the implementation PR.

Use a separate implementation branch from current main and open a pull request with actual changes and test evidence. Keep patient profiles separate from sign-in accounts. Use revocable server-side sessions and enforce permissions and field filtering in Express. Save the permitted patient change and its required audit event atomically. Keep preview and demo data fictional. Record decisions, test commands and outcomes in the pull request and handover.

[Editable Sprint 1 designs](https://www.figma.com/design/PT8NDqmm7CGdH2pM6wpDyS/?node-id=5-2)

## Demo rehearsal

| Time | Show |
| --- | --- |
| 0:00–0:40 | Sprint goal, five stories and actual test progress |
| 0:40–1:00 | Sign in with a fictional reception account |
| 1:00–1:40 | Search first, open registration, demonstrate validation, save and capture the patient ID |
| 1:40–2:10 | Search by the new ID, update a permitted field and verify the value persisted |
| 2:10–2:30 | Test a forbidden request, then open audit history with an authorized account |
| 2:30–3:00 | Show test evidence and state the remaining work |

Use the Figma prototype for a design rehearsal. Use the deployed application for acceptance only after verifying persisted registration, authorization, audit and logout. Record responsive checks, peer review and the Product Owner demo before marking work complete.
