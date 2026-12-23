import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { EmptyState, ListRow, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { documentData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student documents" };

const GROUPS: { title: string; categories: string[]; empty: string }[] = [
  { title: "Identification", categories: ["STUDENT_ID"], empty: "No student ID or passport uploaded." },
  { title: "Application", categories: ["STUDENT_APPLICATION"], empty: "No application documents." },
  { title: "Agreements and receipts", categories: ["RENTAL_AGREEMENT", "PAYMENT_RECEIPT"], empty: "No agreements or receipts filed." },
  { title: "Check-in and check-out", categories: ["CHECK_IN_FORM", "CHECK_OUT_FORM"], empty: "No inspection forms yet." },
  { title: "Other attachments", categories: ["PROPERTY", "MAINTENANCE", "LANDLORD_AGREEMENT", "OTHER"], empty: "No other attachments." },
];

export default async function StudentDocuments({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const { documents, contracts } = await load(documentData(actor, id));
  return (
    <div className="grid gap-4">
      <Panel title="Accommodation agreement and signatures" flush>
        {contracts.length === 0 ? (
          <EmptyState icon={FileText} title="No agreement sent" description="Contracts appear here once generated from an allocation." />
        ) : (
          <ul>
            {contracts.map((c) => (
              <li key={c.id}><ListRow
                href={`${base}/contracts/${c.id}`}
                title={`Agreement ${c.agreement?.reference ?? c.reference ?? c.title}`}
                meta={c.signedAt ? `Signed ${formatDate(c.signedAt)}` : c.sentAt ? `Sent ${formatDate(c.sentAt)}` : "Not sent yet"}
                trailing={<StatusBadge status={c.status} />}
              /></li>
            ))}
          </ul>
        )}
      </Panel>
      {GROUPS.map((group) => {
        const items = documents.filter((d) => group.categories.includes(d.category));
        return (
          <Panel key={group.title} title={group.title} flush>
            {items.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">{group.empty}</p>
            ) : (
              <ul>
                {items.map((d) => (
                  <li key={d.id}><ListRow
                    href={`/api/documents/${d.id}/download`}
                    title={d.title}
                    meta={`${titleCase(d.category)} · version ${d.currentVersion} · ${formatDate(d.createdAt)}`}
                    trailing={<span className="text-xs font-semibold text-brand-ink">Download</span>}
                  /></li>
                ))}
              </ul>
            )}
          </Panel>
        );
      })}
      <p className="text-xs text-muted-foreground">Upload new files from the <Link className="text-brand-ink underline" href={`${base}/documents`}>Documents</Link> page and link them to this student.</p>
    </div>
  );
}
