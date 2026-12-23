import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { globalSearch } from "@/modules/reports/service";

export const metadata: Metadata = { title: "Search" };

export default async function SearchPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const raw = (await searchParams).q;
  const q = (typeof raw === "string" ? raw : "").trim().slice(0, 100);
  const results = q ? await globalSearch(actor, q) : { students: [], properties: [], invoices: [] };
  const groups = [
    { title: "Students", items: results.students.map((s) => ({ id: s.id, href: `${base}/students/${s.id}`, label: s.name, detail: s.email })) },
    { title: "Properties", items: results.properties.map((p) => ({ id: p.id, href: `${base}/properties/${p.id}`, label: p.name, detail: p.city })) },
    { title: "Invoices", items: results.invoices.map((i) => ({ id: i.id, href: `${base}/rent?q=${i.number}`, label: i.number, detail: i.status })) },
  ].filter((g) => g.items.length);
  return (
    <>
      <PageHeader title="Search" description={q ? `Results for "${q}"` : "Use the search box above."} />
      {q && groups.length === 0 && <Panel><EmptyState title="No results" description="Try a name, city or invoice number." /></Panel>}
      <div className="grid gap-4">
        {groups.map((g) => (
          <Panel key={g.title} title={g.title} flush>
            <ul>
              {g.items.map((i) => (
                <li key={i.id} className="border-b border-border px-4 py-2.5 last:border-0">
                  <Link href={i.href} className="text-sm font-medium text-primary hover:text-brand-ink hover:underline">{i.label}</Link>
                  <span className="ml-2 text-xs text-muted-foreground">{i.detail}</span>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}
