import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheck, CircleMinus, CircleX } from "lucide-react";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { EmptyState, Facts, PageHeader, Panel } from "@/components/layout/page";
import { PhotoGrid } from "@/components/layout/shared-lists";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { cancelInspection, completeInspection, moveInspection, openRepair } from "@/modules/inspections/actions";
import { inspectionState } from "@/modules/inspections/state";
import { getInspection, itemsOf } from "@/modules/inspections/service";
import { MaintenanceCategory, MaintenancePriority } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Inspection" };

const STATES = [["ok", "In order"], ["problem", "Problem"], ["", "Not checked"]] as const;

export default async function InspectionPage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const r = await load(getInspection(actor, id));
  const items = itemsOf(r.checklist);
  const where = `${r.property.name}${r.room ? `, room ${r.room.roomNumber}` : ", whole property"}`;
  const open = r.status === "SCHEDULED" && can(actor, "checkin.write");
  return (
    <>
      <PageHeader title={`${titleCase(r.type)} inspection`} description={where} crumbs={[{ label: "Inspections", href: `${base}/inspections` }, { label: where }]} actions={<StatusBadge status={inspectionState(r)} />} />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          {open ? (
            <Panel title="Record the inspection" description="The result follows from the points below. It cannot be changed after saving.">
              <ActionForm action={completeInspection} submit="Save inspection">
                <input type="hidden" name="id" value={id} />
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {items.map((item, i) => (
                    <li key={i} className="group px-3.5 py-3">
                      <fieldset className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                        <legend className="float-left w-full text-sm font-medium text-primary sm:w-auto sm:flex-1">{item.label}</legend>
                        <div className="flex flex-wrap gap-x-4">
                          {STATES.map(([value, label]) => (
                            <label key={value} className="flex min-h-9 items-center gap-1.5 text-sm">
                              <input type="radio" name={`item${i}`} value={value} defaultChecked={value === ""} className="size-4 accent-[var(--brand)]" />
                              {label}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      <div className="hidden pt-2 group-has-[[value=problem]:checked]:block"><Field name={`note${i}`} label="What is wrong?" /></div>
                    </li>
                  ))}
                </ul>
                <Field name="summary" label="Summary" rows={3} />
                <Field name="photos" label="Photos" type="file" accept="image/png,image/jpeg,image/webp" multiple hint="Up to 8, 4 MB in total." />
              </ActionForm>
            </Panel>
          ) : (
            <Panel title="Checklist" flush>
              <ul>
                {items.map((item, i) => (
                  <li key={i} className="flex items-start gap-3 border-b border-border px-4 py-3 text-sm last:border-0 sm:px-5">
                    {item.ok === null ? <CircleMinus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> : item.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />}
                    <span className="min-w-0 flex-1"><span className="font-medium text-primary">{item.label}</span>{item.note && <span className="block text-muted-foreground">{item.note}</span>}</span>
                    <span className="shrink-0 text-muted-foreground">{item.ok === null ? "Not checked" : item.ok ? "In order" : "Problem"}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {r.findings && <Panel title="Findings"><p className="text-sm whitespace-pre-line">{r.findings}</p></Panel>}
          {r.status === "COMPLETED" && <Panel title="Photographs"><PhotoGrid kind="inspection" photos={r.photos.map((p, i) => ({ id: p.id, label: `Photo ${i + 1}` }))} /></Panel>}
        </div>
        <div className="grid gap-4">
          {r.maintenance ? (
            <Panel title="Repair"><p className="flex flex-wrap items-center justify-between gap-2 text-sm"><Link href={`${base}/maintenance/${r.maintenance.id}`} className="font-medium text-primary underline underline-offset-2 hover:text-brand-ink">{r.maintenance.title}</Link><StatusBadge status={r.maintenance.status} /></p></Panel>
          ) : r.result === "ACTION_NEEDED" && can(actor, "checkin.write") && can(actor, "maintenance.create") && (
            <Panel title="Start a repair" description="The findings are copied into the request.">
              <ActionForm action={openRepair} submit="Start repair">
                <input type="hidden" name="id" value={id} />
                <Field name="title" label="Title" defaultValue={items.find((i) => i.ok === false)?.label} required />
                <Field name="category" label="Category" options={enumOptions(MaintenanceCategory, titleCase)} required />
                <Field name="priority" label="Priority" options={enumOptions(MaintenancePriority, titleCase)} defaultValue="MEDIUM" required />
              </ActionForm>
            </Panel>
          )}
          <Panel title="Details">
            <Facts items={[["Date and time", formatDateTime(r.scheduledFor)], ["Planned by", r.createdBy?.name], ...(r.completedAt ? [["Done by", r.completedBy?.name], ["Recorded", formatDateTime(r.completedAt)]] as [string, string | undefined][] : [])]} />
            {r.message && <p className="mt-4 rounded-xl bg-muted px-3.5 py-3 text-sm">{r.message}</p>}
          </Panel>
          <Panel title="Residents on that day" flush>
            {r.residents.length === 0 ? <EmptyState title="Nobody lives here on that day" /> : (
              <ul>{r.residents.map((s) => <li key={s.id} className="border-b border-border px-4 py-2.5 text-sm last:border-0 sm:px-5">{can(actor, "students.read") ? <Link href={`${base}/students/${s.id}`} className="font-medium text-primary hover:text-brand-ink">{s.name}</Link> : s.name}</li>)}</ul>
            )}
          </Panel>
          {open && (
            <Panel title="Change the date">
              <ActionForm action={moveInspection} submit="Save new time">
                <input type="hidden" name="id" value={id} />
                <Field name="scheduledFor" label="New date and time" type="datetime-local" required hint="The residents are told." />
              </ActionForm>
              <div className="mt-4 border-t border-border pt-4">
                <ActionButton action={cancelInspection} fields={{ id }} variant="destructive" confirm={{ title: "Cancel this inspection?", description: "The residents are told that it will not take place.", label: "Cancel inspection" }}>Cancel inspection</ActionButton>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
