# Testing

## Run it

| Command | What it does |
| --- | --- |
| `npm test` | Unit and integration tests against a local database (`TEST_DATABASE_URL`). Never a remote one: the tests empty tables |
| `npm run test:e2e` | Browser journeys on a production build |
| `npm run test:perf` | Server times at 2,000 residents, 60 people at once, phone scores |
| `npm run verify` | Everything: types, lint, secret scan, audit, build, all of the above, and a report |
| `npm run verify:summary` | Turns the report into [TEST_RESULTS.md](TEST_RESULTS.md) |

The Stripe request test needs Stripe's API mock and is skipped without it: `docker run -p 12111:12111 stripe/stripe-mock`, then `STRIPE_MOCK_PORT=12111`. CI runs it.

CI (`.github/workflows/ci.yml`) runs `verify` on PostgreSQL 18 and the main journeys again in Firefox's and Safari's engines.

## Acceptance cases

Every case is in `src/modules/verification/catalogue.ts` with its steps and expected result. Settings → System verification shows each one with its status, what actually happened, evidence, date and tester, and lets an admin add a manual result with a note or file. A case passes only from a test run, a live check or a named person with evidence; a pass without evidence is refused.

Status meanings: **Pass**, **Fail**, **Blocked** (needs an account or approval that does not exist), **Not tested**. A summary of the last full run is in [TEST_RESULTS.md](TEST_RESULTS.md).

## Not covered by automated tests

Real providers, real phones, a deployed site, a lawyer's review and an outside penetration test. See [MANUAL_VERIFICATION.md](MANUAL_VERIFICATION.md).
