import type { Metadata } from "next";
import Link from "next/link";
import { LinkButton, PageHeader, Panel } from "@/components/layout/page";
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
      <PageHeader title="Students" description="All prospective, allocated and active students. Students access the system via unique secure links." actions={<LinkButton href={`${base}/students/new`}>Register student</LinkButton>} />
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
            { key: "name", label: "Name", sortKey: "name", render: (s) => <Link href={`${base}/students/${s.id}`} className="font-medium text-primary hover:text-brand-ink hover:underline">{s.name}</Link> },
            { key: "email", label: "Email", hideOnMobile: true, render: (s) => s.email },
            { key: "institution", label: "Institution", hideOnMobile: true, render: (s) => s.institution ?? "—" },
            { key: "status", label: "Status", render: (s) => <StatusBadge status={s.status} /> },
            { key: "created", label: "Registered", sortKey: "createdAt", hideOnMobile: true, render: (s) => formatDate(s.createdAt) },
          ]}
        />
      </Panel>
    </>
  );
}
