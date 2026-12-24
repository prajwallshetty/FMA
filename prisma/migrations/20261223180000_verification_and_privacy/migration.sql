-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PASS', 'FAIL', 'BLOCKED', 'NOT_TESTED', 'IN_PROGRESS');

-- CreateEnum
CREATE TYPE "VerificationMethod" AS ENUM ('AUTOMATED', 'DEPLOYMENT_CHECK', 'MANUAL');

-- AlterTable
ALTER TABLE "Landlord" ADD COLUMN     "erasedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "erasedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "VerificationRun" (
    "id" TEXT NOT NULL,
    "method" "VerificationMethod" NOT NULL,
    "environment" TEXT NOT NULL,
    "commit" TEXT,
    "dirty" BOOLEAN NOT NULL DEFAULT false,
    "buildOk" BOOLEAN,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "recordedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationResult" (
    "id" TEXT NOT NULL,
    "testId" TEXT NOT NULL,
    "runId" TEXT,
    "status" "VerificationStatus" NOT NULL,
    "method" "VerificationMethod" NOT NULL,
    "environment" TEXT NOT NULL,
    "commit" TEXT,
    "actual" TEXT NOT NULL,
    "failure" TEXT,
    "evidence" TEXT,
    "evidenceKey" TEXT,
    "linkedBug" TEXT,
    "recordedBy" TEXT NOT NULL,
    "executedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VerificationRun_method_finishedAt_idx" ON "VerificationRun"("method", "finishedAt");

-- CreateIndex
CREATE INDEX "VerificationResult_testId_executedAt_idx" ON "VerificationResult"("testId", "executedAt");

-- CreateIndex
CREATE INDEX "VerificationResult_runId_idx" ON "VerificationResult"("runId");

-- AddForeignKey
ALTER TABLE "VerificationResult" ADD CONSTRAINT "VerificationResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VerificationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

