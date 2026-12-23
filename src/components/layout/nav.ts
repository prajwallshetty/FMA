import {
  BarChart3,
  BedDouble,
  Activity,
  Building2,
  ClipboardCheck,
  ClipboardList,
  SearchCheck,
  CreditCard,
  FileSignature,
  KeyRound,
  LayoutDashboard,
  MessageSquare,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { RoleName } from "@/generated/prisma/enums";
import type { Permission } from "@/lib/permissions/matrix";

export type NavItem = { label: string; short?: string; href: string; icon: LucideIcon; permission?: Permission };
export type NavSection = { label: string; items: NavItem[] };

// Grouped so the modules stay scannable. Hiding a link is only a convenience:
// every page and action checks the permission again on the server.
export function navSections(role: RoleName, permissions: string[]): NavSection[] {
  const area = role === "ADMIN" ? "admin" : "manager";
  const allowed = new Set(permissions);
  const sections: NavSection[] = [
    {
      label: "Overview",
      items: [
        { label: "Dashboard", short: "Home", href: `/${area}/dashboard`, icon: LayoutDashboard },
        { label: "Reports", href: `/${area}/reports`, icon: BarChart3, permission: "reports.read" },
      ],
    },
    {
      label: "Residents",
      items: [
        { label: "Applications", href: `/${area}/applications`, icon: ClipboardList, permission: "applications.read" },
        { label: "Students", href: `/${area}/students`, icon: Users, permission: "students.read" },
        { label: "Check-in / Check-out", href: `/${area}/check-in-out`, icon: ClipboardCheck, permission: "checkin.read" },
      ],
    },
    {
      label: "Portfolio",
      items: [
        { label: "Properties", href: `/${area}/properties`, icon: Building2, permission: "properties.read" },
        { label: "Rooms & Beds", href: `/${area}/rooms`, icon: BedDouble, permission: "properties.read" },
        { label: "Landlords", href: `/${area}/landlords`, icon: KeyRound, permission: "landlords.read" },
      ],
    },
    {
      label: "Finance & documents",
      items: [
        { label: "Rent & Payments", short: "Rent", href: `/${area}/rent`, icon: CreditCard, permission: "rent.read" },
        { label: "Documents & E-Sign", href: `/${area}/documents`, icon: FileSignature, permission: "documents.read" },
      ],
    },
    {
      label: "Operations",
      items: [
        { label: "Operations centre", short: "Operations", href: `/${area}/operations`, icon: Activity, permission: "properties.read" },
        { label: "Cleaning", href: `/${area}/cleaning`, icon: Sparkles, permission: "cleaning.read" },
        { label: "Maintenance", href: `/${area}/maintenance`, icon: Wrench, permission: "maintenance.read" },
        { label: "Inspections", href: `/${area}/inspections`, icon: SearchCheck, permission: "checkin.read" },
        { label: "Notification centre", href: `/${area}/messages`, icon: MessageSquare, permission: "notifications.read" },
      ],
    },
  ];
  if (role === "ADMIN") {
    sections.push({
      label: "Administration",
      items: [
        { label: "Managers & Permissions", href: "/admin/managers", icon: ShieldCheck },
        { label: "Settings", href: "/admin/settings", icon: Settings },
      ],
    });
  }
  return sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !i.permission || allowed.has(i.permission)) }))
    .filter((s) => s.items.length > 0);
}

/** The four destinations on the phone's bottom bar; "More" opens everything else. */
export function mobileNav(role: RoleName, permissions: string[]): NavItem[] {
  const all = navSections(role, permissions).flatMap((s) => s.items);
  const wanted = ["dashboard", "students", "properties", "rent", "applications", "maintenance", "cleaning"];
  return wanted.flatMap((key) => all.filter((i) => i.href.endsWith(`/${key}`))).slice(0, 4);
}
