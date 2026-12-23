import type { Metadata } from "next";
import { ApplicationForm } from "@/components/forms/application-form";
import { ActionButton } from "@/components/forms/form";
import { Facts, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireActor } from "@/lib/auth/session";
import { formatDate, isoDate, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { cancelApplication, saveAndSubmit } from "@/modules/applications/actions";
import { getApplication } from "@/modules/applications/service";
import { listedPropertyOptions } from "@/modules/properties/service";
import { RoomType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Application" };

export default async function StudentApplication({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("STUDENT");
  const { id } = await params;
  const [a, properties] = await Promise.all([load(getApplication(actor, id)), listedPropertyOptions()]);
  const editable = a.status === "DRAFT" || a.status === "ADDITIONAL_INFO_REQUIRED";
  const cancellable = ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "ADDITIONAL_INFO_REQUIRED"].includes(a.status);
  return (
    <>
      <PageHeader
        title={a.property?.name ?? "Draft application"}
        crumbs={[{ label: "Applications", href: "/student/applications" }, { label: "Application" }]}
        actions={<><StatusBadge status={a.status} />{cancellable && <ActionButton action={cancelApplication} fields={{ id }} variant="destructive" size="lg" confirm={{ title: "Cancel this application?", description: "You can apply again later.", label: "Cancel application" }}>Cancel</ActionButton>}</>}
      />
      <div className="grid max-w-3xl gap-4">
        {a.infoRequest && (
          <div className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
            <p>We need more information: {a.infoRequest}</p>
            <div className="mt-2"><LinkButton variant="outline" href="/student/documents">Upload a document</LinkButton></div>
          </div>
        )}
        {a.decisionNote && <p className="rounded-xl bg-muted p-3 text-sm">{a.decisionNote}</p>}
        {editable ? (
          <Panel title="Your application">
            <ApplicationForm
              action={saveAndSubmit}
              properties={properties.map((p) => ({ value: p.id, label: `${p.name}, ${p.city}` }))}
              roomTypes={enumOptions(RoomType, titleCase)}
              values={{ propertyId: a.propertyId, preferredRoom: a.preferredRoom, moveInDate: a.moveInDate ? isoDate(a.moveInDate) : "", moveOutDate: a.moveOutDate ? isoDate(a.moveOutDate) : "", message: a.message }}
            >
              <input type="hidden" name="id" value={id} />
            </ApplicationForm>
          </Panel>
        ) : (
          <Panel title="Your application"><Facts items={[["Property", a.property?.name], ["Move-in", formatDate(a.moveInDate)], ["Move-out", formatDate(a.moveOutDate)], ["Submitted", formatDate(a.submittedAt)]]} /></Panel>
        )}
      </div>
    </>
  );
}
