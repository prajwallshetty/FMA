import type { ReactNode } from "react";

/** A small form that opens inside a table row. It sits in the flow, so the table never clips it. */
export function RowForm({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <details>
      <summary className="inline-flex min-h-8 cursor-pointer items-center text-xs font-semibold text-brand-ink">{label}</summary>
      <div className="mt-2 ml-auto w-64 max-w-full rounded-xl border border-border bg-card p-3 text-left whitespace-normal">{children}</div>
    </details>
  );
}
