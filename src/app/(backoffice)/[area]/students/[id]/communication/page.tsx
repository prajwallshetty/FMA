import type { Metadata } from "next";
import { Mail, MessageCircle, Bell } from "lucide-react";
import { ActionForm, Field } from "@/components/forms/form";
import { EmptyState, ListRow, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDateTime } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { addNote } from "@/modules/students/actions";
import { communicationData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student communication" };

const CHANNEL = { WHATSAPP: { label: "WhatsApp", icon: MessageCircle }, EMAIL: { label: "Email", icon: Mail }, IN_APP: { label: "In app", icon: Bell } } as const;

export default async function StudentCommunication({ params }: RecordProps) {
  const { actor } = await backOffice(params);
  const { id } = await params;
  const { messages, notes } = await load(communicationData(actor, id));
  return (
    <div className="grid gap-4">
      <Panel title="Messages sent to this student" description="WhatsApp, email and in-app notifications, including reminders." flush>
        {messages.length === 0 ? (
          <EmptyState icon={MessageCircle} title="Nothing sent yet" description="Reminders and notices will be listed here with their delivery status." />
        ) : (
          <ul>
            {messages.map((m) => {
              const channel = CHANNEL[m.channel];
              const Icon = channel.icon;
              return (
                <li key={m.id}><ListRow
                  icon={<span className="flex size-9 items-center justify-center rounded-full bg-brand-soft text-brand-ink" aria-hidden><Icon className="size-4" /></span>}
                  title={m.title}
                  meta={`${channel.label} · ${formatDateTime(m.at)}${m.error ? ` · ${m.error}` : ""}`}
                  trailing={<StatusBadge status={m.status} />}
                /></li>
              );
            })}
          </ul>
        )}
      </Panel>

      <Panel title="Staff notes" description="Only staff can see these.">
        {can(actor, "students.write") && (
          <ActionForm action={addNote} submit="Add note" reset className="mb-4">
            <input type="hidden" name="id" value={id} />
            <Field name="body" label="New note" rows={3} required />
          </ActionForm>
        )}
        {notes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No notes yet.</p>
        ) : (
          <ul className="grid gap-3">
            {notes.map((n) => (
              <li key={n.id} className="rounded-xl bg-muted/60 px-3.5 py-3 text-sm">
                <p className="whitespace-pre-wrap">{n.body}</p>
                <p className="mt-1.5 text-xs text-muted-foreground">{n.author?.name ?? "Added automatically"} · {formatDateTime(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
