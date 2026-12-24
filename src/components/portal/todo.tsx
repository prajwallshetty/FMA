import Link from "next/link";
import { BedDouble, ChevronLeft, ChevronRight, CreditCard, FileSignature, Lightbulb, SearchCheck, Sparkles, type LucideIcon } from "lucide-react";
import { EmptyState, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { addDays, addMonths, endOfMonth, formatDate, isoDate, startOfMonth } from "@/lib/format";
import { cn } from "cn";
import type { Entry } from "@/modules/portal/todo";

const ICONS: Record<Entry["kind"], LucideIcon> = { rent: CreditCard, cleaning: Sparkles, agreement: FileSignature, inspection: SearchCheck, move: BedDouble, reminder: Lightbulb };

function dueLabel(e: Entry, today: Date) {
  if (!e.day) return "No fixed date";
  const days = Math.round((e.day.getTime() - today.getTime()) / 86_400_000);
  const day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : formatDate(e.day);
  return e.time ? `${day}, ${e.time}` : day;
}

export function TodoList({ entries, today, link, empty }: { entries: Entry[]; today: Date; link: (tab: string) => string; empty: string }) {
  if (entries.length === 0) return <EmptyState title={empty} />;
  return (
    <ul>
      {entries.map((e) => {
        const Icon = ICONS[e.kind];
        const late = e.state === "todo" && e.day !== null && e.day < today;
        const body = (
          <>
            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", late ? "bg-danger-soft text-destructive" : "bg-brand-soft text-brand-ink")} aria-hidden><Icon className="size-[1.1rem]" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-primary">{e.title}</span>
              {e.detail && <span className="mt-0.5 block text-xs text-muted-foreground">{e.detail}</span>}
              <span className="mt-0.5 block text-xs text-muted-foreground">{dueLabel(e, today)}</span>
            </span>
            {late && <StatusBadge status="OVERDUE" />}
            {e.tab !== "todo" && <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden />}
          </>
        );
        const row = "flex items-start gap-3 px-4 py-3 sm:px-5";
        return (
          <li key={`${e.kind}-${e.id}`} className="border-b border-border last:border-0">
            {e.tab === "todo" ? <div className={row}>{body}</div> : <Link href={link(e.tab)} className={cn(row, "transition-colors hover:bg-brand-soft/45")}>{body}</Link>}
          </li>
        );
      })}
    </ul>
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TONE = { todo: "bg-brand-soft text-brand-ink", info: "bg-info-soft text-primary", done: "bg-muted text-muted-foreground" };
const STATE = { todo: "To do", info: "Good to know", done: "Done" };

/** A month grid from tablet size up, a day-by-day list on phones. */
export function ActivityCalendar({ month, today, entries, base }: { month: Date; today: Date; entries: Entry[]; base: string }) {
  const name = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(month);
  const at = (delta: number) => `${base}&month=${isoDate(addMonths(startOfMonth(month), delta)).slice(0, 7)}`;
  const first = addDays(month, -((month.getUTCDay() + 6) % 7));
  const weeks = Array.from({ length: Math.ceil((Math.round((endOfMonth(month).getTime() - first.getTime()) / 86_400_000) + 1) / 7) }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d)));
  const on = (day: Date) => entries.filter((e) => e.day!.getTime() === day.getTime());
  const days = [...new Set(entries.map((e) => e.day!.getTime()))].map((t) => new Date(t));
  const nav = "flex size-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-primary";
  return (
    <Panel
      title={name}
      flush
      actions={
        <span className="flex items-center">
          <Link href={at(-1)} scroll={false} aria-label="Previous month" className={nav}><ChevronLeft className="size-5" aria-hidden /></Link>
          <Link href={at(1)} scroll={false} aria-label="Next month" className={nav}><ChevronRight className="size-5" aria-hidden /></Link>
        </span>
      }
    >
      <table className="hidden w-full table-fixed border-collapse md:table">
        <caption className="sr-only">Your dates in {name}</caption>
        <thead>
          <tr>{WEEKDAYS.map((d) => <th key={d} scope="col" className="px-2 py-2 text-left text-xs font-medium text-muted-foreground"><abbr title={d} className="no-underline">{d.slice(0, 3)}</abbr></th>)}</tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={isoDate(week[0])}>
              {week.map((day) => {
                const inside = day.getUTCMonth() === month.getUTCMonth();
                const isToday = day.getTime() === today.getTime();
                return (
                  <td key={isoDate(day)} className="h-20 border-t border-r border-border p-1.5 align-top last:border-r-0">
                    {inside && (
                      <>
                        <span className={cn("inline-flex size-6 items-center justify-center rounded-full text-xs", isToday ? "bg-primary font-bold text-primary-foreground" : "text-foreground")}>{day.getUTCDate()}{isToday && <span className="sr-only"> (today)</span>}</span>
                        <ul className="mt-1 grid gap-1">
                          {on(day).map((e) => <li key={`${e.kind}-${e.id}`} title={`${e.time ? `${e.time} ` : ""}${e.title}`} className={cn("line-clamp-2 rounded-md px-1.5 py-0.5 text-xs leading-snug break-words", TONE[e.state], e.state === "done" && "line-through")}>{e.title}</li>)}
                        </ul>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="md:hidden">
        {days.length === 0 ? <EmptyState title="Nothing this month" /> : (
          <ul>
            {days.map((day) => (
              <li key={day.getTime()} className="flex gap-3 border-b border-border px-4 py-3 last:border-0">
                <span className={cn("w-11 shrink-0 text-center text-xs", day.getTime() === today.getTime() ? "font-bold text-brand-ink" : "text-muted-foreground")}>
                  {WEEKDAYS[(day.getUTCDay() + 6) % 7].slice(0, 3)}<span className="block font-heading text-lg leading-tight font-bold text-primary">{day.getUTCDate()}</span>
                </span>
                <ul className="grid min-w-0 flex-1 gap-1.5">
                  {on(day).map((e) => <li key={`${e.kind}-${e.id}`} className={cn("rounded-lg px-2.5 py-1.5 text-sm", TONE[e.state])}><span className={cn("font-medium", e.state === "done" && "line-through")}>{e.title}</span><span className="block text-xs">{[e.time, STATE[e.state]].filter(Boolean).join(" · ")}</span></li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
