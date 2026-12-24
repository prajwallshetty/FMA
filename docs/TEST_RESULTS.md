# Automated test results

<!-- Written by `npm run verify:summary`. Do not edit by hand. -->

Commit `71cc46e`, 2026-12-24 05:42 UTC, 10 minutes, on: Local, isolated test database.

| | |
| --- | --- |
| Automated tests | 339 passed, 0 failed, 0 skipped |
| Production build | Succeeded |
| Test cases | 147 of 165 passed, 0 failed, 18 not tested |

A test case passes only if every automated test behind it ran and passed. The cases not tested need a person, a live account or a deployed site.

## Not tested

- **PAY-05** Live card payment
- **SIG-07** Legal review (critical)
- **PDF-03** Live file storage (critical)
- **WA-06** Real WhatsApp delivery (critical)
- **REM-06** Live schedule (critical)
- **REP-03** Figures match your books (critical)
- **MOB-05** Real phones (critical)
- **SEC-07** Independent penetration test (critical)
- **SEC-12** Legal texts on the live site (critical)
- **BKP-05** Nightly production backup restored (critical)
- **DEP-02** Database reachable (critical)
- **DEP-03** Database structure up to date (critical)
- **DEP-04** Secrets set (critical)
- **DEP-05** Secure address (critical)
- **DEP-06** Test adapters off (critical)
- **DEP-07** Daily jobs (critical)
- **DEP-08** Email sending (critical)
- **DEP-09** Live version is the tested version (critical)

## All cases

| ID | Test case | Workflow | Tests | Result |
| --- | --- | --- | --- | --- |
| | **Authentication** | | | |
| AUTH-01 | Email and password sign-in |  | 4 | Passed |
| AUTH-02 | No second access-code prompt |  | 1 | Passed |
| AUTH-03 | Wrong credentials |  | 2 | Passed |
| AUTH-04 | Lockout after repeated failures |  | 3 | Passed |
| AUTH-05 | Session persistence and expiry |  | 4 | Passed |
| AUTH-06 | Sign-out |  | 1 | Passed |
| AUTH-07 | Password reset |  | 4 | Passed |
| AUTH-08 | Password change |  | 1 | Passed |
| | **Admin permissions** | | | |
| ADM-01 | Only two roles sign in |  | 2 | Passed |
| ADM-02 | Admin opens every screen |  | 2 | Passed |
| ADM-03 | Invite managers |  | 3 | Passed |
| ADM-04 | Change manager permissions |  | 2 | Passed |
| ADM-05 | Suspend an account |  | 2 | Passed |
| | **Manager permissions** | | | |
| MGR-01 | Managers see only their properties |  | 5 | Passed |
| MGR-02 | Admin-only actions are refused |  | 3 | Passed |
| MGR-03 | Manager opens every permitted screen |  | 2 | Passed |
| MGR-04 | Student register scope |  | 2 | Passed |
| | **Student access** | | | |
| STU-01 | Secure link opens the portal | TEST 01 | 1 | Passed |
| STU-02 | Expired, revoked and forged links |  | 2 | Passed |
| STU-03 | One student cannot see another |  | 3 | Passed |
| STU-04 | One-time codes for sensitive actions |  | 2 | Passed |
| STU-05 | Student register and profile |  | 4 | Passed |
| STU-06 | To-do list |  | 3 | Passed |
| STU-07 | Personal calendar |  | 2 | Passed |
| | **Landlord access** | | | |
| LLD-01 | Landlord portal shows only their data | TEST 02 | 3 | Passed |
| LLD-02 | Revoking a landlord link | TEST 02 | 3 | Passed |
| LLD-03 | Landlord agreements | TEST 02 | 1 | Passed |
| | **Student applications** | | | |
| APP-01 | Public application form | TEST 01 | 3 | Passed |
| APP-02 | Review, approve and reject | TEST 01 | 2 | Passed |
| APP-03 | No duplicate students or applications |  | 2 | Passed |
| APP-04 | The public form cannot change existing records |  | 1 | Passed |
| APP-05 | WhatsApp consent |  | 2 | Passed |
| | **Property management** | | | |
| PRP-01 | Create and edit properties | TEST 02 | 4 | Passed |
| PRP-02 | Rooms and beds |  | 4 | Passed |
| PRP-03 | Property history |  | 1 | Passed |
| | **Room allocation** | | | |
| ALO-01 | Allocate a room | TEST 01 | 2 | Passed |
| ALO-02 | No double booking |  | 3 | Passed |
| ALO-03 | Availability |  | 3 | Passed |
| | **Rent calculations** | | | |
| RNT-01 | Monthly invoices | TEST 03 | 3 | Passed |
| RNT-02 | Billing periods and due dates | TEST 03 | 3 | Passed |
| RNT-03 | Overdue rent | TEST 03 | 3 | Passed |
| RNT-04 | Exact money |  | 3 | Passed |
| | **Payment records** | | | |
| PAY-01 | Full and partial payments | TEST 03 | 2 | Passed |
| PAY-02 | No overpayment | TEST 03 | 2 | Passed |
| PAY-03 | Refunds |  | 2 | Passed |
| PAY-04 | Deposits |  | 3 | Passed |
| PAY-05 | Live card payment |  |  | Not tested |
| PAY-06 | Card payments are off until chosen |  | 1 | Passed |
| PAY-07 | Part and full card payment |  | 2 | Passed |
| PAY-08 | Card payment limits |  | 3 | Passed |
| PAY-09 | Deposit by card |  | 1 | Passed |
| PAY-10 | Signed card reports only, once |  | 2 | Passed |
| PAY-11 | Refunds and disputes at the provider |  | 3 | Passed |
| PAY-12 | No real money without approval |  | 1 | Passed |
| | **Cleaning** | | | |
| CLN-01 | Cleaning rota | TEST 04 | 4 | Passed |
| CLN-02 | Student completes, manager verifies | TEST 04 | 3 | Passed |
| CLN-03 | Missed cleaning | TEST 04 | 3 | Passed |
| | **Maintenance** | | | |
| MNT-01 | Full request lifecycle | TEST 05 | 2 | Passed |
| MNT-02 | Steps cannot be skipped | TEST 05 | 1 | Passed |
| MNT-03 | Internal notes stay internal | TEST 05 | 1 | Passed |
| | **Document generation** | | | |
| DOC-01 | Agreements from templates | TEST 06 | 2 | Passed |
| DOC-02 | Upload checks |  | 1 | Passed |
| DOC-03 | Receipts |  | 1 | Passed |
| DOC-04 | Photos lose their location |  | 2 | Passed |
| DOC-05 | Large phone photos |  | 1 | Passed |
| DOC-06 | Harmful uploads are refused |  | 2 | Passed |
| | **E-signatures** | | | |
| SIG-01 | Student and landlord both sign | TEST 06 | 2 | Passed |
| SIG-02 | Evidence for each signature | TEST 06 | 2 | Passed |
| SIG-03 | Signatures cannot be mixed up | TEST 06 | 2 | Passed |
| SIG-04 | Signing twice | TEST 06 | 2 | Passed |
| SIG-05 | Expired and withdrawn agreements | TEST 06 | 3 | Passed |
| SIG-06 | Staff scope |  | 1 | Passed |
| SIG-07 | Legal review | TEST 06 |  | Not tested |
| SIG-08 | A party declines |  | 2 | Passed |
| SIG-09 | Issued again |  | 1 | Passed |
| SIG-10 | Landlord signature switched off |  | 1 | Passed |
| | **PDF storage** | | | |
| PDF-01 | Signed files cannot be changed | TEST 06 | 2 | Passed |
| PDF-02 | Private files |  | 2 | Passed |
| PDF-03 | Live file storage |  |  | Not tested |
| | **WhatsApp integration** | | | |
| WA-01 | Test mode sends nothing | TEST 07 | 2 | Passed |
| WA-02 | Consent and phone numbers | TEST 07 | 3 | Passed |
| WA-03 | Failures and retries | TEST 07 | 1 | Passed |
| WA-04 | No duplicates | TEST 07 | 1 | Passed |
| WA-05 | Delivery status | TEST 07 | 2 | Passed |
| WA-06 | Real WhatsApp delivery | TEST 07 |  | Not tested |
| WA-07 | Property announcement with email copy |  | 1 | Passed |
| | **Automated reminders** | | | |
| REM-01 | Rent reminders | TEST 07 | 2 | Passed |
| REM-02 | Cleaning reminders | TEST 07 | 2 | Passed |
| REM-03 | Heater and electricity reminders | TEST 07 | 1 | Passed |
| REM-04 | Agreement reminders | TEST 07 | 1 | Passed |
| REM-05 | Timing | TEST 07 | 3 | Passed |
| REM-06 | Live schedule |  |  | Not tested |
| | **Automation engine** | | | |
| AUT-01 | From event to message |  | 3 | Passed |
| AUT-02 | Never twice |  | 3 | Passed |
| AUT-03 | Failures are visible |  | 3 | Passed |
| AUT-04 | Safe rules |  | 4 | Passed |
| AUT-05 | Who may use it |  | 2 | Passed |
| AUT-06 | Useful standard rules |  | 4 | Passed |
| | **Check-in** | | | |
| CIN-01 | Check-in form | TEST 08 | 2 | Passed |
| CIN-02 | Agreement must be signed | TEST 08 | 1 | Passed |
| CIN-03 | Student confirms | TEST 08 | 1 | Passed |
| | **Check-out** | | | |
| COT-01 | Check-out and availability | TEST 08 | 4 | Passed |
| COT-02 | Deposit settlement | TEST 08 | 4 | Passed |
| COT-03 | Damage charges | TEST 08 | 1 | Passed |
| | **Room inspections** | | | |
| INS-01 | Plan a visit |  | 2 | Passed |
| INS-02 | Record the result |  | 2 | Passed |
| INS-03 | Repair from a finding |  | 1 | Passed |
| INS-04 | Limits |  | 1 | Passed |
| | **Property operations centre** | | | |
| OPS-01 | One view of a property |  | 1 | Passed |
| OPS-02 | Access |  | 1 | Passed |
| | **Reports** | | | |
| REP-01 | Report scope |  | 1 | Passed |
| REP-02 | Safe exports |  | 1 | Passed |
| REP-03 | Figures match your books |  |  | Not tested |
| REP-04 | Vacancies and retention |  | 2 | Passed |
| REP-05 | Figures for each property |  | 1 | Passed |
| REP-06 | Every report opens and respects access |  | 1 | Passed |
| | **Search** | | | |
| SRC-01 | Search everything |  | 1 | Passed |
| SRC-02 | Search respects access |  | 1 | Passed |
| | **Mobile responsiveness** | | | |
| MOB-01 | Admin pages at every size | TEST 09 | 7 | Passed |
| MOB-02 | Manager pages at every size | TEST 09 | 2 | Passed |
| MOB-03 | Portals and public pages at every size | TEST 09 | 1 | Passed |
| MOB-04 | Mobile menu | TEST 09 | 1 | Passed |
| MOB-05 | Real phones | TEST 09 |  | Not tested |
| | **Security** | | | |
| SEC-01 | Pages need a session |  | 2 | Passed |
| SEC-02 | Headers and cookies |  | 2 | Passed |
| SEC-03 | Secrets stay out of logs |  | 3 | Passed |
| SEC-04 | Caller address cannot be forged |  | 1 | Passed |
| SEC-05 | Known vulnerabilities and leaked secrets |  | 2 | Passed |
| SEC-06 | Personal data requests |  | 4 | Passed |
| SEC-07 | Independent penetration test |  |  | Not tested |
| SEC-08 | Audit trail |  | 1 | Passed |
| SEC-09 | How long personal data is kept |  | 4 | Passed |
| SEC-10 | Private links stay out of the error log |  | 1 | Passed |
| SEC-11 | Privacy notice and imprint |  | 1 | Passed |
| SEC-12 | Legal texts on the live site |  |  | Not tested |
| SEC-13 | Admin pages keep their data |  | 1 | Passed |
| SEC-14 | Restriction of processing |  | 1 | Passed |
| SEC-15 | Email is safe and honest |  | 3 | Passed |
| | **Performance** | | | |
| PRF-01 | Admin pages with 2,000 residents |  | 2 | Passed |
| PRF-02 | Reports with 24,000 invoices |  | 1 | Passed |
| PRF-03 | Lighthouse on a phone |  | 1 | Passed |
| PRF-04 | Many people at once |  | 1 | Passed |
| | **Backup and recovery** | | | |
| BKP-01 | Backup and full restore |  | 1 | Passed |
| BKP-02 | Restore cannot destroy data |  | 1 | Passed |
| BKP-03 | Damage is detected |  | 1 | Passed |
| BKP-04 | Retention |  | 1 | Passed |
| BKP-05 | Nightly production backup restored |  | 1 | Not tested |
| BKP-06 | Encrypted backups |  | 3 | Passed |
| BKP-07 | A missing secret fails the run |  | 1 | Passed |
| BKP-08 | Late backups are noticed |  | 2 | Passed |
| | **Deployment health** | | | |
| DEP-01 | Production build |  | 3 | Passed |
| DEP-02 | Database reachable |  |  | Not tested |
| DEP-03 | Database structure up to date |  |  | Not tested |
| DEP-04 | Secrets set |  |  | Not tested |
| DEP-05 | Secure address |  |  | Not tested |
| DEP-06 | Test adapters off |  |  | Not tested |
| DEP-07 | Daily jobs |  |  | Not tested |
| DEP-08 | Email sending |  |  | Not tested |
| DEP-09 | Live version is the tested version |  |  | Not tested |
| DEP-10 | Monitoring |  | 2 | Passed |
| DEP-11 | Files and links open behind a proxy |  | 1 | Passed |
| DEP-12 | Failure and recovery |  | 1 | Passed |
| DEP-13 | System health page |  | 4 | Passed |
| DEP-14 | Settings are checked |  | 1 | Passed |
| DEP-15 | Email delivery reports |  | 2 | Passed |
