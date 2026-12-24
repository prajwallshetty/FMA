"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Marks follow the dataviz spec and the Find Me Accommodation palette: coral
// carries the measured series, navy carries comparison, status colors are
// reserved for state. Grid and axes stay recessive; single-series charts need
// no legend because the panel title names the series.
const CORAL = "#FF454B";
const CORAL_LIGHT = "#FF9499";
const GRID = "#F3E9EA";
const AXIS = { fontSize: 11, fill: "#777784" };

function TipBox({ label, value }: { label?: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-raised">
      <p className="text-muted-foreground">{label}</p>
      <p className="tabular font-bold text-primary">{value}</p>
    </div>
  );
}

type Format = (value: number) => string;

const money = (currency: string): Format => (v) => new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);

function Tip({ active, payload, label, format }: { active?: boolean; payload?: { value?: number }[]; label?: string; format: Format }) {
  if (!active || !payload?.length) return null;
  return <TipBox label={label} value={format(Number(payload[0].value))} />;
}

export function TrendChart({ data, dataKey, kind }: { data: Record<string, string | number>[]; dataKey: string; kind: { type: "money"; currency: string } | { type: "percent" } }) {
  const format: Format = kind.type === "money" ? money(kind.currency) : (v) => `${v}%`;
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={`fill-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CORAL} stopOpacity={0.28} />
              <stop offset="100%" stopColor={CORAL} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="month" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={56} tickFormatter={format} domain={kind.type === "percent" ? [0, 100] : undefined} />
          <Tooltip content={<Tip format={format} />} cursor={{ stroke: CORAL_LIGHT }} />
          <Area type="monotone" isAnimationActive={false} dataKey={dataKey} stroke={CORAL} strokeWidth={2.5} fill={`url(#fill-${dataKey})`} activeDot={{ r: 5, fill: CORAL, stroke: "#fff", strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// Status colors are reserved for state, and each row also carries its label and count.
const STATUS_COLORS: Record<string, string> = { PAID: "#35A66B", PARTIALLY_PAID: "#F2A93B", PENDING: "#FF9499", OVERDUE: "#D62B31", FAILED: "#8C1D18", REFUNDED: "#A8A8BD" };

export function StatusBars({ data }: { data: { status: string; label: string; count: number }[] }) {
  const max = Math.max(...data.map((d) => d.count), 1);
  return (
    <ul className="space-y-3">
      {data.map((d) => (
        <li key={d.status} title={`${d.label}: ${d.count}`}>
          <div className="mb-1.5 flex justify-between text-xs">
            <span className="font-medium text-foreground">{d.label}</span>
            <span className="tabular font-bold text-primary">{d.count}</span>
          </div>
          <div className="h-2 rounded-full bg-muted">
            <div className="h-2 rounded-full transition-[width]" style={{ width: `${(d.count / max) * 100}%`, background: STATUS_COLORS[d.status] ?? CORAL }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ReportBars({ data }: { data: { label: string; value: number; format?: "money" | "percent" | "number" }[] }) {
  const kind = data[0]?.format ?? "number";
  const format: Format = kind === "percent" ? (v) => `${v}%` : kind === "money" ? (v) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }).format(v) : (v) => String(v);
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="35%">
          <defs>
            <linearGradient id="fill-report-bar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CORAL} />
              <stop offset="100%" stopColor={CORAL_LIGHT} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={52} tickFormatter={format} />
          <Tooltip content={<Tip format={format} />} cursor={{ fill: "#FFF1F1" }} />
          <Bar dataKey="value" isAnimationActive={false} maxBarSize={34} radius={[8, 8, 0, 0]}>
            {data.map((d) => (
              <Cell key={d.label} fill="url(#fill-report-bar)" />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Occupancy donut with a figure in the middle and a labelled legend, as on the
 * Analytics screen of the mobile reference. Slice colors are a coral ramp plus
 * one neutral, so the chart reads as a single measure split three ways.
 */
export function DonutChart({ slices, centerValue, centerLabel }: { slices: { key: string; label: string; value: number; color?: string }[]; centerValue: string; centerLabel: string }) {
  const palette = [CORAL, CORAL_LIGHT, "#FFD9DB"];
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const data = slices.map((s, i) => ({ ...s, color: s.color ?? palette[i % palette.length] }));
  return (
    <div className="@container"><div className="flex flex-col items-center gap-4 @sm:flex-row @sm:gap-6">
      <div className="relative h-40 w-40 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} isAnimationActive={false} dataKey="value" nameKey="label" innerRadius={52} outerRadius={78} paddingAngle={2} cornerRadius={8} stroke="none" startAngle={90} endAngle={-270}>
              {data.map((d) => (
                <Cell key={d.key} fill={d.color} />
              ))}
            </Pie>
            <Tooltip content={<Tip format={(v) => `${total ? Math.round((v / total) * 100) : 0}%`} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="tabular font-heading text-2xl leading-none font-extrabold text-primary">{centerValue}</span>
          <span className="mt-1 text-[0.7rem] font-medium text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full space-y-2.5">
        {data.map((d) => (
          <li key={d.key} className="flex items-center gap-2.5 text-sm">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: d.color }} aria-hidden />
            <span className="flex-1 truncate text-foreground">{d.label}</span>
            <span className="tabular font-bold text-primary">{total ? Math.round((d.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div></div>
  );
}
