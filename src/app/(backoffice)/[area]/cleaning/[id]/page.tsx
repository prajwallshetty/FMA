import type { Metadata } from "next";
import { Check, Circle } from "lucide-react";
import { ActionForm, Field } from "@/components/forms/form";
import { Facts, PageHeader, Panel } from "@/components/layout/page";
import { PhotoGrid } from "@/components/layout/shared-lists";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { reassignTask } from "@/modules/cleaning/actions";
import { getCleaningTask } from "@/modules/cleaning/service";
import { listCleaners } from "@/modules/users/service";

export const metadata: Metadata = { title: "Cleaning task" };

export default async function CleaningTaskPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const [t, cleaners] = await Promise.all([load(getCleaningTask(actor, id)), listCleaners()]);
  return (
    <>
      <PageHeader title={t.title} description={t.property.name} crumbs={[{ label: "Cleaning", href: `${base}/cleaning` }, { label: t.title }]} actions={<StatusBadge status={t.status} />} />
      <div className="grid max-w-3xl gap-4">
        <Panel title="Task">
          <Facts items={[["Room", t.room?.roomNumber ?? "Whole property"], ["Cleaner", t.assignedTo.name], ["Scheduled", formatDateTime(t.scheduledFor)], ["Started", formatDateTime(t.startedAt)], ["Completed", formatDateTime(t.completedAt)], ["Instructions", t.instructions], ["Completion note", t.completionNote]]} />
          {t.problemReport && <p className="mt-3 rounded-xl bg-warning-soft p-3 text-sm text-warning">Problem reported: {t.problemReport}</p>}
        </Panel>
        <Panel title="Checklist">
          <ul className="space-y-1.5 text-sm">
            {t.checklist.map((c) => <li key={c.id} className="flex items-center gap-2">{c.isDone ? <Check className="size-4 text-success" aria-label="Done" /> : <Circle className="size-4 text-muted-foreground" aria-label="Not done" />}{c.label}</li>)}
          </ul>
        </Panel>
        <Panel title="Photographs"><PhotoGrid kind="cleaning" photos={t.photos.map((p) => ({ id: p.id, label: titleCase(p.stage) }))} /></Panel>
        {t.status !== "COMPLETED" && (
          <Panel title="Reassign">
            <ActionForm action={reassignTask} submit="Reassign" className="max-w-xs">
              <input type="hidden" name="id" value={id} />
              <Field name="assignedToId" label="Cleaner" required options={cleaners.map((c) => ({ value: c.id, label: c.name }))} defaultValue={t.assignedTo.id} />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  );
}
