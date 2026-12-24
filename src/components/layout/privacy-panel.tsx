import { ActionButton } from "@/components/forms/form";
import { LinkButton, Panel } from "@/components/layout/page";
import { formatDate } from "@/lib/format";
import { erasePerson, restrictProcessing } from "@/modules/privacy/actions";
import { erasureBlockers, type Person } from "@/modules/privacy/service";

/** Data protection requests. Shown to admins only. */
export async function PrivacyPanel({ person, id, erasedAt, restrictedAt }: { person: Person; id: string; erasedAt: Date | null; restrictedAt?: Date | null }) {
  const blockers = erasedAt ? [] : await erasureBlockers(person, id);
  return (
    <Panel title="Personal data" description={`For requests from the ${person} to see or erase their data.`}>
      {erasedAt ? (
        <p className="text-sm text-muted-foreground">Personal data was erased on {formatDate(erasedAt)}. Invoices, payments and signed agreements were kept.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <LinkButton variant="outline" href={`/api/privacy/${person}/${id}`} download>Download all data</LinkButton>
            {blockers.length === 0 && (
              <ActionButton
                action={erasePerson}
                fields={{ id, person }}
                variant="destructive"
                size="lg"
                confirm={{
                  title: "Erase this person's data?",
                  description: "Their name, contact details, notes, messages, uploaded ID files and private link are deleted for good. Invoices, payments and signed agreements are kept because the law requires it. This cannot be undone.",
                  label: "Erase personal data",
                }}
              >
                Erase personal data
              </ActionButton>
            )}
          </div>
          {person === "student" && (
            <div className="mt-4 border-t border-border pt-3">
              <p className="mb-2 text-sm text-muted-foreground">
                {restrictedAt ? `Processing has been restricted since ${formatDate(restrictedAt)}: nothing is sent to this person and no automation uses their data.` : "If the student disputes their data or objects to its use, restrict processing while it is looked into."}
              </p>
              <ActionButton
                action={restrictProcessing}
                fields={{ id, restricted: restrictedAt ? "false" : "true" }}
                variant="outline"
                size="lg"
                confirm={{
                  title: restrictedAt ? "Lift the restriction?" : "Restrict processing?",
                  description: restrictedAt ? "Messages and reminders to this person start again." : "Reminders, messages and automations for this person stop, and messages already waiting are dropped. Their records and private link stay.",
                  label: restrictedAt ? "Lift restriction" : "Restrict processing",
                }}
              >
                {restrictedAt ? "Lift restriction" : "Restrict processing"}
              </ActionButton>
            </div>
          )}
          {blockers.length > 0 && <p className="mt-3 text-sm text-muted-foreground">Data cannot be erased yet because this {person} {blockers.join(", ")}.</p>}
        </>
      )}
    </Panel>
  );
}
