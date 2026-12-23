"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { AUDIENCES, delayParts, OPERATORS, operatorsFor, placeholders, triggerDef, type AutomationAction, type Condition } from "@/modules/automation/definitions";
import { saveAutomation } from "@/modules/automation/actions";

type Rule = { id?: string; name: string; trigger: string; delayMinutes: number; conditions: Condition[]; actions: AutomationAction[]; propertyIds: string[] };

function ConditionRow({ index, trigger, initial, onRemove }: { index: number; trigger: string; initial?: Condition; onRemove: () => void }) {
  const fields = triggerDef(trigger)!.fields;
  const [name, setName] = useState(initial?.field ?? Object.keys(fields)[0]);
  const def = fields[name];
  const value = initial?.field === name ? initial.value : undefined;
  return (
    <div className="flex items-start gap-2 rounded-xl border border-border p-3">
      <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-3">
        <Field name={`field${index}`} label="Only if" defaultValue={name} onSelect={setName} options={Object.entries(fields).map(([key, f]) => ({ value: key, label: f.label }))} required />
        {/* New keys, so the inputs start fresh when another field is chosen. */}
        <Field key={`op-${name}`} name={`op${index}`} label="Comparison" defaultValue={initial?.field === name ? initial.op : operatorsFor(def.kind)[0]} options={operatorsFor(def.kind).map((op) => ({ value: op, label: OPERATORS[op] }))} required />
        {def.kind === "choice" ? (
          <Field key={`value-${name}`} name={`value${index}`} label="Value" defaultValue={value} options={Object.entries(def.options!).map(([v, label]) => ({ value: v, label }))} emptyOption="Choose" required />
        ) : (
          <Field key={`value-${name}`} name={`value${index}`} label={def.kind === "money" ? "Amount" : "Number"} defaultValue={def.kind === "money" && value !== undefined ? (Number(value) / 100).toFixed(2) : value} inputMode="decimal" placeholder={def.kind === "money" ? "100.00" : "3"} required />
        )}
      </div>
      <Button type="button" variant="ghost" size="icon" aria-label={`Remove condition ${index + 1}`} onClick={onRemove}><X className="size-4" aria-hidden /></Button>
    </div>
  );
}

function MessageRow({ index, trigger, initial, onRemove }: { index: number; trigger: string; initial?: AutomationAction; onRemove?: () => void }) {
  const def = triggerDef(trigger)!;
  const [to, setTo] = useState<string>(initial?.to ?? def.audiences[0]);
  return (
    <div className="grid gap-3 rounded-xl border border-border p-3 sm:p-4">
      <div className="flex items-end gap-2">
        <Field name={`to${index}`} label="Tell" defaultValue={to} onSelect={setTo} options={def.audiences.map((a) => ({ value: a, label: AUDIENCES[a] }))} required className="flex-1" />
        {onRemove && <Button type="button" variant="ghost" size="icon" aria-label={`Remove message ${index + 1}`} onClick={onRemove}><X className="size-4" aria-hidden /></Button>}
      </div>
      <Field name={`title${index}`} label="Subject" defaultValue={initial?.title} required />
      <Field name={`body${index}`} label="Message" rows={4} defaultValue={initial?.body} required />
      <div className="grid gap-3 sm:grid-cols-2">
        <CheckField name={`email${index}`} label="Send by email too" hint={to === "managers" ? "It always appears under Notifications." : "It always appears in their personal portal."} defaultChecked={initial?.email ?? true} />
        {to === "student" && <CheckField name={`whatsapp${index}`} label="Send by WhatsApp too" hint="Only to students who agreed to it." defaultChecked={initial?.whatsapp ?? false} />}
      </div>
    </div>
  );
}

/** Up to three conditions and three messages. The trigger is fixed, because everything else depends on it. */
export function RuleForm({ rule, properties }: { rule: Rule; properties: { id: string; name: string }[] }) {
  const def = triggerDef(rule.trigger)!;
  const [conditions, setConditions] = useState(() => rule.conditions.map((_, i) => i));
  const [messages, setMessages] = useState(() => (rule.actions.length ? rule.actions.map((_, i) => i) : [0]));
  const hasFields = Object.keys(def.fields).length > 0;
  const free = (used: number[]) => [0, 1, 2].find((i) => !used.includes(i));
  const delay = delayParts(rule.delayMinutes);
  return (
    <ActionForm action={saveAutomation} submit="Save automation" className="gap-6">
      {rule.id && <input type="hidden" name="id" value={rule.id} />}
      <input type="hidden" name="trigger" value={rule.trigger} />
      <Field name="name" label="Name" defaultValue={rule.name} placeholder="Describe it in a few words" required />

      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-1 font-heading text-sm font-bold text-primary">When</legend>
        <p className="text-sm text-muted-foreground sm:col-span-2">Starts when {def.when}.</p>
        <Field name="delay" label="Then wait" type="number" min={0} defaultValue={delay.amount} hint="0 acts straight away" required />
        <Field name="unit" label="Unit" defaultValue={delay.unit} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }, { value: "days", label: "Days" }]} required />
      </fieldset>

      {hasFields && (
        <fieldset className="grid gap-3">
          <legend className="mb-1 font-heading text-sm font-bold text-primary">Conditions</legend>
          <p className="text-sm text-muted-foreground">All of them must be true after the wait. They are checked against the records as they are then.</p>
          {conditions.map((i) => <ConditionRow key={i} index={i} trigger={rule.trigger} initial={rule.conditions[i]} onRemove={() => setConditions((c) => c.filter((x) => x !== i))} />)}
          {free(conditions) !== undefined && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setConditions((c) => [...c, free(c)!])}><Plus className="size-4" aria-hidden />Add condition</Button>}
        </fieldset>
      )}

      <fieldset className="grid gap-3">
        <legend className="mb-1 font-heading text-sm font-bold text-primary">Messages</legend>
        <p className="text-sm text-muted-foreground">You can use {placeholders(def).map((p) => `{${p}}`).join(", ")}.</p>
        {messages.map((i) => <MessageRow key={i} index={i} trigger={rule.trigger} initial={rule.actions[i]} onRemove={messages.length > 1 ? () => setMessages((m) => m.filter((x) => x !== i)) : undefined} />)}
        {free(messages) !== undefined && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setMessages((m) => [...m, free(m)!])}><Plus className="size-4" aria-hidden />Add message</Button>}
      </fieldset>

      {properties.length > 0 && (
        <fieldset>
          <legend className="mb-2 font-heading text-sm font-bold text-primary">Properties</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {properties.map((p) => (
              <label key={p.id} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="checkbox" name="propertyIds" value={p.id} defaultChecked={rule.propertyIds.includes(p.id)} className="size-4 accent-[var(--brand)]" />
                {p.name}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Tick none to cover every property.</p>
        </fieldset>
      )}
    </ActionForm>
  );
}
