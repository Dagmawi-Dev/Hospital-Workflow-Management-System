# Sprint 1 backend foundation

This branch contains the first Express API and MongoDB store for US-01–US-05. The finalized requirements and designs are linked from coordination PR #1.

Use Node.js 22 and npm ci, then npm test. For local development, set NODE_ENV=development, MONGODB_URI and MONGODB_DB in your shell and run npm start. Use a dedicated development database on a replica set or Atlas, since registration, profile updates and sign-in use transactions. The server listens on 127.0.0.1 and defaults to port 3000. Keep development credentials private.

| Method | Endpoint | Access |
| --- | --- | --- |
| POST | /api/session | Sign-in with email and password |
| GET | /api/session | Authenticated role lookup |
| POST | /api/logout | Revoke the current session. Send an empty JSON object. |
| POST | /api/signup | Create a patient account and new linked profile |
| GET | /api/me/patient | Patient's own profile |
| POST | /api/patients | Reception registration |
| GET | /api/patients?q=NAME_OR_ID | Reception search |
| GET, PATCH | /api/patients/:patientId | Reception view or update |
| GET | /api/audit | Administrator audit history |

Patient payloads use fullName, phone and birthDate (YYYY-MM-DD). Profile changes send all three editable fields. Signup adds email and password. Sign in after a successful signup. Use role values patient, reception and admin for the corresponding fictional accounts.

The HTTP tests run with a substitute store. The next integration checkpoint is real MongoDB persistence and rollback, restricted database privileges, demo account provisioning, the React client and the Vercel preview. Record actual results before declaring acceptance.
