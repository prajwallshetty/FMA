# Acceptance gates

**The system is not ready for production yet.** Nothing is deployed, no outside account is connected, and the agreements have not been reviewed by a lawyer. What could be built and tested without those is done.

The numbers behind this page are in [TEST_RESULTS.md](TEST_RESULTS.md).

| Gate | State | Why |
| --- | --- | --- |
| 1 Implementation | **Passed** | All modules and the new ones in [BACKLOG.md](BACKLOG.md) are built. Limits are in [KNOWN_ISSUES.md](KNOWN_ISSUES.md) |
| 2 Functional testing | **Passed, automated** | TEST 01 to 08 run from start to end in a real browser and an isolated database. TEST 07 uses the mock provider |
| 3 Security testing | **Open** | No known high or critical issue, and all security tests pass. An outside penetration test is still needed |
| 4 UI/UX | **Open** | Every page was checked automatically for errors, overflow and accessibility, and the main ones were looked at in screenshots. You still have to review it |
| 5 Mobile | **Open** | Passed at every size in emulation. Real phones are not tested |
| 6 Integrations | **Blocked** | PDFs, signing and local file storage pass. S3, email, WhatsApp, Stripe and Xero need your accounts |
| 7 Performance | **Passed on the test machine** | Targets met with 2,000 residents and with 60 people at once. The dashboard's phone score only just. Repeat on staging |
| 8 Backup and recovery | **Blocked for production** | A full restore was compared and is identical, with test data. The nightly production backup needs a bucket and secrets |
| 9 Staging approval | **Blocked** | No staging site exists |
| 10 Production verification | **Blocked** | No production site exists |

## What opens the blocked gates, in order

1. Choose the hosting, database, storage and email accounts, preferably in the EU. Set the variables in [CONFIGURATION.md](CONFIGURATION.md).
2. Deploy staging as described in [DEPLOYMENT.md](DEPLOYMENT.md), and press **Run deployment checks**.
3. Set up the nightly backup, see [BACKUP.md](BACKUP.md). Do it before the first real record.
4. Do the checks in [MANUAL_VERIFICATION.md](MANUAL_VERIFICATION.md) and record them in System verification.
5. Have the lawyer and the penetration tester report. Fix, retest, approve staging.
6. Release to production and run the checks again there.
