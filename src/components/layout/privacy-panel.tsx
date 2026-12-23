import { ActionButton } from "@/components/forms/form";
import { LinkButton, Panel } from "@/components/layout/page";
import { formatDate } from "@/lib/format";
import { erasePerson } from "@/modules/privacy/actions";
import { erasureBlockers, type Person } from "@/modules/privacy/service";

/** Data protection requests. Shown to admins only. */
export async function PrivacyPanel({ person, id, erasedAt }: { person: Person; id: string; erasedAt: Date | null }) {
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
          {blockers.length > 0 && <p className="mt-3 text-sm text-muted-foreground">Data cannot be erased yet because this {person} {blockers.join(", ")}.</p>}
        </>
      )}
    </Panel>
  );
}
