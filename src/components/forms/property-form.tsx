"use client";

import { ActionForm, CheckField, Field } from "./form";
import type { FormAction } from "@/lib/forms/state";
import type { ReactNode } from "react";
import { moneyInput } from "@/lib/format";

type Values = Partial<{
  id: string;
  landlordId: string;
  name: string;
  type: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  postcode: string;
  country: string;
  latitude: string | null;
  longitude: string | null;
  description: string | null;
  rentDetails: string | null;
  depositAmount: number;
  amenities: string[];
  isListed: boolean;
  timeZone: string | null;
}>;

export function PropertyForm({
  action,
  values,
  landlords,
  types,
  submit,
}: {
  action: FormAction;
  values?: Values;
  landlords: { value: string; label: string }[];
  types: { value: string; label: string }[];
  submit: ReactNode;
}) {
  return (
    <ActionForm action={action} submit={submit} className="sm:grid-cols-2">
      {values?.id && <input type="hidden" name="id" value={values.id} />}
      <Field name="name" label="Property name" defaultValue={values?.name} required />
      <Field name="type" label="Type" options={types} defaultValue={values?.type} required />
      <Field name="landlordId" label="Landlord" options={landlords} emptyOption="Choose" defaultValue={values?.landlordId} required />
      <Field name="country" label="Country" defaultValue={values?.country ?? "Germany"} required />
      <Field name="addressLine1" label="Address" defaultValue={values?.addressLine1} required />
      <Field name="addressLine2" label="Address line 2" defaultValue={values?.addressLine2} />
      <Field name="city" label="City" defaultValue={values?.city} required />
      <Field name="postcode" label="Postcode" defaultValue={values?.postcode} required />
      <Field name="depositAmount" label="Standard security deposit" defaultValue={values?.depositAmount ? moneyInput(values.depositAmount) : "0.00"} />
      <Field name="rentDetails" label="Rent details summary" defaultValue={values?.rentDetails} placeholder="e.g. Bills & Wi-Fi included" />
      <Field name="latitude" label="Latitude" defaultValue={values?.latitude} hint="Optional" />
      <Field name="longitude" label="Longitude" defaultValue={values?.longitude} hint="Optional" />
      <Field name="timeZone" label="Time zone" defaultValue={values?.timeZone} hint="Optional. Reminders use this property's local time, for example Europe/Berlin. Empty uses the organization time zone." className="sm:col-span-2" />
      <Field name="amenities" label="Facilities" defaultValue={values?.amenities?.join(", ")} hint="Separate with commas" className="sm:col-span-2" />
      <Field name="description" label="Description" rows={4} defaultValue={values?.description} className="sm:col-span-2" />
      <CheckField name="isListed" label="Available on public application form" defaultChecked={values?.isListed ?? true} />
    </ActionForm>
  );
}
