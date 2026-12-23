import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { EmptyState, ListRow, Panel } from "@/components/layout/page";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/permissions/actor";
import { upcomingReminders } from "@/modules/messaging/reminders";
import { KIND_LABEL } from "@/modules/messaging/templates";

export const metadata: Metadata = { title: "Scheduled reminders" };

export default async function Upcoming({ params }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const items = await upcomingReminders(actor, 7);
  const byDay = new Map<string, typeof items>();
  for (const i of items) byDay.set(formatDate(i.day), [...(byDay.get(formatDate(i.day)) ?? []), i]);
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        What the reminder rules will send over the next 7 days, worked out with the same logic as the real run. Switch reminders on or off in{" "}
        {can(actor, "settings.manage") ? <Link className="text-brand-ink underline underline-offset-2" href={`${base}/settings/reminders`}>Reminder settings</Link> : "Reminder settings"}.
      </p>
      {items.length === 0 ? (
        <Panel><EmptyState icon={CalendarClock} title="Nothing scheduled for the next 7 days" description="Reminders appear here when a rent due date, cleaning turn, check-in or similar event is coming up." /></Panel>
      ) : (
        [...byDay.entries()].map(([day, list]) => (
          <Panel key={day} title={day} description={`${list.length} message${list.length === 1 ? "" : "s"}`} flush>
            <ul>
              {list.map((i) => (
                <li key={`${i.ruleName}-${i.studentId}-${i.day.toISOString()}`}><ListRow href={`${base}/students/${i.studentId}`} title={`${i.studentName} · ${KIND_LABEL[i.kind]}`} meta={i.body} /></li>
              ))}
            </ul>
          </Panel>
        ))
      )}
    </div>
  );
}
