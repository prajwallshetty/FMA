"use client";

import { useState } from "react";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { planInspection } from "@/modules/inspections/actions";

type Option = { value: string; label: string };

/** Rooms follow the chosen property and the checklist follows the kind of inspection. */
export function PlanInspectionForm({ properties, rooms, types, checklists, initial }: { properties: Option[]; rooms: (Option & { propertyId: string })[]; types: Option[]; checklists: Record<string, string[]>; initial: { propertyId?: string; roomId?: string } }) {
  const [property, setProperty] = useState(initial.propertyId ?? "");
  const [type, setType] = useState(types[0].value);
  return (
    <ActionForm action={planInspection} submit="Plan inspection" className="sm:grid-cols-2">
      <Field name="propertyId" label="Property" required emptyOption="Choose" options={properties} defaultValue={property} onSelect={setProperty} />
      <Field key={`rooms-${property}`} name="roomId" label="Room" emptyOption="Whole property" options={rooms.filter((r) => r.propertyId === property)} defaultValue={property === initial.propertyId ? initial.roomId : undefined} />
      <Field name="type" label="Kind of inspection" required options={types} defaultValue={type} onSelect={setType} />
      <Field name="scheduledFor" label="Date and time" type="datetime-local" required hint="Residents usually need at least 24 hours' notice." />
      <Field key={`list-${type}`} name="checklist" label="Checklist" rows={7} defaultValue={checklists[type].join("\n")} hint="One point per line." className="sm:col-span-2" />
      <Field name="message" label="Message to the residents" rows={2} placeholder="Please make sure we can reach the heating." className="sm:col-span-2" />
      <div className="sm:col-span-2"><CheckField name="tell" label="Tell the residents" hint="In their portal, by email and, if they agreed, by WhatsApp. They are reminded the day before." defaultChecked /></div>
    </ActionForm>
  );
}
