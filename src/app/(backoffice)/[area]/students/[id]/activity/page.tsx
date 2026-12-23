import type { Metadata } from "next";
import { Activity, BedDouble, CreditCard, FileSignature, KeyRound, ClipboardList, StickyNote, UserCog } from "lucide-react";
import { EmptyState, Panel } from "@/components/layout/page";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { activityData, type TimelineEvent } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student activity" };

const ICONS: Record<TimelineEvent["kind"], typeof Activity> = {
  application: ClipboardList, allocation: BedDouble, stay: KeyRound, payment: CreditCard, contract: FileSignature, account: UserCog, note: StickyNote,
};

export default async function StudentActivity({ params }: RecordProps) {
  const { actor } = await backOffice(params);
  const { id } = await params;
  const { events } = await load(activityData(actor, id));
  return (
    <Panel title="Activity history" description="Applications, room changes, payments, signatures and check-ins, newest first.">
      {events.length === 0 ? (
        <EmptyState icon={Activity} title="No activity yet" />
      ) : (
        <ol className="relative grid gap-0">
          {events.map((e, i) => {
            const Icon = ICONS[e.kind];
            return (
              <li key={`${e.at.toISOString()}-${i}`} className="relative flex gap-3 pb-5 last:pb-0">
                {i < events.length - 1 && <span className="absolute top-9 bottom-0 left-[1.0625rem] w-px bg-border" aria-hidden />}
                <span className="z-10 flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-ink" aria-hidden><Icon className="size-4" /></span>
                <div className="min-w-0 pt-0.5">
                  <p className="text-sm font-semibold text-primary">{titleCase(e.title)}</p>
                  {e.detail && <p className="text-xs text-muted-foreground">{e.detail}</p>}
                  <p className="mt-0.5 text-xs text-muted-foreground">{formatDateTime(e.at)}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
