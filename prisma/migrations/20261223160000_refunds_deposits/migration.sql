-- AlterEnum
ALTER TYPE "DepositStatus" ADD VALUE 'NOT_COLLECTED';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "refundedAmount" INTEGER NOT NULL DEFAULT 0;


-- Payments refunded before this column existed were always refunded in full.
UPDATE "Payment" SET "refundedAmount" = "amount" WHERE "status" = 'REFUNDED';
