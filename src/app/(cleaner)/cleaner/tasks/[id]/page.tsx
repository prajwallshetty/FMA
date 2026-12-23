import type { Metadata } from "next";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { PhotoGrid, PropertyMap } from "@/components/layout/shared-lists";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDateTime, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { advanceTask, completeTask, reportProblem, toggleChecklist, uploadPhoto } from "@/modules/cleaning/actions";
import { getCleaningTask } from "@/modules/cleaning/service";

export const metadata: Metadata = { title: "Task" };

const bigButton = "h-11 w-full text-base";

export default async function CleanerTask({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("CLEANER");
  const { id } = await params;
  const t = await load(getCleaningTask(actor, id));
  const working = t.status === "IN_PROGRESS";
  const closed = t.status === "COMPLETED" || t.status === "REJECTED";
  return (
    <>
      <PageHeader title={t.title} description={formatDateTime(t.scheduledFor)} crumbs={[{ label: "My tasks", href: "/cleaner/tasks" }, { label: "Task" }]} actions={<StatusBadge status={t.status} />} />
      <div className="mx-auto grid max-w-xl gap-3">
        <Panel title={t.room ? `${t.property.name}, room ${t.room.roomNumber}` : t.property.name}>
          <PropertyMap name={t.property.name} address={`${t.property.addressLine1}, ${t.property.postcode} ${t.property.city}`} />
          {t.instructions && <p className="mt-3 rounded-xl bg-muted p-3 text-sm">{t.instructions}</p>}
          {t.problemReport && <p className="mt-3 rounded-xl bg-warning-soft p-3 text-sm text-warning">{t.problemReport}</p>}
        </Panel>
        {t.status === "ASSIGNED" && (
          <div className="grid grid-cols-2 gap-2">
            <ActionButton action={advanceTask} fields={{ id, step: "accept" }} variant="default" className={bigButton}>Accept</ActionButton>
            <ActionButton action={advanceTask} fields={{ id, step: "reject" }} variant="destructive" className={bigButton} confirm={{ title: "Reject this task?", description: "Staff will be told so it can be reassigned.", label: "Reject" }}>Reject</ActionButton>
          </div>
        )}
        {(t.status === "ACCEPTED" || t.status === "REQUIRES_ATTENTION") && <ActionButton action={advanceTask} fields={{ id, step: "start" }} variant="default" className={bigButton}>Start task</ActionButton>}
        <Panel title="Checklist" flush>
          <ul>
            {t.checklist.map((item) => (
              <li key={item.id} className="border-b border-border last:border-0">
                <ActionButton action={toggleChecklist} fields={{ id: item.id, isDone: item.isDone ? "false" : "true" }} variant="ghost" className="h-12 w-full justify-start rounded-none px-4 text-sm font-normal">
                  <span aria-hidden className={`flex size-5 items-center justify-center rounded border ${item.isDone ? "border-success bg-success text-white" : "border-input"}`}>{item.isDone ? "✓" : ""}</span>
                  <span className="sr-only">{item.isDone ? "Done:" : "Not done:"}</span>
                  {item.label}
                </ActionButton>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Photographs">
          <PhotoGrid kind="cleaning" photos={t.photos.map((p) => ({ id: p.id, label: titleCase(p.stage) }))} />
          {(working || t.status === "ACCEPTED") && (
            <div className="mt-4">
              <ActionForm action={uploadPhoto} submit="Upload photo" reset>
                <input type="hidden" name="id" value={id} />
                <Field name="stage" label="Stage" options={[{ value: "BEFORE", label: "Before" }, { value: "AFTER", label: "After" }]} />
                <Field name="file" label="Photo" type="file" accept="image/*" capture="environment" required />
              </ActionForm>
            </div>
          )}
        </Panel>
        {working && (
          <Panel title="Finish">
            <ActionForm action={completeTask} submit="Mark completed" submitClass="[&_button]:h-11 [&_button]:w-full">
              <input type="hidden" name="id" value={id} />
              <Field name="note" label="Completion notes" rows={2} />
            </ActionForm>
          </Panel>
        )}
        {!closed && (
          <Panel title="Report a problem">
            <ActionForm action={reportProblem} submit="Report problem" reset>
              <input type="hidden" name="id" value={id} />
              <Field name="problem" label="What's wrong?" rows={2} required />
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  );
}
