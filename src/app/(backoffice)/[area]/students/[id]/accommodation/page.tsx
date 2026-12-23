import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble } from "lucide-react";
import { EmptyState, Facts, LinkButton, ListRow, Panel } from "@/components/layout/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDate, formatMoney } from "@/lib/format";
import { load } from "@/lib/load";
import { can } from "@/lib/permissions/actor";
import { accommodationData } from "@/modules/students/profile";

export const metadata: Metadata = { title: "Student accommodation" };

export default async function StudentAccommodation({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  const { id } = await params;
  const { core, history } = await load(accommodationData(actor, id));
  const current = core.allocations[0];
  return (
    <div className="grid gap-4">
      <Panel
        title="Current accommodation"
        actions={current ? <LinkButton href={`${base}/allocations/${current.id}`} variant="ghost" size="sm">Open allocation</LinkButton> : undefined}
      >
        {current ? (
          <Facts
            items={[
              ["Property", <Link key="p" href={`${base}/properties/${current.bed.room.property.id}`} className="font-medium text-brand-ink hover:underline">{current.bed.room.property.name}</Link>],
              ["Address", `${current.bed.room.property.addressLine1}, ${current.bed.room.property.city}`],
              ["Room", current.bed.room.roomNumber],
              ["Bed", current.bed.label],
              ["Move-in date", formatDate(current.startDate)],
              ["Move-out date", formatDate(current.endDate)],
              ["Allocation status", <StatusBadge key="s" status={current.status} />],
              ["Monthly rent", current.agreement ? formatMoney(current.agreement.monthlyRent, current.agreement.currency) : null],
            ]}
          />
        ) : (
          <EmptyState
            icon={BedDouble}
            title="No room allocated"
            description="Allocate a bed once the application is approved."
            action={can(actor, "allocations.write") ? <LinkButton href={`${base}/allocations/new?student=${id}`}>Allocate a room</LinkButton> : undefined}
          />
        )}
      </Panel>

      <Panel title="Accommodation history" flush>
        {history.length === 0 ? (
          <EmptyState title="No accommodation history" description="Past and future stays will appear here." />
        ) : (
          <ul>
            {history.map((a) => (
              <ListRow
                key={a.id}
                href={`${base}/allocations/${a.id}`}
                title={`${a.bed.room.property.name} · Room ${a.bed.room.roomNumber}, ${a.bed.label}`}
                meta={`${formatDate(a.startDate)} to ${formatDate(a.endDate)}${a.agreement ? ` · ${a.agreement.reference}` : ""}`}
                trailing={<StatusBadge status={a.status} />}
              />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
