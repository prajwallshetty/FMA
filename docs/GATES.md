# Acceptance gates

**The system is not ready for production.** Nothing is deployed, no outside account is connected, and no lawyer or outside tester has seen it. What could be built and tested without those is done.

The numbers behind this page are in [TEST_RESULTS.md](TEST_RESULTS.md).

| Gate | State | Why |
| --- | --- | --- |
| 1 Implementation | **Passed** | Modules and integration adapters are built. Limits are in [KNOWN_ISSUES.md](KNOWN_ISSUES.md) |
| 2 Functional testing | **Passed, automated** | Journeys run in real browsers on an isolated database. Providers are simulated |
| 3 Security testing | **Open** | No known high or critical issue. One access leak found and fixed. An outside penetration test is still needed |
| 4 UI/UX | **Open** | Checked automatically and in screenshots. You still have to review it |
| 5 Mobile | **Open** | Passed in emulation and in Firefox's and Safari's engines. No real iPhone or Android phone |
| 6 Integrations | **Blocked** | No provider account exists |
| 7 Performance | **Passed on the test machine** | Targets met at 2,000 residents and 60 people at once. Repeat on staging |
| 8 Backup and recovery | **Blocked for production** | Encrypted backup and full restore pass with test data. Needs a bucket, secrets and the merge |
| 9 Staging approval | **Blocked** | No staging site exists |
| 10 Production verification | **Blocked** | No production site exists |

## Implementation matrix

| Area | Current state | Work still required | Verification so far | Status |
| --- | --- | --- | --- | --- |
| Hosting | Region set to Frankfurt; no site | Account, domain, DNS, variables | Build passes | Blocked: owner |
| Database | Migrations ready; existing project in Singapore | Frankfurt project, recovery window | Migrations applied to empty databases | Blocked: owner |
| File storage | Private S3 adapter, upload checks, optional scanner | Bucket, keys, scanner host | Local adapter and stand-in scanner | Blocked: owner |
| Email | HTML mail, retry, delivery reports | Provider, domain records, real inbox tests | Sandbox and signed samples | Blocked: owner |
| WhatsApp | Meta and Twilio adapters, consent, templates | Business account, approved templates | Mock and signed samples | Blocked: owner |
| Payments | Card payment of rent and deposits, refunds, disputes, reconciliation | Stripe account; approval for live | Browser journey, signature tests, Stripe API mock | Blocked: owner |
| Backups | Encrypted, fail loudly, restore drill, alerts | Bucket, secrets, merge to `main` | Local full restore | Blocked: owner |
| Security | Internal review, fixes, tests | Penetration test, admin two-factor if wanted | Automated | Open |
| Privacy | Export, erasure, restriction, retention, breach steps | Legal texts, agreements, retention periods | Automated; **no legal review** | Blocked: lawyer |
| Monitoring | Health page, alerts, error records | Uptime monitor, log drain | Automated | Blocked: hosting |
| Mobile | Responsive, checked in emulation | Real devices | Automated | Open |

## Completion, as two separate figures

Each line is scored by the engineer's judgement and weighted equally. They are a guide to what is left, not a measurement.

**Development: about 94%**

| Core modules | Advanced features | Backend | UI and UX | Integrations written | Tests | Documentation |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 95 | 95 | 90 | 90 | 95 | 95 |

Left: owner's review of the interface, German if wanted, and whatever real providers show when first connected.

**Production readiness: about 19%.** Scale: 0 nothing exists, 25 code and instructions ready, 50 working against a test account or checked internally, 75 verified on staging, 100 verified in production and approved.

| Hosting | Database | Storage | Email | WhatsApp | Stripe | Backups | Security | Privacy and legal | Penetration test | Real devices | Staging | Production |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 25 | 25 | 25 | 25 | 25 | 25 | 25 | 50 | 25 | 0 | 0 | 0 | 0 |

## What opens the blocked gates, in order

| Step | Who | Blocks production |
| --- | --- | --- |
| 1. Open hosting, Frankfurt database, EU bucket and email accounts; set the variables ([INTEGRATIONS.md](INTEGRATIONS.md)) | Owner | Yes |
| 2. Approve the pull request, then set the backup secrets and see one restore succeed | Owner | Yes |
| 3. Deploy staging, press **Run deployment checks** | Engineer, after 1 | Yes |
| 4. Stripe test mode and WhatsApp, if wanted | Owner, then engineer | Only if offered at launch |
| 5. Checks in [MANUAL_VERIFICATION.md](MANUAL_VERIFICATION.md), on real phones | Owner | Yes |
| 6. Lawyer: agreements, signature method, privacy notice, imprint, retention | Lawyer | Yes |
| 7. Penetration test, fix, retest | Outside tester | Yes |
| 8. Approve production, release, run the checks again | Owner | Yes |
