import { cn } from "cn";

/**
 * The Find Me Accommodation mark: an outlined house holding a heart.
 * Rendered inline rather than as an <img> so it inherits `currentColor` on dark
 * navy surfaces and stays crisp at every size without a second network request.
 */
export function LogoMark({ className, tone = "brand" }: { className?: string; tone?: "brand" | "light" }) {
  const color = tone === "light" ? "#FFFFFF" : "#FF454B";
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden className={cn("shrink-0", className)}>
      <path d="M32 6.5 58.5 28.8V50a7 7 0 0 1-7 7h-39a7 7 0 0 1-7-7V28.8L32 6.5Z" stroke={color} strokeWidth={5.5} strokeLinejoin="round" />
      <path d="M32 46.2c-7.2-5-11.6-8.6-11.6-13.4a6.2 6.2 0 0 1 11.6-3.1 6.2 6.2 0 0 1 11.6 3.1c0 4.8-4.4 8.4-11.6 13.4Z" fill={color} />
    </svg>
  );
}

/**
 * Full lock-up: mark, divider, two-line wordmark and the strapline.
 * `tone="light"` is for the navy sidebar and navy auth panel.
 */
export function Logo({ className, tone = "brand", strapline = true, compact = false }: { className?: string; tone?: "brand" | "light"; strapline?: boolean; compact?: boolean }) {
  const ink = tone === "light" ? "text-white" : "text-primary";
  const rule = tone === "light" ? "bg-white/25" : "bg-border";
  const sub = tone === "light" ? "text-white/70" : "text-muted-foreground";
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark tone={tone} className={compact ? "size-7" : "size-9"} />
      {!compact && (
        <>
          <span className={cn("h-9 w-px shrink-0", rule)} aria-hidden />
          <span className="min-w-0">
            <span className={cn("block font-heading text-[0.95rem] leading-[1.1] font-extrabold tracking-tight", ink)}>
              Find Me
              <br />
              Accommodation
            </span>
            {strapline && <span className={cn("mt-0.5 block text-[0.625rem] leading-none font-medium tracking-wide", sub)}>The Right Provider</span>}
          </span>
        </>
      )}
    </span>
  );
}

/** One-line lock-up for tight spots: headers, mobile bars, print. */
export function LogoInline({ className, tone = "brand" }: { className?: string; tone?: "brand" | "light" }) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <LogoMark tone={tone} className="size-6" />
      <span className={cn("font-heading text-sm font-extrabold tracking-tight", tone === "light" ? "text-white" : "text-primary")}>Find Me Accommodation</span>
    </span>
  );
}
