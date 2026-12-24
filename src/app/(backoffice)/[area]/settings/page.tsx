import type { Metadata } from "next";
import { ActionForm, CheckField, ConsentField, Field } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { backOffice } from "@/lib/backoffice";
import { getSettings } from "@/lib/settings";
import { updateLegalTexts, updateRetention } from "@/modules/privacy/actions";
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
            <div className="sm:col-span-2"><CheckField name="onlinePayments" label="Students can pay by card" hint="Adds “Pay by card” to the student portal. It needs a connected Stripe account; live cards also need the account owner’s approval on the server." defaultChecked={s.onlinePayments} /></div>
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

        <Panel title="How long personal data is kept" description="In months. 0 keeps it until someone erases it by hand. Agree on these periods with your lawyer first: erasing cannot be undone. Invoices, payments and signed agreements always stay." className="max-w-4xl">
          <ActionForm action={updateRetention} submit="Save periods" className="sm:grid-cols-2">
            <Field name="retentionApplicantMonths" label="Applicants who never moved in" type="number" min={0} max={120} defaultValue={s.retentionApplicantMonths} required hint="Counted from the last change to a rejected or cancelled application." />
            <Field name="retentionFormerMonths" label="Former residents" type="number" min={0} max={120} defaultValue={s.retentionFormerMonths} required hint="Counted from the end of the last stay. Unpaid rent or an open deposit keeps the record." />
            <Field name="retentionMessageMonths" label="Text of messages and notifications" type="number" min={0} max={120} defaultValue={s.retentionMessageMonths} required />
            <Field name="retentionIpMonths" label="Internet addresses in the audit log" type="number" min={0} max={120} defaultValue={s.retentionIpMonths} required />
            <div className="sm:col-span-2"><ConsentField name="confirmed" label="I know that data which is already older than this will be erased, starting tonight." /></div>
          </ActionForm>
        </Panel>

        <Panel title="Legal texts" description="Shown at /privacy and /imprint, and linked from the application form, the sign-in page and the personal pages. Empty texts are not linked. Both are required by law in Germany; have your lawyer write them." className="max-w-4xl">
          <ActionForm action={updateLegalTexts} submit="Save texts">
            <Field name="privacyNotice" label="Privacy notice" rows={10} defaultValue={s.privacyNotice} />
            <Field name="imprint" label="Imprint" rows={6} defaultValue={s.imprint} />
          </ActionForm>
        </Panel>
      </div>
    </>
  );
}
