import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ChevronRight, Clock, MapPin, Sparkles } from "lucide-react";
import { cn } from "cn";
import { EmptyState, HeroStat, PageHeader, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDateTime, todayIn } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { cleanerTasks } from "@/modules/cleaning/service";

export const metadata: Metadata = { title: "My tasks" };

/** No priority column exists on a cleaning task, so urgency is read from the
 *  scheduled time: overdue, due today, or later. */
function due(scheduledFor: Date, startOfToday: Date) {
  const startOfTomorrow = new Date(startOfToday.getTime() + 86_400_000);
  if (scheduledFor < startOfToday) return { label: "Overdue", className: "bg-danger-soft text-destructive" };
  if (scheduledFor < startOfTomorrow) return { label: "Due today", className: "bg-warning-soft text-warning" };
  return { label: "Upcoming", className: "bg-neutral-soft text-muted-foreground" };
}

export default async function CleanerTasks() {
  const actor = await requireActor("CLEANER");
  const [tasks, settings] = await Promise.all([cleanerTasks(actor, false), getSettings()]);
  const startOfToday = todayIn(settings.timeZone);
  const startOfTomorrow = new Date(startOfToday.getTime() + 86_400_000);
  const todayCount = tasks.filter((t) => t.scheduledFor >= startOfToday && t.scheduledFor < startOfTomorrow).length;
  const overdue = tasks.filter((t) => t.scheduledFor < startOfToday).length;
  const active = tasks.filter((t) => t.status === "IN_PROGRESS").length;

  return (
    <>
      <PageHeader title="My tasks" description={`Hello ${actor.name.split(" ")[0]}, here is your round.`} />

      <HeroStat
        className="mb-4"
        label="Scheduled today"
        value={todayCount}
        hint={overdue > 0 ? `${overdue} overdue · ${active} in progress` : `${tasks.length} open in total · ${active} in progress`}
        action={<Sparkles className="size-5 text-white/70" aria-hidden />}
      />

      {tasks.length === 0 ? (
        <Panel>
          <EmptyState icon={CheckCircle2} title="No tasks right now" description="New cleaning jobs assigned to you appear here." />
        </Panel>
      ) : (
        <ul className="grid gap-3">
          {tasks.map((t) => {
            const urgency = due(t.scheduledFor, startOfToday);
            return (
              <li key={t.id}>
                <Link
                  href={`/cleaner/tasks/${t.id}`}
                  className="flex min-h-20 items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-card transition-colors active:bg-brand-soft/50"
                >
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-ink" aria-hidden>
                    <Sparkles className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-heading truncate text-sm font-bold text-primary">{t.title}</span>
                      <span className={cn("rounded-full px-2 py-0.5 text-[0.65rem] font-semibold", urgency.className)}>{urgency.label}</span>
                    </span>
                    <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <MapPin className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">
                        {t.property.name}
                        {t.room ? `, room ${t.room.roomNumber}` : ""}
                      </span>
                    </span>
                    <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <Clock className="size-3.5 shrink-0" aria-hidden />
                        {formatDateTime(t.scheduledFor, settings.timeZone)}
                      </span>
                      <StatusBadge status={t.status} />
                    </span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
