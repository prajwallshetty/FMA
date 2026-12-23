# Manual verification

**No manual result has been recorded yet.** The tests so far are automated. These cases need a person, a real account or a deployed site, and show as Not tested or Blocked in System verification until someone records them there.

| Case | Who | What to do |
| --- | --- | --- |
| MOB-05 Real phones | You | On an iPhone and an Android phone, on staging: open a student and a landlord link, sign an agreement, finish a cleaning turn with a camera photo |
| WA: Real WhatsApp delivery | You, with your WhatsApp Business account | Connect it, switch off test mode, message a phone that agreed. Pass only when the history says Delivered |
| PAY: Stripe | You, with a Stripe account | In Stripe's test mode pay, decline, and refund, see [INTEGRATIONS.md](INTEGRATIONS.md) |
| Email | You | Send a password reset and a private link to a real inbox. Check the spam folder |
| REP: Figures match your books | Your accountant | Compare one month's revenue and arrears |
| SIG: Legal review | Your lawyer | Confirm the agreement text and the signature method |
| SEC: Penetration test | An outside tester | Test staging, fix, retest |
| DEP: Deployment health | Whoever deploys | Press "Run deployment checks" on staging and production |

To record one: Settings → System verification → open the case → Record a manual result. A pass needs a note, a link or a file as evidence.
