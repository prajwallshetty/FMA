import Link from "next/link";
import type { ReactNode } from "react";
import { Bell, Plus, Search } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { titleCase } from "@/lib/format";
import type { Actor } from "@/lib/permissions/actor";
import { getSettings } from "@/lib/settings";
import { logout } from "@/modules/auth/actions";
import { unreadCount } from "@/modules/notifications/service";
import { MobileNav, Sidebar } from "./sidebar";
import { QuickActions } from "./quick-actions";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";

export async function AppShell({ actor, children }: { actor: Actor; children: ReactNode }) {
  const [settings, unread] = await Promise.all([getSettings(), unreadCount(actor)]);
  const area = actor.role === "ADMIN" ? "admin" : "manager";
  const permissions = [...actor.permissions];
  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar role={actor.role} permissions={permissions} organization={settings.organizationName} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-card/95 px-4 backdrop-blur-sm sm:px-6">
          <Link href={`/${area}/dashboard`} aria-label={settings.organizationName} className="lg:hidden">
            <LogoMark className="size-8" />
          </Link>
          <form action={`/${area}/search`} className="relative hidden max-w-md flex-1 lg:block">
              <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input name="q" aria-label="Search" placeholder="Search people, rooms, payments, repairs" className="h-10 rounded-full border-transparent bg-muted pl-10" />
            </form>
          <div className="ml-auto flex items-center gap-1.5">
            <Link href={`/${area}/search`} aria-label="Search" className={buttonVariants({ variant: "ghost", size: "icon-lg", className: "rounded-full lg:hidden" })}><Search className="size-[1.1rem]" aria-hidden /></Link>
            <QuickActions area={area} permissions={permissions} icon={<Plus className="size-4" aria-hidden />} />
            <Link
              href={`/${area}/notifications`}
              aria-label={`Notifications, ${unread > 99 ? "99+" : unread} unread`}
              className={buttonVariants({ variant: "outline", size: "icon-lg", className: "relative rounded-full border-border bg-card" })}
            >
              <Bell className="size-[1.1rem]" aria-hidden />
              {unread > 0 && (
                <span className="tabular absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white ring-2 ring-card">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" className="h-11 gap-2 rounded-full px-1.5 hover:bg-muted" />}>
                <span className="flex size-9 items-center justify-center rounded-full bg-brand-gradient text-xs font-bold text-white" aria-hidden>
                  {initials(actor.name)}
                </span>
                <span className="sr-only">Account menu</span>
                <span className="hidden max-w-36 text-left leading-tight sm:block">
                  <span className="block truncate text-[0.8rem] font-semibold text-primary">{actor.name}</span>
                  <span className="block text-[0.7rem] text-muted-foreground">{titleCase(actor.role)}</span>
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 rounded-2xl">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    <span className="block truncate">{actor.email}</span>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/account" />}>Account</DropdownMenuItem>
                <DropdownMenuItem render={<Link href={`/${area}/notifications`} />}>Notifications</DropdownMenuItem>
                <form action={logout}>
                  <DropdownMenuItem nativeButton render={<button type="submit" className="w-full" />}>Sign out</DropdownMenuItem>
                </form>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[90rem] flex-1 px-4 pt-5 pb-28 sm:px-6 lg:pb-8">{children}</main>
        <MobileNav role={actor.role} permissions={permissions} organization={settings.organizationName} />
      </div>
    </div>
  );
}
