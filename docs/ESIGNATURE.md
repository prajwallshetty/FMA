# E-signatures

Built into the app. No outside signing service is used.

## Steps

1. Staff create the agreement from a template. The PDF is stored with its SHA-256 checksum.
2. **Send for signature** names the signers and starts the deadline (14 days unless changed in Settings). Tenancy agreements need the student and the property's landlord. An admin can switch the landlord's signature off in Settings.
3. Each signer opens their own private link, reads the PDF and asks for a six-digit code, which goes to the email address on their record.
4. They type their full name, draw a signature if they like, tick the agreement box and enter the code.
5. The app checks the file against its checksum, adds a certificate page and saves the result as a new version. Earlier versions stay.
6. When the last person has signed, the status changes to Signed, the tenancy starts, the first invoice is created and everyone is told. Until then it says Partly signed.

`Draft → Sent → Viewed → Partly signed → Signed`, or `Cancelled` or `Expired`. A cancelled or expired agreement can be issued again with a new number.

## Evidence kept for each signature

Name, email address, how they were verified, when the file was first opened, when the code was confirmed, when they signed, IP address, browser, typed and drawn signature, and the checksum of the file before and after. It is stored in the database, printed on the certificate page and written to the audit log.

## Protections

| Risk | What happens |
| --- | --- |
| Someone else's agreement | The signature is looked up by the owner of the private link. Anything else is "not found" |
| Guessed code | Five tries, 15 minutes, eight codes in 15 minutes. Codes are stored as a keyed hash and work once, for one agreement |
| Two people signing at once | The agreement is locked, so each signature is added to the file the previous one produced |
| Signing twice, too late or after withdrawal | Refused with the reason |
| Changed file | Detected before signing, and shown on the agreement page afterwards ("Unchanged since signing"). Signed files cannot be replaced or deleted in the app |

## What this is, legally

This is a simple electronic signature with email verification. It is **not** a qualified electronic signature under eIDAS. Some agreements need written form or a qualified signature: in Germany, for example, a fixed-term tenancy of more than one year. A lawyer must confirm the method and the template text before real use. The supplied agreement text is a placeholder.

Code: `src/modules/contracts/service.ts`, `src/modules/access/service.ts`, `src/lib/pdf.ts`. Tests: `tests/integration/esign.test.ts` and `tests/e2e/workflows.spec.ts`.
