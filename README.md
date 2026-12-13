# TenaHub · Hospital Workflow Management System

[Open TenaHub](https://group14-hwms.vercel.app/) · [Desktop and mobile designs](https://www.figma.com/design/PT8NDqmm7CGdH2pM6wpDyS/?node-id=22-64)

Group 14 · Addis Ababa University · CoSc3311

A small outpatient workflow application. Sprint 1 establishes the patient registration and access foundation. Appointment scheduling is deliberately deferred to Sprint 2.

## Scope

- Secure login and logout with server-side sessions.
- Patient self-registration and reception-assisted registration.
- Patient lookup and authorized profile updates.
- Role and record-level access checks.
- Restricted audit history for login attempts and patient record changes.

## Development

Use Node.js 22 and run `npm ci`. Start the API with `NODE_ENV=development`, `MONGODB_URI` and `MONGODB_DB` set in your shell, then run `npm start`. Run `npm run dev` in a separate terminal for the React client. Run `npm test` for the API tests and `npm run build` for the client build.

Use a scoped MongoDB replica-set or Atlas database. For fictional staff accounts, set `DEMO_RECEPTION_PASSWORD` and `DEMO_ADMIN_PASSWORD` privately, then run `npm run seed:demo`. This provisions `reception@example.test` and `admin@example.test`. Existing accounts retain their credentials. Create a fictional patient account through signup.

See [local setup](docs/setup.md), the [API contract](docs/backend-foundation.md), [Sprint 1 requirements](docs/sprint-1.md), [test results](docs/sprint-1-review.md) and [project handover](docs/project-progress.md).

Use only fictional records for development and demonstrations.

Academic prototype, not for clinical or production use.
