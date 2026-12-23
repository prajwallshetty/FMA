import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, CreditCard, FileSignature, Home } from "lucide-react";
import { ActionForm, Field } from "@/components/forms/form";
import { InvitationPanel } from "@/components/layout/invitation-panel";
import { Facts, Kpi, KpiGrid, LinkButton, Panel } from "@/components/layout/page";
import { AccessLinkPanel } from "@/components/students/access-link-panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { addNote } from "@/modules/students/actions";
import { accessLinkStatus } from "@/modules/students/access-link";
import { overviewData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student" };

const PAYMENT_TONE = { OVERDUE: "danger", PENDING: "warning", UP_TO_DATE: "success", NONE: "neutral" } as const;
const PAYMENT_LABEL = { OVERDUE: "Overdue", PENDING: "Pending", UP_TO_DATE: "Up to date", NONE: "No invoices" } as const;

export default async function StudentOverview({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const d = await load(overviewData(actor, id));
  const s = d.core;
  const stay = s.allocations[0];
  const link = await accessLinkStatus(actor, id);
  return (
    <div className="grid gap-4">
      <KpiGrid className="mb-0 sm:mb-0">
        <Kpi label="Accommodation" value={stay ? stay.bed.room.property.name : "None"} hint={stay ? `Room ${stay.bed.room.roomNumber}, ${stay.bed.label}` : "Not allocated"} icon={Home} tone="navy" href={`${base}/students/${id}/accommodation`} />
        <Kpi label="Monthly rent" value={stay?.agreement ? formatMoney(stay.agreement.monthlyRent, stay.agreement.currency) : "—"} hint={stay?.agreement ? `Deposit ${formatMoney(stay.agreement.depositAmount, stay.agreement.currency)}` : "No agreement yet"} icon={CreditCard} tone="brand" href={`${base}/students/${id}/financials`} />
        <Kpi label="Balance due" value={formatMoney(d.outstanding, d.currency)} hint={<StatusBadge status={d.payment} tone={PAYMENT_TONE[d.payment]} label={PAYMENT_LABEL[d.payment]} />} icon={CreditCard} tone={d.payment === "OVERDUE" ? "danger" : "default"} href={`${base}/students/${id}/financials`} />
        <Kpi label="Agreement" value={d.contract ? <StatusBadge status={d.contract.status} /> : "—"} hint={d.contract?.expiresAt ? `Expires ${formatDate(d.contract.expiresAt)}` : "No contract sent"} icon={FileSignature} tone="success" href={`${base}/students/${id}/documents`} />
      </KpiGrid>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Personal information" className="lg:col-span-2" actions={can(actor, "students.write") ? <LinkButton href={`${base}/students/${id}/edit`} variant="ghost" size="sm">Edit</LinkButton> : undefined}>
          <Facts
            items={[
              ["Email", s.user.email],
              ["Phone", s.user.phone],
              ["Date of birth", s.dateOfBirth ? formatDate(s.dateOfBirth) : null],
              ["Nationality", s.nationality],
              ["University", s.institution],
              ["Course", s.courseOfStudy],
              ["Student number", s.studentNumber],
              ["Home address", [s.addressLine, s.city, s.postcode, s.country].filter(Boolean).join(", ")],
              ["Emergency contact", [s.emergencyName, s.emergencyRelation && `(${s.emergencyRelation})`, s.emergencyPhone].filter(Boolean).join(" ")],
              ["Last signed in", s.user.lastLoginAt ? formatDateTime(s.user.lastLoginAt) : "Never"],
            ]}
          />
        </Panel>

        <Panel title="Important dates">
          <Facts
            items={[
              ["Registered", formatDate(s.createdAt)],
              ["Latest application", d.application ? `${formatDate(d.application.submittedAt)} · ${d.application.property?.name ?? "no property"}` : null],
              ["Move-in", stay ? formatDate(stay.startDate) : null],
              ["Move-out", stay ? formatDate(stay.endDate) : null],
              ["Next payment due", d.nextDue ? `${formatDate(d.nextDue.dueDate)} · ${formatMoney(d.nextDue.amount - d.nextDue.amountPaid, d.nextDue.currency)}` : null],
            ]}
          />
        </Panel>
      </div>

      <InvitationPanel actor={actor} userId={s.user.id} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Quick actions" description="Common next steps for this student.">
          <div className="grid gap-2 sm:grid-cols-2">
            {can(actor, "allocations.write") && !stay && <LinkButton variant="outline" href={`${base}/allocations/new?student=${id}`}><Home className="size-4" aria-hidden />Allocate a room</LinkButton>}
            {can(actor, "rent.read") && <LinkButton variant="outline" href={`${base}/students/${id}/financials`}><CreditCard className="size-4" aria-hidden />View payments</LinkButton>}
            {can(actor, "cleaning.manage") && <LinkButton variant="outline" href={`${base}/cleaning/new`}><CalendarClock className="size-4" aria-hidden />Schedule cleaning</LinkButton>}
            {can(actor, "maintenance.create") && <LinkButton variant="outline" href={`${base}/maintenance/new`}>Log maintenance</LinkButton>}
            {can(actor, "notifications.send") ? <LinkButton variant="outline" href={`${base}/messages/send?student=${id}`}>Send a WhatsApp message</LinkButton> : <LinkButton variant="outline" href={`${base}/students/${id}/communication`}>Messages and notes</LinkButton>}
            <LinkButton variant="outline" href={`${base}/students/${id}/activity`}>View activity</LinkButton>
          </div>
        </Panel>

        <Panel title="Secure access link" description="Personal sign-in link for this student.">
          <AccessLinkPanel
            studentId={id}
            canManage={can(actor, "students.write")}
            status={{
              state: link.state,
              expiresAt: "expiresAt" in link && link.expiresAt ? formatDate(link.expiresAt) : undefined,
              lastUsedAt: "lastUsedAt" in link && link.lastUsedAt ? formatDateTime(link.lastUsedAt) : undefined,
              useCount: "useCount" in link ? link.useCount : undefined,
            }}
          />
        </Panel>
      </div>

      <Panel title="Staff notes" description="Internal only. Students cannot see these.">
        {can(actor, "students.write") && (
          <ActionForm action={addNote} submit="Add note" reset className="mb-4">
            <input type="hidden" name="id" value={id} />
            <Field name="body" label="New note" rows={3} placeholder="Write something the team should know" required />
          </ActionForm>
        )}
        {d.notes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No notes yet.</p>
        ) : (
          <ul className="grid gap-3">
            {d.notes.map((n) => (
              <li key={n.id} className="rounded-xl bg-muted/60 px-3.5 py-3 text-sm">
                <p className="whitespace-pre-wrap">{n.body}</p>
                <p className="mt-1.5 text-xs text-muted-foreground">{n.author?.name ?? "Former user"} · {formatDateTime(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs">
          <Link href={`${base}/students/${id}/communication`} className="text-brand-ink hover:underline">See all notes and messages</Link>
        </p>
      </Panel>
    </div>
  );
}
