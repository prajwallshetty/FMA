import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChevronDown, Play, Plus } from "lucide-react";
import { ActionButton, ActionForm, CheckField, Field } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { RuleToggle } from "@/components/messaging/rule-toggle";
import { StudentPicker } from "@/components/messaging/student-picker";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { db } from "@/lib/database/client";
import { can } from "@/lib/permissions/actor";
import { getSettings } from "@/lib/settings";
import { createRule, removeRule, runRemindersNow, saveCleaningSchedule, saveRule } from "@/modules/messaging/actions";
import { ensureDefaults } from "@/modules/messaging/reminders";
import { KIND_ANCHOR, KIND_LABEL } from "@/modules/messaging/templates";
import type { ReminderRule } from "@/generated/prisma/client";

export const metadata: Metadata = { title: "Reminder settings" };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, i) => ({ value: String(i), label }));

function timing(rule: ReminderRule) {
  const when = rule.offsetDays < 0 ? `${-rule.offsetDays} day${rule.offsetDays === -1 ? "" : "s"} before` : rule.offsetDays > 0 ? `${rule.offsetDays} day${rule.offsetDays === 1 ? "" : "s"} after` : "On the day";
  return `${when}, ${rule.sendTime}${rule.repeatEveryDays ? `, repeats every ${rule.repeatEveryDays} days` : ""}`;
}

export default async function ReminderSettings({ params }: AreaProps) {
  const { actor, base } = await backOffice(params);
  if (!can(actor, "settings.manage")) notFound();
  await ensureDefaults();
  const settings = await getSettings();
  const [rules, templates, properties, students] = await Promise.all([
    db.reminderRule.findMany({ orderBy: [{ kind: "asc" }, { offsetDays: "asc" }], include: { template: { select: { name: true } } } }),
    db.messageTemplate.findMany({ orderBy: { name: "asc" }, select: { key: true, name: true } }),
    db.property.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.student.findMany({ select: { id: true, user: { select: { name: true } } }, orderBy: { user: { name: "asc" } }, take: 500 }),
  ]);
  const picker = students.map((s) => ({ id: s.id, name: s.user.name }));
  const cfg = settings.studentCleaning;

  const ruleFields = (r?: ReminderRule) => (
    <>
      <Field name="name" label="Name" defaultValue={r?.name} required className="sm:col-span-2" />
      <Field name="timing" label="When" defaultValue={r ? (r.offsetDays < 0 ? "before" : r.offsetDays > 0 ? "after" : "on") : "before"} options={[{ value: "before", label: "Days before" }, { value: "on", label: "On the day" }, { value: "after", label: "Days after" }]} required />
      <Field name="days" label="Number of days" type="number" min={0} defaultValue={r ? Math.abs(r.offsetDays) : 3} required hint={r ? `Counted from ${KIND_ANCHOR[r.kind]}` : "Counted from the date of the event"} />
      <Field name="sendTime" label="Send at (local time)" defaultValue={r?.sendTime ?? "09:00"} required hint="HH:MM in the property's time zone" />
      <Field name="repeatEveryDays" label="Repeat every (days)" type="number" min={1} defaultValue={r?.repeatEveryDays} hint="Leave empty to send once" />
      <div className="sm:col-span-2">
        <p className="mb-1.5 text-sm font-medium text-primary">Properties</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {properties.map((p) => (
            <label key={p.id} className="flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" name="propertyIds" value={p.id} defaultChecked={r?.propertyIds.includes(p.id)} className="size-4 accent-[var(--brand)]" />
              {p.name}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Tick none to apply to every property.</p>
      </div>
      <div className="sm:col-span-2">
        <StudentPicker students={picker} defaultSelected={r?.studentIds ?? []} label="Only these students" hint="Select none to apply to every student." />
      </div>
    </>
  );

  return (
    <>
      <PageHeader
        title="Reminders"
        description="When students are reminded about rent, cleaning, energy use, check-in and check-out."
        crumbs={[{ label: "Settings", href: `${base}/settings` }, { label: "Reminders" }]}
        actions={<ActionButton action={runRemindersNow} fields={{}} variant="outline"><Play className="size-4" aria-hidden />Run now</ActionButton>}
      />
      <p className="mb-4 max-w-3xl rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground">
        Times are the property&apos;s local time (the organization time zone, {settings.timeZone}, unless the property has its own). Reminders are checked whenever <code className="rounded bg-card px-1.5 py-0.5 text-xs">/api/cron/reminders</code> runs; calling it hourly sends each at its exact time. These are message reminders only: the system does not control heaters or any device.
      </p>

      <div className="grid max-w-4xl gap-4">
        <Panel title="Automated reminders" flush>
          <ul>
            {rules.map((r) => (
              <li key={r.id} className="border-b border-border last:border-0">
                <details className="group">
                  <summary className="flex min-h-16 items-center gap-3 px-4 py-3 sm:px-5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-primary">{r.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{KIND_LABEL[r.kind]} · {timing(r)}</span>
                    </span>
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                    <RuleToggle id={r.id} name={r.name} enabled={r.enabled} />
                  </summary>
                  <div className="border-t border-border bg-muted/30 px-4 py-4 sm:px-5">
                    <ActionForm action={saveRule} submit="Save reminder" className="sm:grid-cols-2">
                      <input type="hidden" name="id" value={r.id} />
                      {ruleFields(r)}
                      <Field name="templateKey" label="Message template" defaultValue={r.templateKey} options={templates.map((t) => ({ value: t.key, label: t.name }))} required className="sm:col-span-2" />
                    </ActionForm>
                    {r.kind === "CUSTOM" && (
                      <div className="mt-3">
                        <ActionButton action={removeRule} fields={{ id: r.id }} variant="destructive" size="sm" confirm={{ title: "Delete this reminder?", description: "Its message history stays; no more messages will be sent.", label: "Delete" }}>Delete reminder</ActionButton>
                      </div>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Student cleaning schedule" description="Students clean their own rooms. Turn this on to give everyone with an active stay a recurring cleaning turn, which the cleaning reminders then follow.">
          <ActionForm action={saveCleaningSchedule} submit="Save schedule" className="sm:grid-cols-2">
            <div className="sm:col-span-2"><CheckField name="enabled" label="Create cleaning turns for students" defaultChecked={cfg.enabled} /></div>
            <Field name="weekday" label="Cleaning day" defaultValue={String(cfg.weekday)} options={WEEKDAYS} required />
            <Field name="everyWeeks" label="Every (weeks)" type="number" min={1} defaultValue={cfg.everyWeeks} required />
            <Field name="missedAlertAfter" label="Alert the manager after (missed turns)" type="number" min={1} defaultValue={cfg.missedAlertAfter} required hint="Counted over the last 60 days" className="sm:col-span-2" />
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-sm font-medium text-primary">Properties</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {properties.map((p) => (
                  <label key={p.id} className="flex min-h-8 items-center gap-2 text-sm">
                    <input type="checkbox" name="propertyIds" value={p.id} defaultChecked={cfg.propertyIds.includes(p.id)} className="size-4 accent-[var(--brand)]" />
                    {p.name}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Tick none for every property.</p>
            </div>
          </ActionForm>
        </Panel>

        <Panel title="Add a custom reminder" description="A message of your own, repeated on a schedule for the students and properties you choose.">
          <details className="group">
            <summary className="inline-flex min-h-10 items-center gap-2 font-medium text-brand-ink"><Plus className="size-4" aria-hidden />New custom reminder</summary>
            <ActionForm action={createRule} submit="Create reminder" className="mt-4 sm:grid-cols-2">
              <input type="hidden" name="enabled" value="on" />
              {ruleFields()}
              <Field name="body" label="Message" rows={4} required className="sm:col-span-2" hint="Use {name}, {property}, {room}, {link}, {org}" />
            </ActionForm>
          </details>
        </Panel>
      </div>
    </>
  );
}
