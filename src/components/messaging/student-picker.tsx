"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";

// Thousands of rows would freeze a phone, so the list shows this many and asks to search.
const VISIBLE = 100;

export type PickerStudent = { id: string; name: string; detail?: string };

// Searchable multi-select for people. Each ticked student posts as `name`, so it
// works inside any ActionForm without extra wiring.
export function StudentPicker({ name = "studentIds", students, defaultSelected = [], label = "Students", hint }: { name?: string; students: PickerStudent[]; defaultSelected?: string[]; label?: string; hint?: string }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set(defaultSelected));
  const matching = useMemo(() => students.filter((s) => `${s.name} ${s.detail ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())), [students, query]);
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const shown = matching.slice(0, VISIBLE);
  const allMatching = matching.length > 0 && matching.every((s) => selected.has(s.id));

  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium text-primary">{label}</legend>
      <div className="relative">
        <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search students"
          aria-label={`Search ${label.toLowerCase()}`}
          className="h-10 w-full rounded-xl border border-input bg-card pr-3 pl-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{selected.size === 0 ? "None selected" : `${selected.size} selected`}</span>
        <button
          type="button"
          className="min-h-8 font-medium text-brand-ink hover:underline"
          onClick={() =>
            setSelected((prev) => {
              const next = new Set(prev);
              for (const s of matching) {
                if (allMatching) next.delete(s.id);
                else next.add(s.id);
              }
              return next;
            })
          }
        >
          {allMatching ? `Clear all ${matching.length}` : `Select all ${matching.length}`}
        </button>
      </div>
      <ul className="max-h-60 overflow-y-auto rounded-xl border border-border bg-card">
        {shown.length === 0 && <li className="px-3 py-4 text-sm text-muted-foreground">No students match.</li>}
        {shown.map((s) => (
          <li key={s.id} className="border-b border-border last:border-0">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-brand-soft/40">
              <input type="checkbox" name={name} value={s.id} checked={selected.has(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} className="size-4 accent-[var(--brand)]" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-primary">{s.name}</span>
                {s.detail && <span className="block truncate text-xs text-muted-foreground">{s.detail}</span>}
              </span>
            </label>
          </li>
        ))}
        {matching.length > shown.length && <li className="px-3 py-3 text-xs text-muted-foreground">Showing {shown.length} of {matching.length}. Search to find someone else.</li>}
      </ul>
      {/* Students hidden by the search stay selected and still post. */}
      {[...selected].filter((id) => !shown.some((s) => s.id === id)).map((id) => (
        <input key={id} type="hidden" name={name} value={id} />
      ))}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </fieldset>
  );
}
