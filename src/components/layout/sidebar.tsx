"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { ChevronsLeft, ChevronsRight, MoreHorizontal, X } from "lucide-react";
import { cn } from "cn";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { RoleName } from "@/generated/prisma/enums";
import { mobileNav, navSections, type NavItem } from "./nav";

const COLLAPSE_KEY = "fma.sidebar.collapsed";

/**
 * The longest matching href wins, so `/admin/settings/users` does not also light
 * up `/admin/settings`.
 */
function useActiveHref(items: NavItem[]) {
  const pathname = usePathname();
  let best = "";
  for (const item of items) {
    const matches = pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (matches && item.href.length > best.length) best = item.href;
  }
  return best;
}

const linkBase = "group/nav relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors";
const linkActive = "bg-brand-gradient font-semibold text-white shadow-coral";
const linkIdle = "text-sidebar-foreground hover:bg-sidebar-accent hover:text-white";

function NavLink({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(linkBase, active ? linkActive : linkIdle, collapsed && "justify-center px-0")}
    >
      <item.icon className="size-[1.1rem] shrink-0" aria-hidden />
      <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
    </Link>
  );
}

function Sections({ role, permissions, collapsed, onNavigate }: { role: RoleName; permissions: string[]; collapsed?: boolean; onNavigate?: () => void }) {
  const sections = navSections(role, permissions);
  const active = useActiveHref(sections.flatMap((s) => s.items));
  return (
    <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto px-3 py-4 scrollbar-none">
      {sections.map((section) => (
        <div key={section.label} className="space-y-1">
          <p className={cn("px-3 pb-1 text-[0.65rem] font-semibold tracking-[0.12em] text-white/60 uppercase", collapsed && "sr-only")}>{section.label}</p>
          {section.items.map((item) => (
            <NavLink key={item.href} item={item} active={active === item.href} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>
      ))}
    </nav>
  );
}

function Brand({ collapsed, organization }: { collapsed?: boolean; organization: string }) {
  return (
    <div className={cn("flex h-20 shrink-0 items-center border-b border-sidebar-border px-5", collapsed && "justify-center px-0")}>
      {collapsed ? <LogoMark tone="light" className="size-8" /> : <Logo tone="light" />}
      <span className="sr-only">{organization}</span>
    </div>
  );
}

// The server cannot know this preference, so the stored value is read through
// an external store: the server snapshot is "expanded", and the client swaps in
// the saved choice on hydration without a cascading render.
const subscribeToStorage = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

const readCollapsed = () => {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false; // storage blocked — the rail just stays expanded
  }
};

export function Sidebar({ role, permissions, organization }: { role: RoleName; permissions: string[]; organization: string }) {
  const stored = useSyncExternalStore(subscribeToStorage, readCollapsed, () => false);
  // Set once the person toggles in this tab, where no storage event fires.
  const [override, setOverride] = useState<boolean | null>(null);
  const collapsed = override ?? stored;

  const toggle = () => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "0" : "1");
    } catch {
      /* ignore */
    }
    setOverride(!collapsed);
  };

  return (
    <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col bg-sidebar transition-[width] duration-200 lg:flex", collapsed ? "w-[5.25rem]" : "w-[17rem]")}>
      <Brand collapsed={collapsed} organization={organization} />
      <Sections role={role} permissions={permissions} collapsed={collapsed} />
      <div className={cn("shrink-0 border-t border-sidebar-border p-3", collapsed && "flex justify-center")}>
        <button
          type="button"
          onClick={toggle}
          aria-pressed={collapsed}
          className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-white", collapsed && "w-auto justify-center px-2.5")}
        >
          {collapsed ? <ChevronsRight className="size-[1.1rem]" aria-hidden /> : <ChevronsLeft className="size-[1.1rem]" aria-hidden />}
          <span className={cn(collapsed && "sr-only")}>Collapse menu</span>
        </button>
      </div>
    </aside>
  );
}

/**
 * Phone navigation: a fixed bottom bar with the role's four main destinations
 * and a "More" button that opens every module in a drawer.
 */
export function MobileNav({ role, permissions, organization }: { role: RoleName; permissions: string[]; organization: string }) {
  const [open, setOpen] = useState(false);
  const items = mobileNav(role, permissions);
  const active = useActiveHref(items);
  const close = () => setOpen(false);
  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/5 bg-sidebar px-2 pt-1.5 pb-[calc(env(safe-area-inset-bottom,0px)+0.375rem)] lg:hidden"
      >
        <ul className="mx-auto flex max-w-lg items-stretch justify-between gap-1">
          {items.map((item) => {
            const current = active === item.href;
            return (
              <li key={item.href} className="flex-1">
                <Link
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[0.68rem] font-medium transition-colors",
                    current ? "bg-brand-gradient text-white shadow-coral" : "text-sidebar-foreground active:bg-sidebar-accent",
                  )}
                >
                  <item.icon className="size-5" aria-hidden />
                  <span className="truncate">{item.short ?? item.label}</span>
                </Link>
              </li>
            );
          })}
          <li className="flex-1">
            <button
              type="button"
              aria-label="More: open navigation"
              aria-expanded={open}
              onClick={() => setOpen(true)}
              className="flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[0.68rem] font-medium text-sidebar-foreground transition-colors active:bg-sidebar-accent"
            >
              <MoreHorizontal className="size-5" aria-hidden />
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" showCloseButton={false} className="flex w-[18rem] flex-col gap-0 border-0 bg-sidebar p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-20 shrink-0 items-center justify-between border-b border-sidebar-border px-5">
            <Logo tone="light" />
            <Button variant="ghost" size="icon-sm" aria-label="Close navigation" onClick={close} className="text-white hover:bg-sidebar-accent hover:text-white">
              <X className="size-4" />
            </Button>
          </div>
          <Sections role={role} permissions={permissions} onNavigate={close} />
          <p className="shrink-0 border-t border-sidebar-border px-5 py-3 text-xs text-white/65">{organization}</p>
        </SheetContent>
      </Sheet>
    </>
  );
}
