import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { cn } from "cn";
import { AutoSubmitSelect } from "@/components/forms/form";
import { EmptyState } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ListParams } from "@/lib/list";

export type Column<T> = {
  key: string;
  label: string;
  sortKey?: string;
  align?: "right";
  render: (row: T) => ReactNode;
  /** Hide this column in the table below the `lg` breakpoint. */
  hideOnMobile?: boolean;
  /** Show this column in the table only from the given breakpoint up. Phone cards always show every column. */
  from?: "lg" | "xl" | "2xl";
};

// Written out in full so Tailwind can see every class.
const FROM = { lg: "hidden lg:table-cell", xl: "hidden xl:table-cell", "2xl": "hidden 2xl:table-cell" } as const;
const hidden = <T,>(c: Column<T>) => (c.from ? FROM[c.from] : c.hideOnMobile ? FROM.lg : undefined);
export type Filter = { name: string; label: string; options: { value: string; label: string }[] };

function href(base: string, params: ListParams, change: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params.raw)) if (typeof value === "string" && value) query.set(key, value);
  for (const [key, value] of Object.entries(change)) {
    if (value) query.set(key, value);
    else query.delete(key);
  }
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

// Server-rendered: search, sort, filters and paging all live in the URL, so
// every view is linkable and each query is authorized on the server.
// Below `md` the same rows render as stacked cards — a seven-column table is
// unusable on a phone, and horizontal scrolling hides the columns that matter.
export function DataTable<T>({
  basePath, params, rows, total, columns, rowKey, searchPlaceholder, filters = [], emptyTitle = "Nothing here yet", emptyDescription, emptyAction, toolbar, select, card,
}: {
  basePath: string;
  params: ListParams;
  rows: T[];
  total: number;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  searchPlaceholder?: string;
  filters?: Filter[];
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  toolbar?: ReactNode;
  select?: (row: T) => ReactNode;
  /** Optional bespoke phone card. Defaults to the first column as a heading
   *  with the remaining labelled columns beneath it. */
  card?: (row: T) => ReactNode;
}) {
  const filtered = params.q || filters.some((f) => params.filter(f.name));

  return (
    <div>
      <ListToolbar basePath={basePath} params={params} searchPlaceholder={searchPlaceholder} filters={filters} toolbar={toolbar} />

      {rows.length === 0 ? (
        <EmptyState title={filtered ? "No results" : emptyTitle} description={filtered ? "Try a different search or filter." : emptyDescription} action={filtered ? undefined : emptyAction} />
      ) : (
        <RecordTable rows={rows} columns={columns} rowKey={rowKey} sort={{ basePath, params }} select={select} card={card} />
      )}

      <ListPager basePath={basePath} params={params} total={total} />
    </div>
  );
}

/** Rows as a table from `md` up and as one card per record on phones. */
export function RecordTable<T>({ rows, columns, rowKey, sort, select, card }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  sort?: { basePath: string; params: ListParams };
  select?: (row: T) => ReactNode;
  card?: (row: T) => ReactNode;
}) {
  const [lead, ...rest] = columns;
  const detail = rest.filter((c) => c.label);
  const extras = rest.filter((c) => !c.label);
  return (
    <>
      {/* Phones: one card per record. */}
      <ul className="md:hidden">
        {rows.map((row) => (
          <li key={rowKey(row)} className="border-b border-border px-4 py-4 last:border-0">
            {card ? (
              card(row)
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  {select && <span className="pt-0.5">{select(row)}</span>}
                  <div className="min-w-0 flex-1 text-sm font-semibold text-primary">{lead.render(row)}</div>
                </div>
                {detail.length > 0 && (
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
                    {detail.map((c) => (
                      <div key={c.key} className="min-w-0">
                        <dt className="text-[0.7rem] font-medium text-muted-foreground">{c.label}</dt>
                        <dd className={cn("mt-0.5 truncate text-sm text-foreground", c.align === "right" && "tabular")}>{c.render(row)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {extras.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {extras.map((c) => (
                      <span key={c.key}>{c.render(row)}</span>
                    ))}
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>

      {/* Tablet and up: the full table. */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
              {select && <th className="w-10 px-4 py-2.5 sm:px-5"><span className="sr-only">Select</span></th>}
              {columns.map((c) => {
                const active = sort && c.sortKey && sort.params.sort === c.sortKey;
                const next = active && sort?.params.dir === "desc" ? "asc" : "desc";
                return (
                  <th key={c.key} scope="col" className={cn("px-4 py-2.5 font-semibold whitespace-nowrap sm:px-5", c.align === "right" && "text-right", hidden(c))}>
                    {sort && c.sortKey ? (
                      <Link href={href(sort.basePath, sort.params, { sort: c.sortKey, dir: next, page: undefined })} className="inline-flex items-center gap-1 transition-colors hover:text-brand-ink">
                        {c.label}
                        {active && (sort?.params.dir === "desc" ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden />)}
                      </Link>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="border-b border-border transition-colors last:border-0 hover:bg-brand-soft/35">
                {select && <td className="px-4 py-3 sm:px-5">{select(row)}</td>}
                {columns.map((c) => (
                  <td key={c.key} className={cn("px-4 py-3 align-middle whitespace-nowrap sm:px-5", c.align === "right" && "tabular text-right", hidden(c))}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Record count and page links, shared by the table and card views. */
export function ListPager({ basePath, params, total }: { basePath: string; params: ListParams; total: number }) {
  if (total <= 0) return null;
  const pages = Math.max(1, Math.ceil(total / params.pageSize));
  return (
    <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
      <span className="tabular">
        {total} {total === 1 ? "record" : "records"}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <Link
            aria-label="Previous page"
            aria-disabled={params.page <= 1}
            href={href(basePath, params, { page: String(params.page - 1) })}
            className={cn(buttonVariants({ variant: "outline", size: "icon-sm" }), params.page <= 1 && "pointer-events-none opacity-40")}
          >
            <ChevronLeft />
          </Link>
          <span className="tabular px-2 font-medium text-foreground">
            Page {params.page} of {pages}
          </span>
          <Link
            aria-label="Next page"
            aria-disabled={params.page >= pages}
            href={href(basePath, params, { page: String(params.page + 1) })}
            className={cn(buttonVariants({ variant: "outline", size: "icon-sm" }), params.page >= pages && "pointer-events-none opacity-40")}
          >
            <ChevronRight />
          </Link>
        </div>
      )}
    </div>
  );
}

/**
 * Search, filters and any extra controls, shared by the table and by views that
 * render their own body (the property card grid, for instance). Everything is a
 * plain form: filters submit on change, so it works without JavaScript too.
 */
export function ListToolbar({ basePath, params, searchPlaceholder, filters = [], toolbar, hidden }: { basePath: string; params: ListParams; searchPlaceholder?: string; filters?: Filter[]; toolbar?: ReactNode; hidden?: Record<string, string | undefined> }) {
  if (!searchPlaceholder && filters.length === 0 && !toolbar) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-5">
      <form className="flex flex-1 flex-wrap items-center gap-2" action={basePath}>
        {params.sort && <input type="hidden" name="sort" value={typeof params.raw.sort === "string" ? params.raw.sort : ""} />}
        {Object.entries(hidden ?? {}).map(([name, value]) => value !== undefined && <input key={name} type="hidden" name={name} value={value} />)}
        {searchPlaceholder && (
          <div className="relative min-w-44 flex-1 sm:max-w-80">
            <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input name="q" defaultValue={params.q} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="h-10 rounded-full border-transparent bg-muted pl-10" />
          </div>
        )}
        {filters.map((f) => (
          <AutoSubmitSelect key={f.name} name={f.name} label={f.label} value={params.filter(f.name)} options={f.options} />
        ))}
        {searchPlaceholder && <Button type="submit" variant="outline" size="lg" className="sr-only">Search</Button>}
      </form>
      {toolbar}
    </div>
  );
}

export const enumOptions = (values: Record<string, string>, label: (v: string) => string) => Object.keys(values).map((value) => ({ value, label: label(value) }));
