"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "cn";

export type SectionTab = { href: string; label: string };

// Real routes, not client-side panels: every section has its own URL, loads only
// its own data, and survives a refresh or a shared link.
export function SectionTabs({ tabs, label = "Sections" }: { tabs: SectionTab[]; label?: string }) {
  const pathname = usePathname();
  // The overview lives at the base path; every other tab extends it.
  const active = tabs.reduce((best, tab) => ((pathname === tab.href || pathname.startsWith(`${tab.href}/`)) && tab.href.length > best.length ? tab.href : best), "");
  const nav = useRef<HTMLElement>(null);
  // On a phone the open tab can be off to the side. Only the strip moves, not the page.
  useEffect(() => {
    const strip = nav.current;
    const tab = strip?.querySelector<HTMLElement>("[aria-current]");
    if (strip && tab) strip.scrollLeft = tab.getBoundingClientRect().left + strip.scrollLeft - strip.getBoundingClientRect().left - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [active]);
  return (
    <nav ref={nav} aria-label={label} className="-mx-4 mb-5 overflow-x-auto px-4 scrollbar-none sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-border">
        {tabs.map((tab) => {
          const current = tab.href === active;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "relative inline-flex min-h-11 items-center px-3.5 text-sm font-medium whitespace-nowrap transition-colors",
                  current ? "font-semibold text-brand-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-brand" : "text-muted-foreground hover:text-primary",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
