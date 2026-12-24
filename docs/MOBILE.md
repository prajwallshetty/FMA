# Mobile and accessibility

`tests/e2e/responsive.spec.ts` opens every page at **360, 390, 430, 768, 1280 and 1920 px** in Chromium and fails if anything is wider than the screen. At 390 and 1280 px it also runs an accessibility scan (axe, WCAG 2.1 A and AA) and fails on any finding.

Covered: every admin page, the student, property, landlord, agreement, cleaning and maintenance records, every student section, the check-out form, every main manager page, `/login`, `/forgot-password`, `/apply`, both portals with each tab, and the signing form.

Other tests do the work on a phone-sized screen: a student finishes a cleaning turn with a photo, a landlord signs an agreement, and the phone menu opens and navigates.

The result of the last run is in [TEST_RESULTS.md](TEST_RESULTS.md), cases MOB-01 to MOB-05.

GitHub also runs the main journeys over https in the engines of Firefox and Safari (WebKit), job "browsers" in `.github/workflows/ci.yml`.

**Not covered:** real phones. Touch, the camera, the on-screen keyboard and iOS Safari need a person with an iPhone and an Android phone. That is case MOB-05, and it stays "Not tested" until someone records it.
