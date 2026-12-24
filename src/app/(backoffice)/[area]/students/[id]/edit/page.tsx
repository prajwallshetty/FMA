import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { StudentProfileFields } from "@/components/forms/student-fields";
import { Panel } from "@/components/layout/page";
import { PrivacyPanel } from "@/components/layout/privacy-panel";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { updateStudent, uploadPhoto } from "@/modules/students/actions";
import { getStudent } from "@/modules/students/service";

export const metadata: Metadata = { title: "Edit student" };

export default async function EditStudent({ params }: RecordProps) {
  const { actor } = await backOffice(params);
  if (!can(actor, "students.write")) notFound();
  const { id } = await params;
  const s = await load(getStudent(actor, id));
  return (
    <div className="grid max-w-3xl gap-4">
      <Panel title="Profile photo">
        <ActionForm action={uploadPhoto} submit="Upload photo" className="sm:grid-cols-[1fr_auto] sm:items-end">
          <input type="hidden" name="id" value={s.id} />
          <Field name="photo" label="Photo (PNG, JPEG or WebP, up to 4 MB)" type="file" accept="image/png,image/jpeg,image/webp" required />
        </ActionForm>
      </Panel>
      <Panel title="Student details">
        <ActionForm action={updateStudent} submit="Save changes" className="sm:grid-cols-2">
          <input type="hidden" name="id" value={s.id} />
          <Field name="name" label="Full name" defaultValue={s.name} required />
          <Field name="phone" label="Phone (with country code, e.g. +49 …)" defaultValue={s.phone} />
          <StudentProfileFields student={s} />
          <CheckField name="whatsappOptIn" label="Student agrees to receive WhatsApp messages" defaultChecked={s.whatsappOptIn} />
        </ActionForm>
      </Panel>
      {actor.role === "ADMIN" && <PrivacyPanel person="student" id={s.id} erasedAt={s.erasedAt} restrictedAt={s.processingRestrictedAt} />}
    </div>
  );
}
