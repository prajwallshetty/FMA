-- Existing data, handled before the new constraint so this never fails or deletes anything:
-- the old scheduler created the first turn of a schedule twice. Keep the copy with progress
-- on it (else the oldest) attached to the schedule; its twin stays as a stand-alone task.
WITH ranked AS (
  SELECT "id", ROW_NUMBER() OVER (
    PARTITION BY "scheduleId", "scheduledFor"
    ORDER BY ("status" IN ('COMPLETED', 'VERIFIED')) DESC, "createdAt", "id") AS n
  FROM "CleaningTask" WHERE "scheduleId" IS NOT NULL
)
UPDATE "CleaningTask" t SET "scheduleId" = NULL FROM ranked r WHERE r."id" = t."id" AND r.n > 1;

-- WhatsApp now goes through MessageLog, so nothing would ever pick these up.
UPDATE "Notification" SET "status" = 'SKIPPED', "lastError" = 'Superseded by the messaging module' WHERE "channel" = 'WHATSAPP' AND "status" = 'PENDING';

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED', 'SIMULATED');

-- CreateEnum
CREATE TYPE "ReminderKind" AS ENUM ('RENT_BEFORE', 'RENT_DUE', 'RENT_OVERDUE', 'CLEANING_BEFORE', 'CLEANING_DUE', 'CLEANING_MISSED', 'HEATER', 'CHECKIN', 'CHECKOUT', 'AGREEMENT_SIGNING', 'AGREEMENT_EXPIRING', 'DOCUMENT_MISSING', 'CUSTOM');

-- AlterTable
ALTER TABLE "CleaningSchedule" ADD COLUMN     "dayOfMonth" INTEGER;

-- AlterTable
ALTER TABLE "Property" ADD COLUMN     "timeZone" TEXT;

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "whatsappOptInAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ReminderKind",
    "body" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "whatsappTemplateName" TEXT,
    "whatsappApproved" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderRule" (
    "id" TEXT NOT NULL,
    "kind" "ReminderKind" NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "offsetDays" INTEGER NOT NULL DEFAULT 0,
    "sendTime" TEXT NOT NULL DEFAULT '09:00',
    "repeatEveryDays" INTEGER,
    "propertyIds" TEXT[],
    "studentIds" TEXT[],
    "templateKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ReminderRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageLog" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT,
    "studentId" TEXT,
    "userId" TEXT,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'WHATSAPP',
    "kind" "ReminderKind",
    "templateKey" TEXT,
    "toAddress" TEXT,
    "body" TEXT NOT NULL,
    "status" "MessageStatus" NOT NULL DEFAULT 'QUEUED',
    "provider" TEXT,
    "providerMessageId" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "dedupeKey" TEXT NOT NULL,
    "scheduledFor" TIMESTAMPTZ(3) NOT NULL,
    "sentAt" TIMESTAMPTZ(3),
    "deliveredAt" TIMESTAMPTZ(3),
    "readAt" TIMESTAMPTZ(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_key_key" ON "MessageTemplate"("key");

-- CreateIndex
CREATE INDEX "ReminderRule_kind_enabled_idx" ON "ReminderRule"("kind", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "MessageLog_dedupeKey_key" ON "MessageLog"("dedupeKey");

-- CreateIndex
CREATE INDEX "MessageLog_status_scheduledFor_idx" ON "MessageLog"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "MessageLog_studentId_createdAt_idx" ON "MessageLog"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "MessageLog_providerMessageId_idx" ON "MessageLog"("providerMessageId");

-- CreateIndex
CREATE INDEX "MessageLog_createdAt_idx" ON "MessageLog"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CleaningTask_scheduleId_scheduledFor_key" ON "CleaningTask"("scheduleId", "scheduledFor");

-- AddForeignKey
ALTER TABLE "ReminderRule" ADD CONSTRAINT "ReminderRule_templateKey_fkey" FOREIGN KEY ("templateKey") REFERENCES "MessageTemplate"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageLog" ADD CONSTRAINT "MessageLog_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ReminderRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageLog" ADD CONSTRAINT "MessageLog_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;


UPDATE "CleaningSchedule" SET "dayOfMonth" = EXTRACT(DAY FROM "nextDueAt" AT TIME ZONE 'Europe/Berlin')::int WHERE "frequency" = 'MONTHLY';
