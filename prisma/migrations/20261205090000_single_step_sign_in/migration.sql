-- The second "admin access code" step was removed: a correct password is the
-- whole sign-in. These two columns only supported that step.
ALTER TABLE "Session" DROP COLUMN "accessVerifiedAt",
DROP COLUMN "accessCodeKey";
