import type { Metadata } from "next";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { backOffice } from "@/lib/backoffice";
import { getSettings } from "@/lib/settings";
import { updateApplicationFormConfig, updateSettings } from "@/modules/users/actions";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ params }: { params: Promise<{ area: string }> }) {
  await backOffice(params);
  const s = await getSettings();
  return (
    <>
      <PageHeader title="System Settings" description="Configure organization details, financial defaults, agreement terms and public application form fields." />
      <div className="grid gap-6">
        <Panel title="General & Agreement Settings" className="max-w-4xl">
          <ActionForm action={updateSettings} submit="Save settings" className="sm:grid-cols-2">
            <Field name="organizationName" label="Organization name" defaultValue={s.organizationName} required />
            <Field name="companyEmail" label="Company email" defaultValue={s.companyEmail} />
            <Field name="companyAddress" label="Company address" defaultValue={s.companyAddress} className="sm:col-span-2" />
            <Field name="currency" label="Currency" defaultValue={s.currency} required hint="3-letter code, such as EUR" />
            <Field name="timeZone" label="Time zone" defaultValue={s.timeZone} required hint="For example Europe/Berlin" />
            <Field name="rentDueDay" label="Rent due day" type="number" min={1} defaultValue={s.rentDueDay} required />
            <Field name="invoiceLeadDays" label="Invoice lead time (days)" type="number" min={0} defaultValue={s.invoiceLeadDays} required />
            <Field name="contractExpiryDays" label="Agreement offer valid (days)" type="number" min={1} defaultValue={s.contractExpiryDays} required />
            <Field name="invitationExpiryDays" label="Manager invitation valid (days)" type="number" min={1} defaultValue={s.invitationExpiryDays} required />
            <Field name="accessLinkExpiryDays" label="Student & Landlord link valid (days)" type="number" min={1} defaultValue={s.accessLinkExpiryDays} required />
            <Field name="reminderDays" label="Overdue reminders (days after due)" defaultValue={s.reminderDays.join(", ")} required />
            <Field name="cleaningChecklist" label="Default cleaning checklist" rows={5} defaultValue={s.cleaningChecklist.join("\n")} required hint="One item per line." className="sm:col-span-2" />
            <div className="sm:col-span-2"><CheckField name="landlordCountersigns" label="Landlords sign tenancy agreements too" hint="On: a stay starts once both the student and the property's landlord have signed. Off: the student's signature is enough. Applies to agreements sent from now on." defaultChecked={s.landlordCountersigns} /></div>
            <Field name="agreementTerms" label="Student accommodation agreement terms" rows={7} defaultValue={s.agreementTerms} required className="sm:col-span-2" />
            <Field name="landlordAgreementTerms" label="Landlord management agreement terms" rows={6} defaultValue={s.landlordAgreementTerms} required className="sm:col-span-2" />
          </ActionForm>
        </Panel>

        <Panel title="Public Student Application Form Fields (/apply)" description="Configure which fields appear and are required on the public student application form." className="max-w-4xl">
          <ActionForm action={updateApplicationFormConfig} submit="Save form field configuration">
            <input type="hidden" name="enabled[]" value="name" />
            <input type="hidden" name="enabled[]" value="email" />
            <input type="hidden" name="required[]" value="name" />
            <input type="hidden" name="required[]" value="email" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2">Field</th>
                    <th className="px-3 py-2 text-center">Visible on Form</th>
                    <th className="px-3 py-2 text-center">Required</th>
                  </tr>
                </thead>
                <tbody>
                  {s.applicationFields.map((f) => {
                    const locked = f.key === "name" || f.key === "email";
                    return (
                      <tr key={f.key} className="border-b border-border last:border-0">
                        <td className="px-3 py-2 font-medium text-primary">{f.label} {locked && <span className="text-xs text-muted-foreground">(Always required)</span>}</td>
                        <td className="px-3 py-2 text-center">
                          <input type="checkbox" name="enabled[]" value={f.key} aria-label={`${f.label}: visible on the form`} className="size-5 accent-[var(--brand-ink)]" defaultChecked={f.enabled} disabled={locked} />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input type="checkbox" name="required[]" value={f.key} aria-label={`${f.label}: required`} className="size-5 accent-[var(--brand-ink)]" defaultChecked={f.required} disabled={locked} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </ActionForm>
        </Panel>
      </div>
    </>
  );
}
