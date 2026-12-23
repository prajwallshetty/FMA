import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, BulkBar, Field, RowCheckbox } from "@/components/forms/form";
import { Avatar, PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { bulkStartReview, createAndSubmit } from "@/modules/applications/actions";
import { listApplications } from "@/modules/applications/service";
import { propertyOptions } from "@/modules/properties/service";
import { studentOptions } from "@/modules/students/service";
import { ApplicationStatus, RoomType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Applications" };

export default async function ApplicationsPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["moveIn", "createdAt"], defaultSort: "createdAt" });
  const [{ rows, total }, properties] = await Promise.all([listApplications(actor, list), propertyOptions(actor)]);
  const newFor = list.filter("newFor");
  const students = newFor ? await studentOptions(actor) : [];
  return (
    <>
      <PageHeader title="Applications" description="Review, approve and request information." />
      {newFor && (
        <Panel title="New application on behalf of a student" className="mb-4 max-w-3xl">
          <ActionForm action={createAndSubmit} submit="Submit application" className="sm:grid-cols-2">
            <input type="hidden" name="intent" value="submit" />
            <Field name="studentId" label="Student" required defaultValue={newFor} options={students.map((s) => ({ value: s.id, label: s.user.name }))} />
            <Field name="propertyId" label="Property" required emptyOption="Choose" options={properties.map((p) => ({ value: p.id, label: p.name }))} />
            <Field name="moveInDate" label="Move-in date" type="date" required />
            <Field name="moveOutDate" label="Move-out date" type="date" required />
            <Field name="preferredRoom" label="Preferred room type" emptyOption="No preference" options={enumOptions(RoomType, titleCase)} />
            <Field name="message" label="Notes" rows={3} className="sm:col-span-2" />
          </ActionForm>
        </Panel>
      )}
      <Panel flush>
        <BulkBar action={bulkStartReview} label="Start review">
          <DataTable
            basePath={`${base}/applications`}
            params={list}
            rows={rows}
            total={total}
            rowKey={(a) => a.id}
            select={(a) => a.status === "SUBMITTED" ? <RowCheckbox value={a.id} /> : null}
            searchPlaceholder="Search by student or property"
            filters={[
              { name: "status", label: "Status", options: enumOptions(ApplicationStatus, titleCase).filter((o) => o.value !== "DRAFT") },
              { name: "property", label: "Property", options: properties.map((p) => ({ value: p.id, label: p.name })) },
            ]}
            emptyTitle="No applications yet"
            columns={[
              {
                key: "student",
                label: "Student",
                render: (a) => (
                  <Link href={`${base}/applications/${a.id}`} className="group/name flex items-center gap-3">
                    <Avatar name={a.student.user.name} className="size-8" />
                    <span className="truncate font-semibold text-primary group-hover/name:underline">{a.student.user.name}</span>
                  </Link>
                ),
              },
              { key: "property", label: "Property", hideOnMobile: true, render: (a) => a.property?.name ?? "—" },
              { key: "moveIn", label: "Move-in", sortKey: "moveIn", hideOnMobile: true, render: (a) => formatDate(a.moveInDate) },
              { key: "status", label: "Status", render: (a) => <StatusBadge status={a.status} /> },
              { key: "submitted", label: "Submitted", sortKey: "createdAt", hideOnMobile: true, render: (a) => formatDate(a.submittedAt) },
            ]}
          />
        </BulkBar>
      </Panel>
    </>
  );
}
