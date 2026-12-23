import type { Metadata } from "next";
import Link from "next/link";
import { CircleDot, ClipboardCheck, ListChecks, TriangleAlert } from "lucide-react";
import { Kpi, KpiGrid, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { cleaningSummary, listCleaningTasks } from "@/modules/cleaning/service";
import { propertyOptions } from "@/modules/properties/service";
import { CleaningStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Cleaning" };

export default async function CleaningPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "scheduledFor" });
  const [{ rows, total }, properties, summary] = await Promise.all([listCleaningTasks(actor, list), propertyOptions(actor), cleaningSummary(actor)]);
  const basePath = `${base}/cleaning`;
  return (
    <>
      <PageHeader title="Cleaning" description="Assign, track and close cleaning jobs across every property." actions={<LinkButton href={`${basePath}/new`}>New task</LinkButton>} />
      <KpiGrid>
        <Kpi label="To do" value={summary.open} hint="Assigned or accepted" href={`${basePath}?status=ASSIGNED`} icon={ListChecks} tone="brand" />
        <Kpi label="In progress" value={summary.inProgress} hint="Being cleaned now" href={`${basePath}?status=IN_PROGRESS`} icon={CircleDot} tone="navy" />
        <Kpi label="Needs attention" value={summary.attention} hint="Cleaner reported a problem" href={`${basePath}?status=REQUIRES_ATTENTION`} icon={TriangleAlert} tone={summary.attention ? "warning" : "default"} />
        <Kpi label="Completed" value={summary.completed} hint="All time" href={`${basePath}?status=COMPLETED`} icon={ClipboardCheck} tone="success" />
      </KpiGrid>
      <Panel flush>
        <DataTable
          basePath={`${base}/cleaning`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(t) => t.id}
          searchPlaceholder="Search tasks"
          filters={[
            { name: "status", label: "Status", options: enumOptions(CleaningStatus, titleCase) },
            { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
          ]}
          emptyTitle="No cleaning tasks yet"
          columns={[
            { key: "title", label: "Task", render: (t) => <Link href={`${base}/cleaning/${t.id}`} className="font-medium text-primary hover:underline">{t.title}</Link> },
            { key: "property", label: "Property", hideOnMobile: true, render: (t) => t.property.name },
            { key: "cleaner", label: "Cleaner", render: (t) => t.assignedTo.name },
            { key: "when", label: "Scheduled", hideOnMobile: true, render: (t) => formatDateTime(t.scheduledFor) },
            { key: "status", label: "Status", render: (t) => <StatusBadge status={t.status} /> },
          ]}
        />
      </Panel>
    </>
  );
}
