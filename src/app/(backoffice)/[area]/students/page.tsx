import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { Avatar, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatMoney, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listStudentOverview, PAYMENT_FILTERS } from "@/modules/students/overview";
import { propertyOptions } from "@/modules/properties/service";
import { AgreementStatus, ApplicationStatus, StudentStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Students" };

const PAYMENT_TONE = { OVERDUE: "danger", PENDING: "warning", UP_TO_DATE: "success", NONE: "neutral" } as const;
const PAYMENT_LABEL = { ...PAYMENT_FILTERS, NONE: "No invoices" } as const;

export default async function StudentsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = await searchParams;
  const list = parseList(raw, { sortable: ["name", "createdAt", "institution"], defaultSort: "createdAt" });
  const [{ rows, total }, properties] = await Promise.all([listStudentOverview(actor, list), propertyOptions(actor)]);
  const exportQuery = new URLSearchParams(Object.entries(raw).flatMap(([k, v]) => (typeof v === "string" && v && k !== "page" ? [[k, v]] : []))).toString();

  return (
    <>
      <PageHeader
        title="Students"
        description="Everyone who has applied, is staying, or has moved out."
        actions={
          <>
            <LinkButton href={`/api/students/export${exportQuery ? `?${exportQuery}` : ""}`} download variant="outline"><Download className="size-4" aria-hidden />Export CSV</LinkButton>
            <LinkButton href={`${base}/students/new`}><Plus className="size-4" aria-hidden />Register student</LinkButton>
          </>
        }
      />
      <Panel flush>
        <DataTable
          basePath={`${base}/students`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(s) => s.id}
          searchPlaceholder="Search name, email, phone or university"
          filters={[
            { name: "status", label: "Status", options: enumOptions(StudentStatus, titleCase) },
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
            { name: "application", label: "Application", options: enumOptions(ApplicationStatus, titleCase) },
            { name: "agreement", label: "Agreement", options: enumOptions(AgreementStatus, titleCase) },
            { name: "payment", label: "Payments", options: Object.entries(PAYMENT_FILTERS).map(([value, label]) => ({ value, label })) },
          ]}
          emptyTitle="No students yet"
          emptyDescription="Add a student to start their application and accommodation record."
          emptyAction={<LinkButton href={`${base}/students/new`}>Register student</LinkButton>}
          card={(s) => (
            <Link prefetch={false} href={`${base}/students/${s.id}`} className="block">
              <div className="flex items-start gap-3">
                <Avatar name={s.name} studentId={s.hasPhoto ? s.id : undefined} className="size-11" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate font-semibold text-primary">{s.name}</p>
                    <StatusBadge status={s.status} />
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{s.institution ?? s.email}</p>
                  <p className="mt-1 truncate text-sm">{s.property ? `${s.property} · ${s.room}` : "Not allocated"}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <StatusBadge status={s.payment} tone={PAYMENT_TONE[s.payment]} label={`Payments: ${PAYMENT_LABEL[s.payment].toLowerCase()}`} />
                {s.application && <StatusBadge status={s.application} label={`Application: ${titleCase(s.application).toLowerCase()}`} />}
                {s.agreement && <StatusBadge status={s.agreement} label={`Agreement: ${titleCase(s.agreement).toLowerCase()}`} />}
                {s.rent && <span className="tabular ml-auto text-sm font-semibold text-primary">{formatMoney(s.rent.amount, s.rent.currency)}<span className="text-xs font-normal text-muted-foreground"> /mo</span></span>}
              </div>
            </Link>
          )}
          columns={[
            {
              key: "name",
              label: "Student",
              sortKey: "name",
              render: (s) => (
                <Link prefetch={false} href={`${base}/students/${s.id}`} className="group/name flex items-center gap-3">
                  <Avatar name={s.name} studentId={s.hasPhoto ? s.id : undefined} className="size-10" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-primary group-hover/name:underline">{s.name}</span>
                    <span className="block max-w-52 truncate text-xs text-muted-foreground">{s.institution ?? "No university"}</span>
                  </span>
                </Link>
              ),
            },
            { key: "contact", label: "Contact", from: "2xl", render: (s) => (<span className="block"><span className="block">{s.phone ?? "—"}</span><span className="block text-xs text-muted-foreground">{s.email}</span></span>) },
            { key: "property", label: "Accommodation", render: (s) => (s.property ? (<span className="block"><span className="block">{s.property}</span><span className="block text-xs text-muted-foreground">{s.room}</span></span>) : <span className="text-muted-foreground">Not allocated</span>) },
            { key: "rent", label: "Rent / month", align: "right", from: "lg", render: (s) => (s.rent ? formatMoney(s.rent.amount, s.rent.currency) : "—") },
            { key: "application", label: "Application", from: "xl", render: (s) => (s.application ? <StatusBadge status={s.application} /> : <span className="text-muted-foreground">—</span>) },
            { key: "agreement", label: "Agreement", from: "2xl", render: (s) => (s.agreement ? <StatusBadge status={s.agreement} /> : <span className="text-muted-foreground">—</span>) },
            { key: "payment", label: "Payments", from: "lg", render: (s) => <StatusBadge status={s.payment} tone={PAYMENT_TONE[s.payment]} label={PAYMENT_LABEL[s.payment]} /> },
            { key: "status", label: "Status", render: (s) => <StatusBadge status={s.status} /> },
          ]}
        />
      </Panel>
    </>
  );
}
