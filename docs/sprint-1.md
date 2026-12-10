# Sprint 1 · Access and registration

The Class D final SRS and Agile plan define US-01 through US-05 (21 estimated story points over two weeks). The proposal establishes the outpatient registration context. The repository currently has no application acceptance evidence.

| Story | SRS | Acceptance evidence to collect |
| --- | --- | --- |
| US-01 | FR-01, FR-03 | Valid active account signs in. Wrong credentials and inactive accounts fail. Logout revokes the session and expired sessions cannot reach protected endpoints. Sign-in attempts are audited. |
| US-02 | FR-02, ETH-01 | Test server-side role and record checks on every protected route, including a patient requesting another patient's record directly and staff requesting restricted fields. |
| US-03 | FR-04, FR-06 | Both registration paths produce a unique patient ID and dated record. Reception can register a patient without a login account. Invalid input and duplicate cases receive safe feedback. A failed data or audit write returns failure. |
| US-04 | FR-05, FR-06 | Authorized staff can search by ID or name and edit permitted fields. Search returns only permitted fields. Invalid or forbidden updates preserve the previous record. |
| US-05 | FR-24, NFR-ETH-03 | Audit authorized and denied protected changes with actor where known, time, action, subject and outcome. Verify access is restricted and audit failure prevents a protected change from being reported as successful. |

Open Product Owner decisions from the SRS include minimum registration fields and account linking (A-01), as well as staff permissions and deployment configuration (A-04). Confirm these before treating prototype fields and role labels as acceptance criteria.

## Implementation handoff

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
