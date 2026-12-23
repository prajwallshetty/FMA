import type { Metadata } from "next";
import { Sparkles } from "lucide-react";
import { EmptyState, LinkButton, ListRow, Panel } from "@/components/layout/page";
import { ActionButton } from "@/components/forms/form";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatDateTime } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { markDutyDone } from "@/modules/messaging/actions";
import { cleaningData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student cleaning" };

export default async function StudentCleaning({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const { tasks, duties } = await load(cleaningData(actor, id));
  const now = new Date();
  const open = tasks.filter((t) => !["COMPLETED", "REJECTED"].includes(t.status));
  const upcoming = open.filter((t) => t.scheduledFor >= now).reverse();
  const missed = open.filter((t) => t.scheduledFor < now);
  const done = tasks.filter((t) => t.status === "COMPLETED");

  const list = (items: typeof tasks, empty: string) =>
    items.length === 0 ? (
      <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">{empty}</p>
    ) : (
      <ul>
        {items.map((t) => (
          <ListRow
            key={t.id}
            href={`${base}/cleaning/${t.id}`}
            title={t.title}
            meta={`${formatDateTime(t.scheduledFor)} · ${t.property.name}${t.room ? ` · room ${t.room.roomNumber}` : ""} · ${t.assignedTo.name}`}
            trailing={<StatusBadge status={t.status} />}
          />
        ))}
      </ul>
    );

  return (
    <div className="grid gap-4">
      <Panel title="Student cleaning schedule" description="The turns this student is responsible for. Reminders follow this list." flush>
        {duties.length === 0 ? (
          <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">No turns scheduled. Switch on the student cleaning schedule in Settings → Reminders.</p>
        ) : (
          <ul>
            {duties.map((d) => (
              <ListRow
                key={d.id}
                title={formatDate(d.dueDate)}
                meta={d.completedAt ? `Completed ${formatDateTime(d.completedAt)}` : d.dueDate < now ? "Not completed" : "Upcoming"}
                trailing={
                  <span className="flex items-center gap-2">
                    <StatusBadge status={d.status} />
                    {d.status !== "DONE" && can(actor, "cleaning.manage") && <ActionButton action={markDutyDone} fields={{ id: d.id }} size="sm">Mark done</ActionButton>}
                  </span>
                }
              />
            ))}
          </ul>
        )}
      </Panel>
      {tasks.length === 0 && (
        <Panel>
          <EmptyState
            icon={Sparkles}
            title="No professional cleaning scheduled for this room"
            description="Cleaning tasks for the rooms this student has stayed in appear here."
            action={can(actor, "cleaning.manage") ? <LinkButton href={`${base}/cleaning/new`}>Schedule cleaning</LinkButton> : undefined}
          />
        </Panel>
      )}
      {tasks.length > 0 && (
        <>
          <Panel title="Upcoming" description="Scheduled and not yet due." flush>{list(upcoming, "Nothing upcoming.")}</Panel>
          <Panel title="Missed or overdue" description="Past their scheduled time and not completed." flush>{list(missed, "Nothing missed.")}</Panel>
          <Panel title="Completed" description="Cleaning history for this student's room." flush>{list(done, "Nothing completed yet.")}</Panel>
        </>
      )}
    </div>
  );
}
