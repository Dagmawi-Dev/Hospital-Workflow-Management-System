# Sprint 1 setup

The planned stack is Node.js 22, React with TypeScript, Express and MongoDB. Add reproducible install, seed and test commands when the application lands.

The existing Vercel project is [group14-hwms](https://vercel.com/kokeb-academy/group14-hwms). GitHub production deployments were observed from main of this repository. A ready build of the handover commit is deployment wiring evidence only.

Use the existing Atlas Group14-HWMS project and the hwms database. Keep MONGODB_URI server-side in Vercel and local secrets outside git. Verify runtime connectivity with a sanitized readiness check before running the deployed demo. Confirm database permissions and the temporary network access expiration with the project owner.

Before production deployment, verify the application build and API routing on a preview, confirm its database isolation and seed only fictional records. Check sign-in, session revocation, assisted registration, permitted search/update, denied access and restricted audit history against the exact deployment being demonstrated.
