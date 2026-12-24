import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { Panel } from "@/components/layout/page";
import { StudentPicker } from "@/components/messaging/student-picker";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { can } from "@/lib/permissions/actor";
import { sendMessage } from "@/modules/messaging/actions";
import { db } from "@/lib/database/client";
import { OPTION_LIMIT } from "@/modules/students/service";
import { propertyScope, studentScope } from "@/lib/permissions/scope";

export const metadata: Metadata = { title: "Send a message" };

export default async function SendMessage({ params, searchParams }: AreaProps) {
  const { actor } = await backOffice(params);
  if (!can(actor, "notifications.send")) notFound();
  const preselected = (await searchParams).student;
  const students = await db.student.findMany({
    where: { AND: [studentScope(actor), { erasedAt: null }] },
    select: { id: true, name: true, whatsappOptIn: true, institution: true, allocations: { where: { status: "ACTIVE" }, take: 1, select: { bed: { select: { room: { select: { roomNumber: true, property: { select: { name: true } } } } } } } } },
    orderBy: { name: "asc" },
    take: OPTION_LIMIT,
  });
  const properties = await db.property.findMany({ where: propertyScope(actor), select: { id: true, name: true }, orderBy: { name: "asc" } });
  return (
    <Panel title="Send a WhatsApp message" description="Goes only to students who have agreed to WhatsApp and have a valid number; others are listed as not sent." className="max-w-3xl">
      <ActionForm action={sendMessage} submit="Send" reset>
        <Field name="propertyId" label="Everyone living at (optional)" emptyOption="No property — only the students ticked below" options={properties.map((p) => ({ value: p.id, label: p.name }))} />
        <StudentPicker
          students={students.map((s) => ({ id: s.id, name: s.name, detail: [s.allocations[0]?.bed.room.property.name, s.whatsappOptIn ? null : "no WhatsApp consent"].filter(Boolean).join(" · ") || s.institution || undefined }))}
          defaultSelected={typeof preselected === "string" ? [preselected] : []}
        />
        <Field name="body" label="Message" rows={5} required hint="You can use {name} and {org}. WhatsApp only delivers a free message to someone who wrote to you in the last 24 hours." />
        <CheckField name="emailOthers" label="Email those WhatsApp cannot reach" hint="Students without WhatsApp consent or a valid number get the same message by email and in their portal. Sent at once." />
        <Field name="sendAt" label="Send later (optional)" type="datetime-local" hint="Leave empty to send now. Uses the organization time zone." />
      </ActionForm>
    </Panel>
  );
}
