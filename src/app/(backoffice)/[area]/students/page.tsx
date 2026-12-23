import type { Metadata } from "next";
import Link from "next/link";
import { Avatar, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listStudents } from "@/modules/students/service";
import { StudentStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Students" };

export default async function StudentsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["name", "createdAt"], defaultSort: "createdAt" });
  const { rows, total } = await listStudents(actor, list);
  return (
    <>
      <PageHeader title="Students" description="Everyone registered or staying with you." actions={<LinkButton href={`${base}/students/new`}>Register student</LinkButton>} />
      <Panel flush>
        <DataTable
          basePath={`${base}/students`}
          params={list}
          rows={rows}
          total={total}
          rowKey={(s) => s.id}
          searchPlaceholder="Search by name, email or institution"
          filters={[{ name: "status", label: "Status", options: enumOptions(StudentStatus, titleCase) }]}
          emptyTitle="No students yet"
          columns={[
            {
              key: "name",
              label: "Name",
              sortKey: "name",
              render: (s) => (
                <Link href={`${base}/students/${s.id}`} className="group/name flex items-center gap-3">
                  <Avatar name={s.user.name} className="size-8" />
                  <span className="min-w-0 truncate font-semibold text-primary group-hover/name:underline">{s.user.name}</span>
                </Link>
              ),
            },
            { key: "email", label: "Email", hideOnMobile: true, render: (s) => s.user.email },
            { key: "institution", label: "Institution", hideOnMobile: true, render: (s) => s.institution ?? "—" },
            { key: "status", label: "Status", render: (s) => <StatusBadge status={s.status} /> },
            { key: "created", label: "Registered", sortKey: "createdAt", hideOnMobile: true, render: (s) => formatDate(s.createdAt) },
          ]}
        />
      </Panel>
    </>
  );
}
