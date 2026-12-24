"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Item = { item: string; condition: string; quantity: number; notes?: string };
type Row = Item & { key: number; was?: string };

const selectClass = "h-10 w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

/** Inventory as editable rows. `compare` shows the condition noted at check-in beside each item. */
export function InventoryField({ name, label, items, conditions, compare }: { name: string; label: string; items: Item[]; conditions: string[]; compare?: boolean }) {
  const [rows, setRows] = useState<Row[]>(() => items.map((item, key) => ({ ...item, key, was: compare ? `${item.condition}, ${item.quantity}` : undefined, condition: compare ? conditions[0] : item.condition, notes: compare ? "" : item.notes })));
  const [nextKey, setNextKey] = useState(items.length);
  const change = (key: number, patch: Partial<Item>) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const value = rows.filter((row) => row.item.trim()).map(({ item, condition, quantity, notes }) => ({ item: item.trim(), condition, quantity, notes: notes?.trim() || undefined }));

  return (
    <fieldset className="grid gap-2 sm:col-span-2">
      <legend className="mb-1.5 text-sm font-medium text-primary">{label}</legend>
      <input type="hidden" name={name} value={JSON.stringify(value)} />
      <ul className="grid gap-2">
        {rows.map((row, index) => (
          <li key={row.key} className="grid grid-cols-[1fr_5rem_2.5rem] gap-2 rounded-xl bg-muted p-2.5 sm:grid-cols-[1.4fr_5rem_1fr_1.4fr_2.5rem]">
            <Input aria-label={`Item ${index + 1}`} value={row.item} maxLength={120} placeholder="Item" onChange={(e) => change(row.key, { item: e.target.value })} className="bg-card" />
            <Input aria-label={`Quantity of item ${index + 1}`} type="number" min={0} max={99} value={row.quantity} onChange={(e) => change(row.key, { quantity: Math.max(0, Math.min(99, Number(e.target.value) || 0)) })} className="bg-card" />
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove item ${index + 1}`} onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))} className="size-10 sm:order-last">
              <Trash2 className="size-4" aria-hidden />
            </Button>
            <select aria-label={`Condition of item ${index + 1}`} value={row.condition} onChange={(e) => change(row.key, { condition: e.target.value })} className={`${selectClass} max-sm:col-span-3`}>
              {[...new Set([...conditions, row.condition])].map((c) => <option key={c}>{c}</option>)}
            </select>
            <Input aria-label={`Note on item ${index + 1}`} value={row.notes ?? ""} maxLength={200} placeholder="Note (optional)" onChange={(e) => change(row.key, { notes: e.target.value })} className="bg-card max-sm:col-span-3" />
            {row.was && <p className="col-span-full text-xs sm:order-last text-muted-foreground">At check-in: {row.was}</p>}
          </li>
        ))}
      </ul>
      <div>
        <Button type="button" variant="outline" onClick={() => { setRows((all) => [...all, { key: nextKey, item: "", condition: conditions[0], quantity: 1 }]); setNextKey(nextKey + 1); }}>
          <Plus className="size-4" aria-hidden />
          Add item
        </Button>
      </div>
    </fieldset>
  );
}
