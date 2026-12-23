import type { Metadata } from "next";
import { Wrench } from "lucide-react";
import { EmptyState, ListRow, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate } from "@/lib/format";
import { load } from "@/lib/load";
import { maintenanceData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student maintenance" };

export default async function StudentMaintenance({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const { requests } = await load(maintenanceData(actor, id));
  const current = requests.filter((r) => !["RESOLVED", "CLOSED"].includes(r.status));
  const past = requests.filter((r) => ["RESOLVED", "CLOSED"].includes(r.status));
  const rows = (items: typeof requests, empty: string) =>
    items.length === 0 ? (
      <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">{empty}</p>
    ) : (
      <ul>
        {items.map((r) => (
          <ListRow
            key={r.id}
            href={`${base}/maintenance/${r.id}`}
            title={r.title}
            meta={`${r.property.name} · reported ${formatDate(r.createdAt)}`}
            trailing={<span className="flex flex-col items-end gap-1"><StatusBadge status={r.status} /><StatusBadge status={r.priority} /></span>}
          />
        ))}
      </ul>
    );
  if (requests.length === 0) return <Panel><EmptyState icon={Wrench} title="No maintenance requests" description="Issues this student reports will appear here with their status." /></Panel>;
  return (
    <div className="grid gap-4">
      <Panel title="Open requests" flush>{rows(current, "Nothing open.")}</Panel>
      <Panel title="Previous requests and resolutions" flush>{rows(past, "No resolved requests yet.")}</Panel>
    </div>
  );
}
