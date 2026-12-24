import "server-only";
import { audit } from "@/lib/audit";
import { db } from "@/lib/database/client";
import { ConflictError, DomainError, NotFoundError } from "@/lib/errors";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { formatDate, titleCase } from "@/lib/format";
import { processEventsSoon, recordEvent } from "@/modules/automation/events";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { applicationScope, propertyScope, studentScope } from "@/lib/permissions/scope";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";
import { DOCUMENT_TYPES, storeUpload } from "@/lib/uploads";
import { assertPropertyAccess } from "@/modules/properties/service";
import { checkedPhone } from "@/modules/students/service";
import { notify, notifyManagers } from "@/modules/notifications/service";
import { ApplicationStatus, RoomType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export type ApplicationInput = {
  propertyId?: string;
  preferredLocation?: string;
  preferredRoom?: RoomType;
  budget?: number;
  moveInDate?: Date;
  moveOutDate?: Date;
  expectedDuration?: string;
  message?: string;
};

export type PublicApplicationInput = {
  name: string;
  email: string;
  phone?: string;
  dateOfBirth?: Date;
  nationality?: string;
  institution?: string;
  courseOfStudy?: string;
  studentNumber?: string;
  addressLine?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  propertyId?: string;
  preferredLocation?: string;
  preferredRoom?: RoomType;
  budget?: number;
  moveInDate?: Date;
  moveOutDate?: Date;
  expectedDuration?: string;
  message?: string;
  whatsappOptIn?: boolean;
};

const OPEN: ApplicationStatus[] = ["SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED"];

export async function listApplications(actor: Actor, params: ListParams) {
  assertCan(actor, "applications.read");
  const status = enumFilter(params.filter("status"), ApplicationStatus);
  const propertyId = params.filter("property");
  const where: Prisma.StudentApplicationWhereInput = {
    AND: [
      applicationScope(actor),
      status ? { status } : {},
      propertyId ? { propertyId } : {},
      params.q ? { OR: [{ student: { name: contains(params.q) } }, { student: { email: contains(params.q) } }, { property: { name: contains(params.q) } }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    db.studentApplication.findMany({
      where,
      include: { student: { select: { id: true, name: true, email: true } }, property: { select: { id: true, name: true } } },
      orderBy: params.sort === "moveIn" ? { moveInDate: params.dir } : { createdAt: params.dir },
      skip: params.skip,
      take: params.pageSize,
    }),
    db.studentApplication.count({ where }),
  ]);
  return { rows, total };
}

export async function getApplication(actor: Actor, id: string) {
  assertCan(actor, "applications.read");
  const application = await db.studentApplication.findFirst({
    where: { AND: [{ id }, applicationScope(actor)] },
    include: {
      student: { include: { documents: { where: { deletedAt: null, category: { in: ["STUDENT_ID", "STUDENT_APPLICATION"] } } } } },
      property: true,
      reviewedBy: { select: { name: true } },
      allocations: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!application) throw new NotFoundError();
  return application;
}

export async function createApplicationForStudent(actor: Actor, input: ApplicationInput & { studentId: string }) {
  assertCan(actor, "applications.review");
  const student = await db.student.findFirst({ where: { AND: [{ id: input.studentId }, studentScope(actor)] } });
  if (!student) throw new DomainError("Choose a student.", { studentId: "Choose a student." });
  if (!input.propertyId) throw new DomainError("Choose a property.", { propertyId: "Choose a property." });
  await assertPropertyAccess(actor, input.propertyId);
  if (input.moveInDate && input.moveOutDate && input.moveOutDate <= input.moveInDate) {
    throw new DomainError("Move-out must be after move-in.", { moveOutDate: "Must be after move-in." });
  }
  const duplicate = await db.studentApplication.findFirst({
    where: { studentId: student.id, propertyId: input.propertyId, status: { in: OPEN } },
  });
  if (duplicate) throw new ConflictError("This student already has an open application for that property.");

  const application = await db.$transaction(async (tx) => {
    const created = await tx.studentApplication.create({
      data: {
        ...input,
        studentId: student.id,
        status: "SUBMITTED",
        submittedAt: new Date(),
      },
    });
    await tx.student.updateMany({ where: { id: student.id, status: "REGISTERED" }, data: { status: "APPLICANT" } });
    await audit(actor, { action: "application.submitted", entityType: "StudentApplication", entityId: created.id }, tx);
    await recordEvent("application.submitted", created.id, tx);
    return created;
  });

  await notifyManagers(application.propertyId, {
    type: "application.submitted",
    title: "New accommodation application",
    body: `${student.name} has submitted an application for review.`,
    link: `/bo/applications/${application.id}`,
    dedupeKey: `application-submitted:${application.id}`,
  });
  await processEventsSoon();
  return application;
}

export async function submitPublicApplication(input: PublicApplicationInput, file: FormDataEntryValue | null, ipAddress: string) {
  await enforceRateLimit(`public-apply:${ipAddress}`, 15, 3600);
  const settings = await getSettings();
  const fieldRules = new Map(settings.applicationFields.map((f) => [f.key, f]));

  // Enforce admin-configured required fields dynamically on the server.
  const requiredErrors: Record<string, string> = {};
  const checkReq = (key: string, val: unknown) => {
    const cfg = fieldRules.get(key);
    if (cfg?.enabled && cfg.required && (val === undefined || val === null || val === "")) {
      requiredErrors[key] = `${cfg.label} is required.`;
    }
  };
  checkReq("name", input.name);
  checkReq("email", input.email);
  checkReq("phone", input.phone);
  checkReq("dateOfBirth", input.dateOfBirth);
  checkReq("nationality", input.nationality);
  checkReq("institution", input.institution);
  checkReq("courseOfStudy", input.courseOfStudy);
  checkReq("studentNumber", input.studentNumber);
  checkReq("addressLine", input.addressLine);
  checkReq("emergencyName", input.emergencyName);
  checkReq("emergencyPhone", input.emergencyPhone);
  checkReq("propertyId", input.propertyId);
  checkReq("preferredLocation", input.preferredLocation);
  checkReq("budget", input.budget);
  checkReq("moveInDate", input.moveInDate);
  checkReq("expectedDuration", input.expectedDuration);
  checkReq("preferredRoom", input.preferredRoom);
  checkReq("message", input.message);

  const docRule = fieldRules.get("documents");
  const hasFile = file instanceof File && file.size > 0;
  if (docRule?.enabled && docRule.required && !hasFile) {
    requiredErrors.file = `${docRule.label} is required.`;
  }
  if (Object.keys(requiredErrors).length > 0) {
    throw new DomainError("Please complete all required application fields.", requiredErrors);
  }
  if (input.moveInDate && input.moveOutDate && input.moveOutDate <= input.moveInDate) {
    throw new DomainError("Move-out date must be after move-in date.", { moveOutDate: "Must be after move-in." });
  }
  if (input.propertyId) {
    const exists = await db.property.findFirst({ where: { id: input.propertyId, isListed: true, archivedAt: null } });
    if (!exists) throw new DomainError("Selected property is no longer available.", { propertyId: "Choose a valid property." });
  }

  const phone = await checkedPhone(input.phone);
  if (input.whatsappOptIn && !phone) throw new DomainError("Add your phone number to receive WhatsApp messages.", { phone: "Needed for WhatsApp." });
  const email = input.email.trim().toLowerCase();
  const uploaded = hasFile ? await storeUpload(file, `applications/${email.replace(/[^a-z0-9]/g, "_")}`, DOCUMENT_TYPES, `public:${ipAddress}`) : null;

  const { student, application } = await db.$transaction(async (tx) => {
    // Rule 9: never duplicate student records for the same email.
    const known = await tx.student.findUnique({ where: { email } });
    const details = {
      name: input.name,
      ...(phone ? { phone } : {}),
      ...(input.dateOfBirth ? { dateOfBirth: input.dateOfBirth } : {}),
      ...(input.nationality ? { nationality: input.nationality } : {}),
      ...(input.institution ? { institution: input.institution } : {}),
      ...(input.courseOfStudy ? { courseOfStudy: input.courseOfStudy } : {}),
      ...(input.studentNumber ? { studentNumber: input.studentNumber } : {}),
      ...(input.addressLine ? { addressLine: input.addressLine } : {}),
      ...(input.emergencyName ? { emergencyName: input.emergencyName } : {}),
      ...(input.emergencyPhone ? { emergencyPhone: input.emergencyPhone } : {}),
    };
    // Nobody has proved yet that they own this email address, so an existing
    // record stays as it is. Staff see what was entered and can update it.
    const student =
      known ??
      (await tx.student.create({
        data: { email, status: "APPLICANT", ...details, ...(input.whatsappOptIn ? { whatsappOptIn: true, whatsappOptInAt: new Date() } : {}) },
      }));
    if (known) {
      if (known.status === "REGISTERED") await tx.student.update({ where: { id: known.id }, data: { status: "APPLICANT" } });
      const different = (Object.keys(details) as (keyof typeof details)[]).filter((key) => String(details[key] ?? "") !== String(known[key] ?? ""));
      if (different.length > 0) {
        const shown = different.map((key) => `${titleCase(key.replace(/([A-Z])/g, " $1"))}: ${details[key] instanceof Date ? formatDate(details[key] as Date) : details[key]}`);
        await tx.studentNote.create({ data: { studentId: known.id, body: `The online application gave different details. Check them with the student before changing the record.\n${shown.join("\n")}` } });
      }
    }

    const openDup = await tx.studentApplication.findFirst({
      where: { studentId: student.id, propertyId: input.propertyId ?? null, status: { in: OPEN } },
    });
    if (openDup) throw new ConflictError("You already have an open application on file. Our team will contact you shortly.");

    const application = await tx.studentApplication.create({
      data: {
        studentId: student.id,
        propertyId: input.propertyId || null,
        preferredLocation: input.preferredLocation,
        preferredRoom: input.preferredRoom,
        budget: input.budget,
        moveInDate: input.moveInDate,
        moveOutDate: input.moveOutDate,
        expectedDuration: input.expectedDuration,
        message: input.message,
        status: "SUBMITTED",
        submittedAt: new Date(),
      },
    });

    if (uploaded) {
      await tx.document.create({
        data: {
          title: `Application Document – ${input.name}`,
          category: "STUDENT_APPLICATION",
          studentId: student.id,
          propertyId: input.propertyId || null,
          versions: { create: { ...uploaded, version: 1 } },
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorLabel: email,
        action: "application.public_submitted",
        entityType: "StudentApplication",
        entityId: application.id,
        ipAddress,
      },
    });

    await recordEvent("application.submitted", application.id, tx);
    return { student, application };
  });

  await notifyManagers(application.propertyId, {
    type: "application.submitted",
    title: "New public student application",
    body: `${student.name} (${student.email}) submitted an application.`,
    link: `/bo/applications/${application.id}`,
    dedupeKey: `application-submitted:${application.id}`,
  });
  await notify({
    studentId: student.id,
    type: "application.received",
    title: `Application received – ${settings.organizationName}`,
    body: `Thank you ${student.name}. Your accommodation application (${application.id.slice(-8).toUpperCase()}) has been received and is awaiting review.`,
    dedupeKey: `application-received:${application.id}`,
  });
  await processEventsSoon();
  return { applicationId: application.id, reference: application.id.slice(-8).toUpperCase() };
}

const TRANSITIONS: Partial<Record<ApplicationStatus, ApplicationStatus[]>> = {
  UNDER_REVIEW: ["SUBMITTED", "ADDITIONAL_INFO_REQUIRED"],
  ADDITIONAL_INFO_REQUIRED: ["SUBMITTED", "UNDER_REVIEW"],
  APPROVED: ["SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED"],
  REJECTED: ["SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED"],
  MOVE_IN_READY: ["SIGNED", "ROOM_ALLOCATED", "AGREEMENT_SENT"],
};

const STUDENT_MESSAGE: Partial<Record<ApplicationStatus, [string, string]>> = {
  UNDER_REVIEW: ["Application under review", "Your accommodation application is being reviewed by our team."],
  ADDITIONAL_INFO_REQUIRED: ["More information needed", "We need more information to process your accommodation application."],
  APPROVED: ["Application approved", "Your accommodation application has been approved. We will allocate your room next."],
  REJECTED: ["Application unsuccessful", "Your accommodation application was not successful."],
  MOVE_IN_READY: ["Move-in ready", "Your accommodation is ready for check-in."],
};

export async function reviewApplication(
  actor: Actor,
  id: string,
  to: "UNDER_REVIEW" | "ADDITIONAL_INFO_REQUIRED" | "APPROVED" | "REJECTED" | "MOVE_IN_READY",
  note?: string,
) {
  assertCan(actor, "applications.review");
  const application = await db.studentApplication.findFirst({ where: { AND: [{ id }, applicationScope(actor)] } });
  if (!application) throw new NotFoundError();
  if (to === "ADDITIONAL_INFO_REQUIRED" && !note) throw new DomainError("Say what information is needed.", { note: "Say what information is needed." });

  await db.$transaction(async (tx) => {
    const { count } = await tx.studentApplication.updateMany({
      where: { id, status: { in: TRANSITIONS[to]! } },
      data: {
        status: to,
        reviewedById: actor.userId,
        ...(to === "ADDITIONAL_INFO_REQUIRED" ? { infoRequest: note } : {}),
        ...(to === "APPROVED" || to === "REJECTED" ? { decidedAt: new Date(), decisionNote: note } : {}),
      },
    });
    if (count === 0) throw new ConflictError("This application has changed. Refresh and try again.");
    if (to === "APPROVED") await tx.student.update({ where: { id: application.studentId }, data: { status: "APPROVED" } });
    if (to === "MOVE_IN_READY") await tx.student.update({ where: { id: application.studentId }, data: { status: "MOVE_IN_READY" } });
    await audit(actor, { action: `application.${to.toLowerCase()}`, entityType: "StudentApplication", entityId: id }, tx);
    if (to === "APPROVED") await recordEvent("application.approved", id, tx);
  });

  const [title, body] = STUDENT_MESSAGE[to]!;
  await notify({
    studentId: application.studentId,
    type: `application.${to.toLowerCase()}`,
    title,
    body: note ? `${body}\n\n${note}` : body,
    dedupeKey: `application:${id}:${to}:${application.updatedAt.getTime()}`,
  });
  if (to === "APPROVED") await processEventsSoon();
}

export async function bulkStartReview(actor: Actor, ids: string[]) {
  assertCan(actor, "applications.review");
  let done = 0;
  for (const id of ids) {
    try {
      await reviewApplication(actor, id, "UNDER_REVIEW");
      done++;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
    }
  }
  return done;
}

export async function cancelApplication(actor: Actor, id: string) {
  assertCan(actor, "applications.review");
  const application = await db.studentApplication.findFirst({ where: { AND: [{ id }, applicationScope(actor)] } });
  if (!application) throw new NotFoundError();
  const { count } = await db.studentApplication.updateMany({ where: { id, status: { in: OPEN } }, data: { status: "CANCELLED" } });
  if (count === 0) throw new ConflictError("This application can no longer be cancelled.");
  await audit(actor, { action: "application.cancelled", entityType: "StudentApplication", entityId: id });
}

export async function allocatableApplications(actor: Actor) {
  assertCan(actor, "allocations.write");
  return db.studentApplication.findMany({
    where: {
      status: "APPROVED",
      OR: [{ property: propertyScope(actor) }, { propertyId: null }],
      allocations: { none: { status: { in: ["RESERVED", "ACTIVE"] } } },
    },
    include: { student: { select: { id: true, name: true } }, property: { select: { id: true, name: true } } },
    orderBy: { decidedAt: "asc" },
  });
}
