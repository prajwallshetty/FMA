import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { ActionForm, ConsentField, Field } from "@/components/forms/form";
import { LegalLinks } from "@/components/layout/legal";
import { Panel } from "@/components/layout/page";
import { enumOptions } from "@/components/tables/data-table";
import { titleCase } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { submitPublicApplication } from "@/modules/applications/actions";
import { listedPropertyOptions } from "@/modules/properties/service";
import { RoomType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Student Accommodation Application" };

export default async function PublicApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{ submitted?: string; property?: string }>;
}) {
  const [{ submitted, property }, properties, settings] = await Promise.all([
    searchParams,
    listedPropertyOptions(),
    getSettings(),
  ]);
  const fields = new Map(settings.applicationFields.map((f) => [f.key, f]));
  const on = (key: string) => fields.get(key)?.enabled !== false;
  const req = (key: string) => Boolean(fields.get(key)?.required);

  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <Logo />
          <Link href="/login" className="text-xs font-medium text-brand-ink hover:underline">
            Staff sign in
          </Link>
        </div>

        {submitted ? (
          <Panel className="text-center">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-success-soft text-success">
              <CheckCircle2 className="size-6" />
            </div>
            <h1 className="font-heading text-lg font-bold text-primary">Application received</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Thank you for applying with {settings.organizationName}. Your reference number is{" "}
              <span className="font-mono font-semibold text-primary">{submitted}</span>.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Once our team reviews your application, you will receive your unique personal access link by email.
            </p>
          </Panel>
        ) : (
          <>
          <h1 className="mb-4 font-heading text-2xl font-extrabold tracking-tight text-primary sm:text-3xl">Apply for student accommodation</h1>
          <Panel
            title="Your details"
            description="No account needed. Once we have looked at your application, we email you a personal secure link."
          >
            <ActionForm action={submitPublicApplication} submit="Send application" className="sm:grid-cols-2">
              {on("name") && <Field name="name" label={fields.get("name")?.label ?? "Full name"} required={req("name")} />}
              {on("email") && <Field name="email" label={fields.get("email")?.label ?? "Email"} type="email" required={req("email")} />}
              {on("phone") && <Field name="phone" label={fields.get("phone")?.label ?? "Phone number"} required={req("phone")} />}
              {on("dateOfBirth") && <Field name="dateOfBirth" label={fields.get("dateOfBirth")?.label ?? "Date of birth"} type="date" required={req("dateOfBirth")} />}
              {on("nationality") && <Field name="nationality" label={fields.get("nationality")?.label ?? "Nationality"} required={req("nationality")} />}
              {on("institution") && <Field name="institution" label={fields.get("institution")?.label ?? "University / college"} required={req("institution")} />}
              {on("courseOfStudy") && <Field name="courseOfStudy" label={fields.get("courseOfStudy")?.label ?? "Course"} required={req("courseOfStudy")} />}
              {on("studentNumber") && <Field name="studentNumber" label={fields.get("studentNumber")?.label ?? "Student ID"} required={req("studentNumber")} />}
              {on("addressLine") && <Field name="addressLine" label={fields.get("addressLine")?.label ?? "Current address"} required={req("addressLine")} className="sm:col-span-2" />}
              {on("emergencyName") && <Field name="emergencyName" label={fields.get("emergencyName")?.label ?? "Emergency contact name"} required={req("emergencyName")} />}
              {on("emergencyPhone") && <Field name="emergencyPhone" label={fields.get("emergencyPhone")?.label ?? "Emergency contact phone"} required={req("emergencyPhone")} />}
              {on("propertyId") && (
                <Field
                  name="propertyId"
                  label={fields.get("propertyId")?.label ?? "Preferred accommodation"}
                  emptyOption="No specific property"
                  defaultValue={property}
                  options={properties.map((p) => ({ value: p.id, label: `${p.name} (${p.city})` }))}
                  required={req("propertyId")}
                />
              )}
              {on("preferredLocation") && <Field name="preferredLocation" label={fields.get("preferredLocation")?.label ?? "Preferred location"} required={req("preferredLocation")} />}
              {on("preferredRoom") && (
                <Field
                  name="preferredRoom"
                  label={fields.get("preferredRoom")?.label ?? "Room preference"}
                  emptyOption="No preference"
                  options={enumOptions(RoomType, titleCase)}
                  required={req("preferredRoom")}
                />
              )}
              {on("budget") && (
                <Field
                  name="budget"
                  label={`${fields.get("budget")?.label ?? "Monthly budget"} (${settings.currency})`}
                  placeholder="650.00"
                  required={req("budget")}
                />
              )}
              {on("moveInDate") && <Field name="moveInDate" label={fields.get("moveInDate")?.label ?? "Move-in date"} type="date" required={req("moveInDate")} />}
              {on("expectedDuration") && (
                <Field
                  name="expectedDuration"
                  label={fields.get("expectedDuration")?.label ?? "Expected duration"}
                  placeholder="e.g. 6 months / 1 academic year"
                  required={req("expectedDuration")}
                />
              )}
              {on("documents") && (
                <Field
                  name="file"
                  label={fields.get("documents")?.label ?? "Required document upload"}
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  hint="PDF, PNG, JPEG or WebP up to 4 MB."
                  required={req("documents")}
                  className="sm:col-span-2"
                />
              )}
              {on("phone") && (
                <div className="sm:col-span-2">
                  <ConsentField name="whatsappOptIn" label="Send me updates about my application and stay by WhatsApp. This is optional and I can stop it at any time." />
                </div>
              )}
              {on("message") && <Field name="message" label={fields.get("message")?.label ?? "Additional notes"} rows={3} required={req("message")} className="sm:col-span-2" />}
              {settings.privacyNotice && (
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  Our <Link href="/privacy" target="_blank" className="font-medium text-brand-ink underline">privacy notice</Link> explains how we use what you send us and what rights you have.
                </p>
              )}
            </ActionForm>
          </Panel>
          </>
        )}
        <LegalLinks className="mt-6" />
      </div>
    </main>
  );
}
