import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { StudentProfileFields } from "@/components/forms/student-fields";
import { AccessLinkPanel } from "@/components/layout/access-link-panel";
import { EmptyState, Facts, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { updateStudent } from "@/modules/students/actions";
import { getStudent } from "@/modules/students/service";
import { AccessSubjectType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Student" };

function Rows({ items, empty }: { items: { key: string; main: React.ReactNode; detail: string; side: React.ReactNode }[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul>
      {items.map((i) => (
        <li key={i.key} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
          <span className="min-w-0"><span className="block font-medium text-primary">{i.main}</span><span className="text-xs text-muted-foreground">{i.detail}</span></span>
          <span className="tabular shrink-0">{i.side}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function StudentPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const s = await load(getStudent(actor, id));
  const write = can(actor, "students.write");
  return (
    <>
      <PageHeader
        title={s.name}
        description={s.email}
        crumbs={[{ label: "Students", href: `${base}/students` }, { label: s.name }]}
        actions={<><StatusBadge status={s.status} /><LinkButton variant="outline" href={`${base}/applications?newFor=${s.id}`}>New application</LinkButton></>}
      />
      <Tabs defaultValue="overview">
        <TabsList className="mb-3 flex-wrap">
          <TabsTrigger value="overview">Overview & Link</TabsTrigger>
          <TabsTrigger value="applications">Applications</TabsTrigger>
          <TabsTrigger value="accommodation">Accommodation</TabsTrigger>
          <TabsTrigger value="payments">Rent & Deposits</TabsTrigger>
          <TabsTrigger value="cleaning">Cleaning</TabsTrigger>
          <TabsTrigger value="edit">Edit</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="grid gap-4">
          <AccessLinkPanel subjectType={AccessSubjectType.STUDENT} subjectId={s.id} activeToken={s.accessTokens[0] ?? null} canManage={write} />
          <Panel title="Profile">
            <Facts items={[["Phone", s.phone], ["Date of birth", s.dateOfBirth ? formatDate(s.dateOfBirth) : null], ["Nationality", s.nationality], ["Institution", s.institution], ["Course", s.courseOfStudy], ["Student number", s.studentNumber], ["Address", [s.addressLine, s.city, s.postcode, s.country].filter(Boolean).join(", ")]]} />
          </Panel>
          <Panel title="Emergency contact"><Facts items={[["Name", s.emergencyName], ["Phone", s.emergencyPhone], ["Relationship", s.emergencyRelation]]} /></Panel>
          <Panel title="Documents" flush>
            <Rows empty="No documents" items={s.documents.map((d) => ({ key: d.id, main: <a href={`/api/documents/${d.id}/download`} className="hover:underline">{d.title}</a>, detail: `v${d.currentVersion}`, side: formatDate(d.createdAt) }))} />
          </Panel>
        </TabsContent>
        <TabsContent value="applications"><Panel flush>
          <Rows empty="No applications" items={s.applications.map((a) => ({ key: a.id, main: <Link href={`${base}/applications/${a.id}`} className="hover:underline">{a.property?.name ?? a.preferredLocation ?? "Application"}</Link>, detail: `Submitted ${formatDate(a.submittedAt)}`, side: <StatusBadge status={a.status} /> }))} />
        </Panel></TabsContent>
        <TabsContent value="accommodation"><Panel flush>
          <Rows empty="No accommodation history" items={s.allocations.map((a) => ({ key: a.id, main: <Link href={`${base}/allocations/${a.id}`} className="hover:underline">{a.bed.room.property.name}, room {a.bed.room.roomNumber}</Link>, detail: `${formatDate(a.startDate)} to ${formatDate(a.endDate)}`, side: <StatusBadge status={a.status} /> }))} />
        </Panel></TabsContent>
        <TabsContent value="payments" className="grid gap-4">
          <Panel title="Invoices" flush>
            <Rows empty="No invoices" items={s.invoices.map((i) => ({ key: i.id, main: i.number, detail: `Due ${formatDate(i.dueDate)}`, side: <span className="flex items-center gap-2">{formatMoney(i.amount, i.currency)}<StatusBadge status={i.status} /></span> }))} />
          </Panel>
          <Panel title="Payments" flush>
            <Rows empty="No payments" items={s.payments.map((p) => ({ key: p.id, main: p.receiptNumber, detail: formatDate(p.paidAt), side: formatMoney(p.amount, p.currency) }))} />
          </Panel>
          <Panel title="Deposits" flush>
            <Rows empty="No deposits" items={s.deposits.map((d) => ({ key: d.id, main: formatMoney(d.amount, d.currency), detail: `Paid: ${formatMoney(d.amountPaid, d.currency)} · Refunded: ${formatMoney(d.refundedAmount, d.currency)}`, side: <StatusBadge status={d.status} /> }))} />
          </Panel>
        </TabsContent>
        <TabsContent value="cleaning"><Panel flush>
          <Rows empty="No cleaning tasks assigned" items={s.cleaningTasks.map((t) => ({ key: t.id, main: <Link href={`${base}/cleaning/${t.id}`} className="hover:underline">{t.title}</Link>, detail: `${t.property.name} · ${formatDate(t.scheduledFor)}`, side: <StatusBadge status={t.status} /> }))} />
        </Panel></TabsContent>
        <TabsContent value="edit"><Panel className="max-w-3xl">
          <ActionForm action={updateStudent} submit="Save changes" className="sm:grid-cols-2">
            <input type="hidden" name="id" value={s.id} />
            <Field name="name" label="Full name" defaultValue={s.name} required />
            <Field name="phone" label="Phone" defaultValue={s.phone} />
            <StudentProfileFields student={s} />
            <CheckField name="whatsappOptIn" label="Send WhatsApp notifications" defaultChecked={s.whatsappOptIn} />
          </ActionForm>
        </Panel></TabsContent>
      </Tabs>
    </>
  );
}
