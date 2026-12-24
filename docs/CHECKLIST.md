# Development Checklist (Find Me Accommodation V2)

Status against the Find Me Accommodation Developer Implementation Guide.

## Core V2 Implementation Checklist

- [x] **Two authenticated roles only (`ADMIN`, `MANAGER`)** with Admin-controlled role defaults and per-manager `ManagerPermissions` overrides. Disallowed `/cleaner`, `/staff`, `/register`, legacy login routes removed.
- [x] **Unique Link Access System** for Students (`/student/[token]`) and Landlords (`/landlord/[token]`) using CSPRNG SHA-256 hashed tokens, expiry, revocation, regeneration, access audit logs, and 6-digit Email OTP verification (`PortalVerification`) for sensitive actions.
- [x] **Public Student Application Form (`/apply`)** with configurable fields & required toggles in Settings, document upload, and duplicate-free student email handling.
- [x] **Admin Dashboard** with clickable KPI cards & **Today's Activities** panel (approvals, upcoming check-ins/check-outs, due/overdue rent, pending agreements, today's cleaning, open maintenance).
- [x] **Properties, Rooms & Beds** with rent details, security deposit amounts, `RoomStatus` (`AVAILABLE`, `RESERVED`, `OCCUPIED`, `MAINTENANCE`, `UNAVAILABLE`), and DB-enforced exclusion constraints preventing double-booking.
- [x] **Landlord Management** with bank/payment fields (`bankName`, `bankAccountHolder`, `bankIban`, `bankBic`, `paymentNotes`), assigned property occupancy, financial summaries, contracts, documents, and unique secure portal link.
- [x] **Rent, Manual & Partial Payments & Security Deposits** with invoices, schedules, PDF receipts, refunds, overdue alerts, and `Deposit` deduction/refund tracking.
- [x] **Student-Assigned Cleaning Management** via `CleaningSchedule` (recurring generation), `CleaningTask` (`SCHEDULED → ASSIGNED → COMPLETED → VERIFIED` / `MISSED`), manager inspection photos, and student portal checklist + photo uploads.
- [x] **Maintenance Management** (`REPORTED → REVIEWED → IN_PROGRESS → RESOLVED → CLOSED`), student portal reporting with photos, responsibility assignment, resolution photos, and private/public notes.
- [x] **Document Templates & Internal Verified E-Signatures** (`DocumentTemplate`, placeholder interpolation, `Signature`, OTP verification, FMA Seal & audit certificate page appended to signed PDFs).
- [x] **Check-in & Check-out System** (`CheckIn`, inventory, condition, deposit/signed-doc check, student acknowledgement; `CheckOut`, inspection, damages, cleaning verification, deposit settlement, and automatic `RoomStatus` transition).
- [x] **Brand Visual Identity & Navigation**: Coral red `#FF454B`, Deep navy `#10102F`, `#FFF9F9` surface, FMA logo/seal SVGs, and 14-item sidebar navigation.

## Verification

This list only says that a feature was built. What has been tested, and what has not, is in [GATES.md](GATES.md) and [TEST_RESULTS.md](TEST_RESULTS.md).
