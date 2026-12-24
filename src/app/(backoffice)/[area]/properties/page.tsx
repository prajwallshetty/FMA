import type { Metadata } from "next";
import Link from "next/link";
import { Building2, LayoutGrid, Table2 } from "lucide-react";
import { cn } from "cn";
import { EmptyState, LinkButton, PageHeader, Panel } from "@/components/layout/page";
import { PropertyCard } from "@/components/layout/property-card";
import { DataTable, ListPager, ListToolbar } from "@/components/tables/data-table";
import { buttonVariants } from "@/components/ui/button";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatMoney } from "@/lib/format";
import { parseList } from "@/lib/list";
import { listProperties } from "@/modules/properties/service";

export const metadata: Metadata = { title: "Properties" };

const FILTERS = [{ name: "archived", label: "Show", options: [{ value: "1", label: "Archived only" }] }];
const SEARCH = "Search by name, city or address";

export default async function PropertiesPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = await searchParams;
  const list = parseList(raw, { sortable: ["name", "city", "createdAt"], defaultSort: "name", defaultDir: "asc" });
  const { rows, total } = await listProperties(actor, list);
  const basePath = `${base}/properties`;
  const asTable = list.filter("view") === "table";

  // The view choice lives in the URL so it is shareable and survives a filter
  // change; both views run the same query.
  const viewHref = (view?: string) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(list.raw)) if (typeof value === "string" && value && key !== "view") query.set(key, value);
    if (view) query.set("view", view);
    const text = query.toString();
    return text ? `${basePath}?${text}` : basePath;
  };

  const toggle = (
    <div className="flex items-center gap-1 rounded-full bg-muted p-1" role="group" aria-label="View">
      <Link href={viewHref()} aria-current={asTable ? undefined : "true"} className={cn(buttonVariants({ variant: "ghost", size: "sm", className: "rounded-full" }), !asTable && "bg-card text-primary shadow-card hover:bg-card")}>
        <LayoutGrid className="size-3.5" aria-hidden />
        Cards
      </Link>
      <Link href={viewHref("table")} aria-current={asTable ? "true" : undefined} className={cn(buttonVariants({ variant: "ghost", size: "sm", className: "rounded-full" }), asTable && "bg-card text-primary shadow-card hover:bg-card")}>
        <Table2 className="size-3.5" aria-hidden />
        Table
      </Link>
    </div>
  );

  return (
    <>
      <PageHeader
        title="Properties"
        description={`${total} ${total === 1 ? "property" : "properties"} in your portfolio.`}
        actions={<LinkButton href={`${basePath}/new`}>Add property</LinkButton>}
      />
      {asTable ? (
        <Panel flush>
          <DataTable
            basePath={basePath}
            params={list}
            rows={rows}
            total={total}
            rowKey={(p) => p.id}
            searchPlaceholder={SEARCH}
            filters={FILTERS}
            toolbar={toggle}
            emptyTitle="No properties yet"
            emptyDescription="Add your first property to start allocating rooms."
            emptyAction={<LinkButton href={`${basePath}/new`}>Add property</LinkButton>}
            columns={[
              { key: "name", label: "Property", sortKey: "name", render: (p) => <Link href={`${basePath}/${p.id}`} className="font-semibold text-primary hover:underline">{p.name}</Link> },
              { key: "city", label: "City", sortKey: "city", hideOnMobile: true, render: (p) => p.city },
              { key: "landlord", label: "Landlord", hideOnMobile: true, render: (p) => p.landlord.companyName ?? p.landlord.contactName },
              { key: "rooms", label: "Rooms", align: "right", hideOnMobile: true, render: (p) => p.stats.rooms },
              { key: "beds", label: "Beds", align: "right", hideOnMobile: true, render: (p) => p.stats.beds },
              { key: "available", label: "Available", align: "right", render: (p) => p.stats.available },
              { key: "occupancy", label: "Occupancy", align: "right", render: (p) => `${p.stats.occupancy}%` },
              { key: "rent", label: "Monthly rent", align: "right", hideOnMobile: true, render: (p) => (p.rent ? (p.rent.min === p.rent.max ? formatMoney(p.rent.min) : `${formatMoney(p.rent.min)} – ${formatMoney(p.rent.max)}`) : "—") },
            ]}
          />
        </Panel>
      ) : (
        <>
          <Panel flush className="mb-4">
            <ListToolbar basePath={basePath} params={list} searchPlaceholder={SEARCH} filters={FILTERS} toolbar={toggle} />
            {rows.length === 0 && (
              <EmptyState
                icon={Building2}
                title={list.q || list.filter("archived") ? "No results" : "No properties yet"}
                description={list.q || list.filter("archived") ? "Try a different search or filter." : "Add your first property to start allocating rooms."}
                action={list.q ? undefined : <LinkButton href={`${basePath}/new`}>Add property</LinkButton>}
              />
            )}
          </Panel>
          {rows.length > 0 && (
            <>
              <div className="grid gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3">
                {rows.map((p) => (
                  <PropertyCard key={p.id} property={p} href={`${basePath}/${p.id}`} />
                ))}
              </div>
              <div className="mt-4 overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                <ListPager basePath={basePath} params={list} total={total} />
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
