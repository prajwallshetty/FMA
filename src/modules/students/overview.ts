import "server-only";
import { db } from "@/lib/database/client";
import { csvCell } from "@/modules/reports/service";
import { contains, enumFilter, type ListParams } from "@/lib/list";
import { assertCan, type Actor } from "@/lib/permissions/actor";
import { studentScope } from "@/lib/permissions/scope";
import { AgreementStatus, ApplicationStatus, StudentStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const PAYMENT_FILTERS = { OVERDUE: "Overdue", PENDING: "Pending", UP_TO_DATE: "Up to date" } as const;
export type PaymentState = keyof typeof PAYMENT_FILTERS | "NONE";

const UNPAID = ["PENDING", "PARTIALLY_PAID", "OVERDUE", "FAILED"] as const;

// A student's money position from their open invoices: any overdue invoice wins,
// then anything still pending, otherwise "up to date" if they have ever been billed.
export function paymentState(invoices: { status: string }[]): PaymentState {
  if (invoices.some((i) => i.status === "OVERDUE")) return "OVERDUE";
  if (invoices.some((i) => ["PENDING", "PARTIALLY_PAID", "FAILED"].includes(i.status))) return "PENDING";
  return invoices.length > 0 ? "UP_TO_DATE" : "NONE";
}

function listWhere(actor: Actor, params: ListParams): Prisma.StudentWhereInput {
  const status = enumFilter(params.filter("status"), StudentStatus);
  const application = enumFilter(params.filter("application"), ApplicationStatus);
  const agreement = enumFilter(params.filter("agreement"), AgreementStatus);
  const property = params.filter("property");
  const payment = params.filter("payment");
  const stay = { status: { in: ["ACTIVE", "RESERVED"] as ("ACTIVE" | "RESERVED")[] } };
  return {
    AND: [
      studentScope(actor),
      status ? { status } : {},
      application ? { applications: { some: { status: application } } } : {},
      agreement ? { agreements: { some: { status: agreement } } } : {},
      property ? { allocations: { some: { ...stay, bed: { room: { propertyId: property } } } } } : {},
      payment === "OVERDUE" ? { invoices: { some: { status: "OVERDUE" } } } : {},
      payment === "PENDING" ? { invoices: { some: { status: { in: ["PENDING", "PARTIALLY_PAID", "FAILED"] } }, none: { status: "OVERDUE" } } } : {},
      payment === "UP_TO_DATE" ? { invoices: { some: {}, none: { status: { in: [...UNPAID] } } } } : {},
      params.q
        ? {
            OR: [
              { name: contains(params.q) },
              { email: contains(params.q) },
              { phone: contains(params.q) },
              { institution: contains(params.q) },
              { studentNumber: contains(params.q) },
            ],
          }
        : {},
    ],
  };
}

const orderBy = (params: ListParams): Prisma.StudentOrderByWithRelationInput =>
  params.sort === "name" ? { name: params.dir } : params.sort === "institution" ? { institution: params.dir } : { createdAt: params.dir };

/** The student register: one row per student with where they live and how they stand. */
export async function listStudentOverview(actor: Actor, params: ListParams, options: { all?: boolean } = {}) {
  assertCan(actor, "students.read");
  const where = listWhere(actor, params);
  const [rows, total] = await Promise.all([
    db.student.findMany({
      where,
      orderBy: orderBy(params),
      skip: options.all ? 0 : params.skip,
      take: options.all ? 5000 : params.pageSize,
      include: {
        allocations: {
          where: { status: { in: ["ACTIVE", "RESERVED"] } },
          orderBy: { startDate: "desc" },
          take: 1,
          include: { bed: { select: { label: true, room: { select: { roomNumber: true, property: { select: { id: true, name: true } } } } } } },
        },
        applications: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true } },
        agreements: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, monthlyRent: true, currency: true } },
        invoices: { distinct: ["status"], select: { status: true } },
      },
    }),
    db.student.count({ where }),
  ]);
  const shaped = rows.map((s) => {
    const stay = s.allocations[0];
    const agreement = s.agreements[0];
    return {
      id: s.id,
      name: s.name,
      email: s.email,
      phone: s.phone,
      hasPhoto: Boolean(s.photoKey),
      institution: s.institution,
      status: s.status,
      property: stay?.bed.room.property.name ?? null,
      room: stay ? `${stay.bed.room.roomNumber} · ${stay.bed.label}` : null,
      rent: agreement ? { amount: agreement.monthlyRent, currency: agreement.currency } : null,
      application: s.applications[0]?.status ?? null,
      agreement: agreement?.status ?? null,
      payment: paymentState(s.invoices),
      createdAt: s.createdAt,
    };
  });
  return { rows: shaped, total };
}

export type StudentRow = Awaited<ReturnType<typeof listStudentOverview>>["rows"][number];

export function studentsCsv(rows: StudentRow[]) {
  const header = ["Name", "Email", "Phone", "University", "Property", "Room / bed", "Monthly rent", "Currency", "Student status", "Application", "Agreement", "Payments"];
  const lines = rows.map((r) =>
    [r.name, r.email, r.phone ?? "", r.institution ?? "", r.property ?? "", r.room ?? "", r.rent ? (r.rent.amount / 100).toFixed(2) : "", r.rent?.currency ?? "", r.status, r.application ?? "", r.agreement ?? "", r.payment].map(csvCell).join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n");
}
