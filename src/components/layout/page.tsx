import Link from "next/link";
import type { ComponentType, ReactNode, SVGProps } from "react";
import { ArrowUpRight, ChevronRight, Inbox } from "lucide-react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export function PageHeader({ title, description, crumbs, actions }: { title: string; description?: string; crumbs?: { label: string; href?: string }[]; actions?: ReactNode }) {
  return (
    <div className="mb-5 sm:mb-6">
      {crumbs && (
        <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {crumbs.map((crumb, i) => (
            <span key={crumb.label} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3" aria-hidden />}
              {crumb.href ? (
                <Link href={crumb.href} className="transition-colors hover:text-brand-ink">{crumb.label}</Link>
              ) : (
                <span className="text-foreground">{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl leading-tight font-extrabold tracking-tight text-primary sm:text-[1.75rem]">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Panel({ title, description, actions, children, className, flush }: { title?: string; description?: string; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cn("overflow-hidden rounded-2xl border border-border bg-card shadow-card", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="font-heading text-base font-bold tracking-tight text-primary">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? undefined : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}

// The icon chip carries the category colour; the figure itself stays navy
// unless the number is an alert, so a wall of tiles does not read as a rainbow.
const KPI_TONES = {
  default: { tile: "bg-brand-soft text-brand-ink", value: "text-primary" },
  brand: { tile: "bg-brand-soft text-brand-ink", value: "text-primary" },
  danger: { tile: "bg-danger-soft text-destructive", value: "text-destructive" },
  warning: { tile: "bg-warning-soft text-warning", value: "text-warning" },
  success: { tile: "bg-success-soft text-success", value: "text-primary" },
  navy: { tile: "bg-info-soft text-primary", value: "text-primary" },
} as const;

/**
 * The headline tile used across every module: an icon chip, a large tabular
 * figure and an optional hint. When `href` is given the whole tile is the link
 * and an arrow appears, matching the mobile reference.
 */
export function Kpi({ label, value, hint, href, tone = "default", icon: IconGlyph }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: keyof typeof KPI_TONES; icon?: Icon }) {
  const palette = KPI_TONES[tone];
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        {IconGlyph ? (
          <span className={cn("flex size-9 items-center justify-center rounded-xl", palette.tile)} aria-hidden>
            <IconGlyph className="size-[1.1rem]" />
          </span>
        ) : (
          <span className="sr-only" />
        )}
        {href && <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-colors group-hover/kpi:text-brand-ink" aria-hidden />}
      </div>
      <p className={cn("tabular mt-3 font-heading text-2xl leading-none font-extrabold tracking-tight sm:text-[1.65rem]", palette.value)}>{value}</p>
      <p className="mt-1.5 text-[0.8rem] leading-snug font-medium text-foreground">{label}</p>
      {hint && <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{hint}</p>}
    </>
  );
  const className = "group/kpi block rounded-2xl border border-border bg-card p-4 shadow-card";
  return href ? (
    <Link prefetch={false} href={href} className={cn(className, "transition-colors hover:border-brand/45")}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export function KpiGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mb-4 grid grid-cols-2 gap-3 sm:mb-5 lg:grid-cols-4", className)}>{children}</div>;
}

/** Big coral statement card — the "Total Students" hero on the mobile reference. */
export function HeroStat({ label, value, hint, action, children, className }: { label: string; value: ReactNode; hint?: string; action?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={cn("bg-brand-gradient relative overflow-hidden rounded-3xl p-5 text-white shadow-coral sm:p-6", className)}>
      <span aria-hidden className="pointer-events-none absolute -top-10 -right-12 size-44 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -right-4 -bottom-16 size-40 rounded-full bg-white/5" />
      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <p className="font-heading text-base font-bold tracking-tight">{label}</p>
        {action}
      </div>
      <p className="tabular relative mt-2 font-heading text-4xl leading-none font-extrabold tracking-tight sm:text-5xl">{value}</p>
      {hint && <p className="relative mt-2 text-sm font-medium text-white/85">{hint}</p>}
      {children && <div className="relative mt-4">{children}</div>}
    </section>
  );
}

export function EmptyState({ title, description, action, icon: IconGlyph = Inbox }: { title: string; description?: string; action?: ReactNode; icon?: Icon }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-brand-soft text-brand-ink" aria-hidden>
        <IconGlyph className="size-5" />
      </span>
      <p className="font-heading text-sm font-bold text-primary">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-sm break-words text-foreground">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SandboxNotice({ children }: { children: ReactNode }) {
  return <p className="mb-4 rounded-2xl border border-warning/25 bg-warning-soft px-4 py-3 text-sm font-medium text-warning">{children}</p>;
}

export function LinkButton({ href, children, variant = "default", size = "lg", download, className }: { href: string; children: ReactNode; variant?: "default" | "navy" | "outline" | "secondary" | "ghost" | "destructive"; size?: "sm" | "default" | "lg"; download?: boolean; className?: string }) {
  const classes = buttonVariants({ variant, size, className });
  if (download) return <a href={href} className={classes}>{children}</a>;
  return <Link href={href} className={classes}>{children}</Link>;
}

/** A row in a list card: avatar/icon, two lines of text, and a trailing slot. */
export function ListRow({ icon, title, meta, trailing, href, className }: { icon?: ReactNode; title: ReactNode; meta?: ReactNode; trailing?: ReactNode; href?: string; className?: string }) {
  const content = (
    <>
      {icon && <span className="shrink-0">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-primary">{title}</span>
        {meta && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{meta}</span>}
      </span>
      {trailing && <span className="shrink-0 text-right">{trailing}</span>}
    </>
  );
  const base = cn("flex items-center gap-3 border-b border-border px-4 py-3 last:border-0 sm:px-5", className);
  return href ? (
    <Link href={href} className={cn(base, "transition-colors hover:bg-brand-soft/45")}>{content}</Link>
  ) : (
    <div className={base}>{content}</div>
  );
}

/** Round avatar with initials, used in activity feeds and people lists. */
export function Avatar({ name, className, studentId }: { name: string; className?: string; studentId?: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "?";
  return (
    <span className={cn("relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-soft text-[0.7rem] font-bold text-brand-ink", className)} aria-hidden>
      {initials}
      {studentId && (
        // The photo is private, so it is read through an authorized redirect route.
        // If it fails to load the initials underneath stay visible.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/photos/student/${studentId}`} alt="" className="absolute inset-0 size-full object-cover" loading="lazy" />
      )}
    </span>
  );
}
