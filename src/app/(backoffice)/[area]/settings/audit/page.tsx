import type { Metadata } from "next";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable } from "@/components/tables/data-table";
import { adminPage, type AreaProps } from "@/lib/backoffice";
import { formatDateTime } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listAuditLogs } from "@/modules/users/service";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ params, searchParams }: AreaProps) {
  const { actor } = await adminPage(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "createdAt", pageSize: 30 });
  const { rows, total } = await listAuditLogs(actor, list);
  return (
    <>
      <PageHeader title="Audit log" />
      <Panel flush>
        <DataTable
          basePath="/admin/settings/audit"
          params={list}
          rows={rows}
          total={total}
          rowKey={(a) => a.id}
          searchPlaceholder="Search action or user"
          columns={[
            { key: "when", label: "When", render: (a) => formatDateTime(a.createdAt) },
            { key: "who", label: "User", render: (a) => a.actorLabel },
            { key: "action", label: "Action", render: (a) => <code className="text-xs">{a.action}</code> },
            { key: "entity", label: "Record", hideOnMobile: true, render: (a) => `${a.entityType}${a.entityId ? ` ${a.entityId.slice(-8)}` : ""}` },
          ]}
        />
      </Panel>
    </>
  );
}
