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
  const groups = q ? await globalSearch(actor, q) : [];
  return (
    <>
      <PageHeader title="Search" description={q ? `Results for "${q}"` : "Use the search box above."} />
      {q && groups.length === 0 && <Panel><EmptyState title="No results" description="Try a name, address, room, agreement, invoice or receipt number." /></Panel>}
      <div className="grid gap-4">
        {groups.map((g) => (
          <Panel key={g.title} title={g.title} flush>
            <ul>
              {g.items.map((i) => (
                <li key={i.id} className="border-b border-border px-4 py-2.5 last:border-0">
                  <Link href={i.href.replace("/bo", base)} className="text-sm font-medium text-primary hover:text-brand-ink hover:underline">{i.label}</Link>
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
