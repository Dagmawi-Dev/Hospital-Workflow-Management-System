# Sprint 1 backend foundation

The Express API and MongoDB store implement [Sprint 1](sprint-1.md) stories US-01 through US-05.

Use Node.js 22 and npm ci, then npm test. For local development, set NODE_ENV=development, MONGODB_URI and MONGODB_DB in your shell and run npm start. Use a dedicated development database on a replica set or Atlas, since registration, profile updates and sign-in use transactions. The server listens on 127.0.0.1 and defaults to port 3000. Keep development credentials private.

| Method | Endpoint | Access |
| --- | --- | --- |
| POST | /api/session | Sign-in with email and password |
| GET | /api/session | Authenticated role lookup |
| POST | /api/logout | Revoke the current session. Send an empty JSON object. |
| POST | /api/signup | Create a patient account and new linked profile |
| GET | /api/me/patient | Patient's own profile |
| PATCH | /api/me/patient | Patient updates their linked profile using the current session. Accepts phone, optional gender and photo. |
| POST | /api/patients | Reception registration |
| GET | /api/patients?q=NAME_OR_ID | Reception search |
| GET, PATCH | /api/patients/:patientId | Reception view or update |
| GET | /api/audit | Administrator audit history |

Patient payloads use fullName, phone and birthDate (YYYY-MM-DD). Reception changes send all three basic fields. Both editors support optional gender and a 256 × 256 JPEG data URL. An empty photo string removes it. Use fictional images only. Signup adds email and password. Sign in after a successful signup. Use role values patient, reception and admin for the corresponding fictional accounts.

The HTTP tests run with a substitute store. See the [review](sprint-1-review.md) for MongoDB rollback tests, browser checks and hosted results.
