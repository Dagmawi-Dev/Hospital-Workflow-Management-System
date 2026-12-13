# Sprint 1 setup

Use Node.js 22 and run `npm ci` from the repository root. Set `NODE_ENV=development`, `MONGODB_URI` and `MONGODB_DB` in your shell for an isolated MongoDB replica set. Start Express with `npm start` and run `npm run dev` in another terminal. See the [README](../README.md) for fictional staff setup. Run `npm test` and `npm run build` before submitting changes.

The existing Vercel project is [group14-hwms](https://vercel.com/kokeb-academy/group14-hwms). The main branch deploys to [TenaHub](https://group14-hwms.vercel.app/). Check [API readiness](https://group14-hwms.vercel.app/api/health) after deployment.

Use the existing Atlas Group14-HWMS project and the hwms database. Keep MONGODB_URI server-side in Vercel and local secrets outside git. Verify runtime connectivity with a sanitized readiness check before running the deployed demo. Confirm database permissions and the temporary network access expiration with the project owner.

Before production deployment, verify the application build and API routing on a preview, confirm its database isolation and seed only fictional records. Check sign-in, session revocation, assisted registration, permitted search/update, denied access and restricted audit history against the exact deployment being demonstrated.
