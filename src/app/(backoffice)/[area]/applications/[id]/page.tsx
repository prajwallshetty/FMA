import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { Facts, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatMoney, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { reviewApplication } from "@/modules/applications/actions";
import { getApplication } from "@/modules/applications/service";

export const metadata: Metadata = { title: "Application" };

export default async function ApplicationPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const a = await load(getApplication(actor, id));
  const open = a.status === "SUBMITTED" || a.status === "UNDER_REVIEW" || a.status === "ADDITIONAL_INFO_REQUIRED";
  return (
    <>
      <PageHeader title={a.student.name} description="Accommodation application" crumbs={[{ label: "Applications", href: `${base}/applications` }, { label: a.student.name }]} actions={<StatusBadge status={a.status} />} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          <Panel title="Application Request">
            <Facts
              items={[
                ["Preferred property", a.property?.name ?? "Any"],
                ["Preferred location", a.preferredLocation],
                ["Preferred room", a.preferredRoom ? titleCase(a.preferredRoom) : "No preference"],
                ["Monthly budget", a.budget ? formatMoney(a.budget) : null],
                ["Move-in", formatDate(a.moveInDate)],
                ["Move-out", formatDate(a.moveOutDate)],
                ["Expected duration", a.expectedDuration],
                ["Submitted", formatDate(a.submittedAt)],
                ["Reviewed by", a.reviewedBy?.name],
              ]}
            />
            {a.message && <p className="mt-4 rounded-md bg-muted p-3 text-sm whitespace-pre-line">{a.message}</p>}
            {a.infoRequest && <p className="mt-3 rounded-md bg-warning-soft p-3 text-sm text-warning">Information requested: {a.infoRequest}</p>}
            {a.decisionNote && <p className="mt-3 rounded-md bg-muted p-3 text-sm">Decision note: {a.decisionNote}</p>}
          </Panel>
          <Panel title="Student">
            <Facts
              items={[
                ["Email", a.student.email],
                ["Phone", a.student.phone],
                ["Nationality", a.student.nationality],
                ["Institution", a.student.institution],
                ["Course", a.student.courseOfStudy],
                ["Student ID", a.student.studentNumber],
              ]}
            />
            <p className="mt-3 text-sm"><Link href={`${base}/students/${a.studentId}`} className="text-brand-ink hover:underline">Open full student profile & secure link</Link></p>
          </Panel>
          {a.student.documents.length > 0 && (
            <Panel title="Supporting documents">
              <ul className="space-y-1 text-sm">{a.student.documents.map((d) => <li key={d.id}><a href={`/api/documents/${d.id}/download`} className="text-brand-ink hover:underline">{d.title}</a></li>)}</ul>
            </Panel>
          )}
        </div>
        <div className="grid content-start gap-4">
          {open && (
            <Panel title="Decision">
              <div className="mb-4 flex flex-wrap gap-2">
                {(a.status === "SUBMITTED" || a.status === "ADDITIONAL_INFO_REQUIRED") && (
                  <ActionButton action={reviewApplication} fields={{ id: a.id, decision: "UNDER_REVIEW" }}>Start review</ActionButton>
                )}
                <ActionButton action={reviewApplication} variant="default" fields={{ id: a.id, decision: "APPROVED" }} confirm={{ title: "Approve this application?", description: "The student becomes eligible for room allocation.", label: "Approve" }}>Approve</ActionButton>
              </div>
              <ActionForm action={reviewApplication} submit="Request information" reset className="mb-4">
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="decision" value="ADDITIONAL_INFO_REQUIRED" />
                <Field name="note" label="What do you need?" rows={2} required />
              </ActionForm>
              <ActionForm action={reviewApplication} submit="Reject" reset>
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="decision" value="REJECTED" />
                <Field name="note" label="Reason" rows={2} />
              </ActionForm>
            </Panel>
          )}
          {a.status === "APPROVED" && a.allocations.length === 0 && (
            <Panel title="Next step"><p className="mb-3 text-sm text-muted-foreground">This student is approved and ready for room allocation.</p><LinkButton href={`${base}/allocations/new?application=${a.id}`}>Allocate room</LinkButton></Panel>
          )}
          {(a.status === "SIGNED" || a.status === "ROOM_ALLOCATED" || a.status === "AGREEMENT_SENT") && (
            <Panel title="Move-in readiness">
              <ActionButton action={reviewApplication} fields={{ id: a.id, decision: "MOVE_IN_READY" }}>Mark Move-in Ready</ActionButton>
            </Panel>
          )}
          {a.allocations.length > 0 && <Panel title="Allocation"><Link href={`${base}/allocations/${a.allocations[0].id}`} className="text-sm text-brand-ink hover:underline">View allocation</Link></Panel>}
        </div>
      </div>
    </>
  );
}
