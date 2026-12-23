import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, Field } from "@/components/forms/form";
import { Panel } from "@/components/layout/page";
import { StudentPicker } from "@/components/messaging/student-picker";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { can } from "@/lib/permissions/actor";
import { sendMessage } from "@/modules/messaging/actions";
import { TEMPLATE_VARIABLES } from "@/modules/messaging/templates";
import { db } from "@/lib/database/client";
import { studentScope } from "@/lib/permissions/scope";

export const metadata: Metadata = { title: "Send a message" };

export default async function SendMessage({ params, searchParams }: AreaProps) {
  const { actor } = await backOffice(params);
  if (!can(actor, "notifications.send")) notFound();
  const preselected = (await searchParams).student;
  const students = await db.student.findMany({
    where: studentScope(actor),
    select: { id: true, institution: true, user: { select: { name: true, whatsappOptIn: true } }, allocations: { where: { status: "ACTIVE" }, take: 1, select: { bed: { select: { room: { select: { roomNumber: true, property: { select: { name: true } } } } } } } } },
    orderBy: { user: { name: "asc" } },
    take: 500,
  });
  return (
    <Panel title="Send a WhatsApp message" description="Goes only to students who have agreed to WhatsApp and have a valid number; others are listed as not sent." className="max-w-3xl">
      <ActionForm action={sendMessage} submit="Send" reset>
        <StudentPicker
          students={students.map((s) => ({ id: s.id, name: s.user.name, detail: [s.allocations[0]?.bed.room.property.name, s.user.whatsappOptIn ? null : "no WhatsApp consent"].filter(Boolean).join(" · ") || s.institution || undefined }))}
          defaultSelected={typeof preselected === "string" ? [preselected] : []}
        />
        <Field name="body" label="Message" rows={5} required hint={`You can use: ${Object.keys(TEMPLATE_VARIABLES).map((k) => `{${k}}`).join(" ")}`} />
        <Field name="sendAt" label="Send later (optional)" type="datetime-local" hint="Leave empty to send now. Uses the organization time zone." />
      </ActionForm>
    </Panel>
  );
}
