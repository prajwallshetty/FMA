import { cn } from "cn";

// Pure-CSS marks. These stay server components so simple bar visuals ship no
// JavaScript; recharts is reserved for charts that need axes or interaction.

/** Compact sparkline-style column chart for the coral hero card. Pure CSS: it
 *  renders inside a server component and ships no chart code to the browser. */
export function WeekBars({ data, max, className }: { data: { label: string; value: number }[]; max?: number; className?: string }) {
  const peak = Math.max(...data.map((d) => d.value), max ?? 0, 1);
  return (
    <ul className={cn("flex h-28 items-end justify-between gap-1.5 sm:gap-2.5", className)}>
      {data.map((d) => (
        <li key={d.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
          <span className="sr-only">
            {d.label}: {d.value}
          </span>
          <span
            className="w-full rounded-t-lg bg-linear-to-t from-white/25 to-white/85"
            style={{ height: `${Math.max(8, (d.value / peak) * 100)}%` }}
            aria-hidden
          />
          <span className="text-[0.65rem] font-medium text-white/80" aria-hidden>
            {d.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Horizontal ranking bars (e.g. applications by country / property). */
export function RankBars({ data, suffix = "%" }: { data: { key: string; label: string; value: number; lead?: string }[]; suffix?: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <ul className="space-y-3.5">
      {data.map((d) => (
        <li key={d.key} className="flex items-center gap-3">
          {d.lead && <span className="w-6 shrink-0 text-center text-base leading-none">{d.lead}</span>}
          <span className="min-w-0 flex-1">
            <span className="mb-1.5 flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">{d.label}</span>
              <span className="tabular shrink-0 text-xs font-bold text-primary">
                {d.value}
                {suffix}
              </span>
            </span>
            <span className="block h-2 rounded-full bg-muted">
              <span className="block h-2 rounded-full bg-linear-to-r from-[#FF9499] to-[#FF454B]" style={{ width: `${(d.value / max) * 100}%` }} />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
