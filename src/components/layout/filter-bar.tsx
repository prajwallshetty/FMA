"use client";

import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

/**
 * A filter row that collapses behind a button on phones and is always open from
 * `lg` up. Fields stay mounted either way, so submitting still sends every
 * value and the page works before hydration.
 */
export function FilterBar({ action, children, summary }: { action: string; children: ReactNode; summary?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <form action={action} className="mb-4 rounded-2xl border border-border bg-card p-3 shadow-card">
      <div className="flex items-center justify-between gap-2 lg:hidden">
        <Button type="button" variant="outline" size="lg" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <SlidersHorizontal className="size-4" aria-hidden />
          Filters
        </Button>
        {summary && <span className="truncate text-xs text-muted-foreground">{summary}</span>}
      </div>
      <div className={cn("flex-wrap items-center gap-2 lg:flex", open ? "mt-3 flex lg:mt-0" : "hidden")}>{children}</div>
    </form>
  );
}
