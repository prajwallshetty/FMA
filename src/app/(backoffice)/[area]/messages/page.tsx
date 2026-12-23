import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, FlaskConical } from "lucide-react";
import { ActionButton } from "@/components/forms/form";
import { Kpi, KpiGrid, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { db } from "@/lib/database/client";
import { addDays, formatDateTime, titleCase } from "@/lib/format";
import { maskPhone } from "@/lib/phone";
import { can } from "@/lib/permissions/actor";
import { parseList } from "@/lib/list";
import { propertyScope } from "@/lib/permissions/scope";
import { retry } from "@/modules/messaging/actions";
import { messageCounts, messageHistory, whatsappConfig } from "@/modules/messaging/service";
import { KIND_LABEL } from "@/modules/messaging/templates";
import { MessageStatus, ReminderKind } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Notification centre" };

const PERIODS: Record<string, number> = { today: 1, "7d": 7, "30d": 30 };

export default async function MessageHistory({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = await searchParams;
  const list = parseList(raw, { sortable: [], defaultSort: "createdAt", pageSize: 25 });
  const period = PERIODS[list.filter("period") ?? ""];
  const [{ rows, total }, counts, properties, config] = await Promise.all([
    messageHistory(actor, { status: list.filter("status"), kind: list.filter("kind"), propertyId: list.filter("property"), studentId: list.filter("student"), q: list.q, from: period ? addDays(new Date(), -period) : undefined }, list.skip, list.pageSize),
    messageCounts(actor),
    db.property.findMany({ where: propertyScope(actor), select: { id: true, name: true }, orderBy: { name: "asc" } }),
    whatsappConfig(),
  ]);
  return (
    <div className="grid gap-4">
      {config.testMode && (
        <p className="rounded-2xl border border-warning/25 bg-warning-soft px-4 py-3 text-sm font-medium text-warning">
          WhatsApp is in test mode. Messages below marked “Not sent (test mode)” were recorded but never delivered to anyone.
          {can(actor, "settings.manage") && <> Connect the provider and switch to live in <Link className="underline" href={`${base}/settings/whatsapp`}>WhatsApp settings</Link>.</>}
        </p>
      )}
      <KpiGrid className="mb-0 sm:mb-0">
        <Kpi label="Delivered or sent" value={counts.sent} icon={CheckCircle2} tone="success" />
        <Kpi label="Waiting" value={counts.queued} hint="Queued to send" icon={Clock} tone="navy" />
        <Kpi label="Failed" value={counts.failed} hint="Can be retried" icon={AlertTriangle} tone={counts.failed ? "danger" : "default"} />
        <Kpi label="Test mode" value={counts.simulated} hint={`${counts.skipped} skipped (no consent or number)`} icon={FlaskConical} tone="brand" />
      </KpiGrid>
      <Panel flush>
        <DataTable
          basePath={`${base}/messages`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(m) => m.id}
          searchPlaceholder="Search message or student"
          filters={[
            { name: "status", label: "Status", options: enumOptions(MessageStatus, (v) => (v === "SIMULATED" ? "Test mode" : titleCase(v))) },
            { name: "kind", label: "Type", options: enumOptions(ReminderKind, (v) => KIND_LABEL[v as ReminderKind]) },
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
            { name: "period", label: "Period", options: [{ value: "today", label: "Last 24 hours" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }] },
          ]}
          emptyTitle="No messages yet"
          emptyDescription="Reminders and manual messages appear here with their delivery status."
          columns={[
            {
              key: "student",
              label: "Student",
              render: (m) =>
                m.student ? (
                  <Link href={`${base}/students/${m.student.id}/communication`} className="font-semibold text-primary hover:underline">{m.student.user.name}</Link>
                ) : (
                  <span className="text-muted-foreground">—</span>
                ),
            },
            { key: "message", label: "Message", render: (m) => (<span className="block max-w-md min-w-48 text-wrap whitespace-normal"><span className="line-clamp-2 block">{m.body}</span>{m.error && <span className="mt-0.5 block text-xs text-destructive">{m.error}</span>}</span>) },
            { key: "type", label: "Type", from: "lg", render: (m) => (m.kind ? KIND_LABEL[m.kind] : "Manual") },
            { key: "to", label: "Number", from: "xl", render: (m) => (m.toAddress ? maskPhone(m.toAddress) : "—") },
            { key: "when", label: "Time", from: "lg", render: (m) => formatDateTime(m.sentAt ?? m.scheduledFor) },
            { key: "status", label: "Status", render: (m) => <StatusBadge status={m.status} /> },
            {
              key: "action",
              label: "",
              render: (m) =>
                m.status === "FAILED" && can(actor, "notifications.send") ? (
                  <ActionButton action={retry} fields={{ id: m.id }} size="sm">Retry</ActionButton>
                ) : null,
            },
          ]}
        />
      </Panel>
    </div>
  );
}
