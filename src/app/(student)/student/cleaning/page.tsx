import type { Metadata } from "next";
import { CheckCircle2, Sparkles } from "lucide-react";
import { ActionButton } from "@/components/forms/form";
import { EmptyState, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDate, todayIn } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { markDutyDone } from "@/modules/messaging/actions";
import { ownDuties } from "@/modules/cleaning/duties";

export const metadata: Metadata = { title: "My cleaning" };

export default async function StudentCleaning() {
  const actor = await requireActor("STUDENT");
  const duties = await ownDuties(actor);
  const today = todayIn((await getSettings()).timeZone);
  const open = duties.filter((d) => d.status !== "DONE").sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  const done = duties.filter((d) => d.status === "DONE");
  return (
    <>
      <PageHeader title="My cleaning" description="You look after the cleaning of your own accommodation. Mark each turn as done when you have finished it." />
      <div className="grid gap-4">
        <Panel title="To do" flush>
          {open.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Nothing to clean right now" description="Your next cleaning turn will appear here." />
          ) : (
            <ul>
              {open.map((d) => {
                const late = d.status === "MISSED" || d.dueDate < today;
                return (
                  <ListRow
                    key={d.id}
                    icon={<span className="flex size-9 items-center justify-center rounded-full bg-brand-soft text-brand-ink" aria-hidden><Sparkles className="size-4" /></span>}
                    title={d.dueDate.getTime() === today.getTime() ? "Today" : formatDate(d.dueDate)}
                    meta={late ? "This turn was missed. You can still mark it done." : "Complete your cleaning checklist"}
                    trailing={
                      <span className="flex items-center gap-2">
                        {late && <StatusBadge status="OVERDUE" label="Overdue" />}
                        <ActionButton action={markDutyDone} fields={{ id: d.id }} variant="default" size="sm">Mark done</ActionButton>
                      </span>
                    }
                  />
                );
              })}
            </ul>
          )}
        </Panel>
        {done.length > 0 && (
          <Panel title="Completed" flush>
            <ul>
              {done.map((d) => (
                <ListRow key={d.id} title={formatDate(d.dueDate)} meta={d.completedAt ? `Done ${formatDate(d.completedAt)}` : undefined} trailing={<StatusBadge status="COMPLETED" label="Done" />} />
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
