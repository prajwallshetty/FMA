import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { ActionButton } from "@/components/forms/form";
import { EmptyState, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { can } from "@/lib/permissions/actor";
import { setScheduleActive } from "@/modules/cleaning/actions";
import { listCleaningSchedules, listCleaningTasks } from "@/modules/cleaning/service";
import { propertyOptions } from "@/modules/properties/service";
import { CleaningStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Cleaning" };

export default async function CleaningPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "scheduledFor" });
  const [{ rows, total }, schedules, properties] = await Promise.all([
    listCleaningTasks(actor, list),
    listCleaningSchedules(actor),
    propertyOptions(actor),
  ]);
  const canManage = can(actor, "cleaning.manage");
  return (
    <>
      <PageHeader
        title="Cleaning"
        description="Students are responsible for cleaning their accommodation. Assign schedules, track completion and verify with inspection photos."
        actions={canManage && <LinkButton href={`${base}/cleaning/new`}>New task or schedule</LinkButton>}
      />
      <Panel flush className="mb-4">
        <DataTable
          basePath={`${base}/cleaning`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(t) => t.id}
          searchPlaceholder="Search tasks or students"
          filters={[
            { name: "status", label: "Status", options: enumOptions(CleaningStatus, titleCase) },
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
          ]}
          emptyTitle="No cleaning tasks yet"
          columns={[
            { key: "title", label: "Task", render: (t) => <Link href={`${base}/cleaning/${t.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">{t.title}</Link> },
            { key: "property", label: "Property", hideOnMobile: true, render: (t) => `${t.property.name}${t.room ? `, ${t.room.roomNumber}` : ""}` },
            { key: "student", label: "Assigned Student", render: (t) => t.student?.name ?? "Unassigned" },
            { key: "when", label: "Scheduled", hideOnMobile: true, render: (t) => formatDateTime(t.scheduledFor) },
            { key: "status", label: "Status", render: (t) => <StatusBadge status={t.status} /> },
          ]}
        />
      </Panel>
      <Panel title="Recurring schedules" description="Turns are created a week ahead. Pausing keeps the history." flush>
        {schedules.length === 0 ? (
          <EmptyState title="No recurring schedules yet" description="Create one and each turn is added and assigned automatically." icon={CalendarClock} />
        ) : (
          <ul>
            {schedules.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 text-sm last:border-0 sm:px-5">
                <div className="min-w-0">
                  <p className="font-semibold text-primary">{s.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.property.name}{s.room ? `, room ${s.room.roomNumber}` : ""} · {s.student?.name ?? "Unassigned"} · {titleCase(s.frequency)}
                  </p>
                  <p className="text-xs text-muted-foreground">{s.isActive ? `Next turn to create: ${formatDateTime(s.nextDueAt)}` : s.frequency === "ONCE" ? "One time, already created" : "Paused"}</p>
                </div>
                {canManage && s.frequency !== "ONCE" && (
                  <ActionButton
                    action={setScheduleActive}
                    fields={{ id: s.id, active: String(!s.isActive) }}
                    size="sm"
                    confirm={s.isActive ? { title: "Pause this schedule?", description: "Turns already created stay. No new ones are added until you resume it.", label: "Pause" } : undefined}
                  >
                    {s.isActive ? "Pause" : "Resume"}
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
