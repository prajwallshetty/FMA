import type { Metadata } from "next";
import { Sparkles } from "lucide-react";
import { EmptyState, LinkButton, ListRow, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDateTime } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { cleaningData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student cleaning" };

export default async function StudentCleaning({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const { tasks } = await load(cleaningData(actor, id));
  const upcoming = tasks.filter((t) => t.status === "ASSIGNED").reverse();
  const missed = tasks.filter((t) => ["MISSED", "REJECTED"].includes(t.status));
  const done = tasks.filter((t) => ["COMPLETED", "VERIFIED"].includes(t.status));

  const list = (items: typeof tasks, empty: string) =>
    items.length === 0 ? (
      <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">{empty}</p>
    ) : (
      <ul>
        {items.map((t) => (
          <li key={t.id}><ListRow
            href={`${base}/cleaning/${t.id}`}
            title={t.title}
            meta={`${formatDateTime(t.scheduledFor)} · ${t.property.name}${t.room ? ` · room ${t.room.roomNumber}` : ""}`}
            trailing={<StatusBadge status={t.status} />}
          /></li>
        ))}
      </ul>
    );

  return (
    <div className="grid gap-4">
      {tasks.length === 0 && (
        <Panel>
          <EmptyState
            icon={Sparkles}
            title="No cleaning assigned"
            description="Cleaning tasks this student is responsible for appear here."
            action={can(actor, "cleaning.manage") ? <LinkButton href={`${base}/cleaning/new`}>Schedule cleaning</LinkButton> : undefined}
          />
        </Panel>
      )}
      {tasks.length > 0 && (
        <>
          <Panel title="Upcoming" description="Assigned and not done yet." flush>{list(upcoming, "Nothing upcoming.")}</Panel>
          <Panel title="Missed or sent back" description="Not done in time, or not accepted by a manager." flush>{list(missed, "Nothing missed.")}</Panel>
          <Panel title="Completed" description="Done by the student, with the manager's check where given." flush>{list(done, "Nothing completed yet.")}</Panel>
        </>
      )}
    </div>
  );
}
