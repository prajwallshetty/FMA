import {
  BarChart3, Bell, MessageSquare, Building2, ClipboardList, CreditCard, DoorOpen, FileSignature, FileText, FolderOpen, History, Home, KeyRound, LayoutDashboard, ListChecks, LogIn, Search, Settings, ShieldCheck, Sparkles, UserRound, Users, Wrench, type LucideIcon,
} from "lucide-react";
import type { RoleName } from "@/generated/prisma/enums";

export type NavItem = { label: string; href: string; icon: LucideIcon };
export type NavSection = { label: string; items: NavItem[] };

// The sidebar is grouped so fourteen modules stay scannable. Group labels are
// shown on desktop and in the mobile drawer; the flat NAV list below is what
// active-link matching and the overflow sheet iterate over.
const backOffice = (area: string, admin: boolean): NavSection[] => [
  {
    label: "Overview",
    items: [
      { label: "Dashboard", href: `/${area}/dashboard`, icon: LayoutDashboard },
      { label: "Reports", href: `/${area}/reports`, icon: BarChart3 },
      { label: "Notifications", href: `/${area}/notifications`, icon: Bell },
    ],
  },
  {
    label: "Residents",
    items: [
      { label: "Students", href: `/${area}/students`, icon: Users },
      { label: "Applications", href: `/${area}/applications`, icon: ClipboardList },
      { label: "Check-in / Check-out", href: `/${area}/allocations`, icon: LogIn },
    ],
  },
  {
    label: "Portfolio",
    items: [
      { label: "Properties", href: `/${area}/properties`, icon: Building2 },
      { label: "Rooms & Beds", href: `/${area}/rooms`, icon: DoorOpen },
      { label: "Landlords", href: `/${area}/landlords`, icon: KeyRound },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Cleaning", href: `/${area}/cleaning`, icon: Sparkles },
      { label: "Maintenance", href: `/${area}/maintenance`, icon: Wrench },
      { label: "Notification centre", href: `/${area}/messages`, icon: MessageSquare },
    ],
  },
  {
    label: "Finance & documents",
    items: [
      { label: "Rent & Payments", href: `/${area}/rent`, icon: CreditCard },
      { label: "Contracts", href: `/${area}/contracts`, icon: FileSignature },
      { label: "Documents & E-Sign", href: `/${area}/documents`, icon: FolderOpen },
    ],
  },
  ...(admin
    ? [
        {
          label: "Administration",
          items: [
            { label: "Users & Permissions", href: "/admin/settings/users", icon: ShieldCheck },
            { label: "Settings", href: "/admin/settings", icon: Settings },
          ],
        },
      ]
    : []),
];

export const NAV_SECTIONS: Record<RoleName, NavSection[]> = {
  ADMIN: backOffice("admin", true),
  STAFF: backOffice("staff", false),
  LANDLORD: [
    {
      label: "Portfolio",
      items: [
        { label: "Dashboard", href: "/landlord/dashboard", icon: LayoutDashboard },
        { label: "Properties", href: "/landlord/properties", icon: Building2 },
      ],
    },
    {
      label: "Agreements & money",
      items: [
        { label: "Agreements", href: "/landlord/agreements", icon: FileSignature },
        { label: "Financials", href: "/landlord/finance", icon: BarChart3 },
        { label: "Documents", href: "/landlord/documents", icon: FolderOpen },
      ],
    },
    {
      label: "Operations",
      items: [
        { label: "Maintenance", href: "/landlord/maintenance", icon: Wrench },
        { label: "Notifications", href: "/landlord/notifications", icon: Bell },
      ],
    },
  ],
  STUDENT: [
    {
      label: "My stay",
      items: [
        { label: "Dashboard", href: "/student/dashboard", icon: LayoutDashboard },
        { label: "Find accommodation", href: "/student/accommodation", icon: Search },
        { label: "Applications", href: "/student/applications", icon: ClipboardList },
        { label: "My agreement", href: "/student/agreement", icon: FileSignature },
      ],
    },
    {
      label: "Money & support",
      items: [
        { label: "Payments", href: "/student/payments", icon: CreditCard },
        { label: "My cleaning", href: "/student/cleaning", icon: Sparkles },
        { label: "Maintenance", href: "/student/maintenance", icon: Wrench },
        { label: "Documents", href: "/student/documents", icon: FileText },
      ],
    },
    {
      label: "Account",
      items: [
        { label: "Notifications", href: "/student/notifications", icon: Bell },
        { label: "Profile", href: "/student/profile", icon: UserRound },
      ],
    },
  ],
  CLEANER: [
    {
      label: "Work",
      items: [
        { label: "My tasks", href: "/cleaner/tasks", icon: ListChecks },
        { label: "History", href: "/cleaner/history", icon: History },
        { label: "Notifications", href: "/cleaner/notifications", icon: Bell },
      ],
    },
  ],
};

export const NAV: Record<RoleName, NavItem[]> = Object.fromEntries(
  Object.entries(NAV_SECTIONS).map(([role, sections]) => [role, sections.flatMap((s) => s.items)]),
) as Record<RoleName, NavItem[]>;

// Phone bottom bar: at most four destinations plus the "More" drawer, so each
// target stays a comfortable tap size on a 360px screen.
const mobile = (area: string): NavItem[] => [
  { label: "Home", href: `/${area}/dashboard`, icon: Home },
  { label: "Students", href: `/${area}/students`, icon: Users },
  { label: "Properties", href: `/${area}/properties`, icon: Building2 },
  { label: "Tasks", href: `/${area}/cleaning`, icon: ListChecks },
];

export const MOBILE_NAV: Record<RoleName, NavItem[]> = {
  ADMIN: mobile("admin"),
  STAFF: mobile("staff"),
  LANDLORD: [
    { label: "Home", href: "/landlord/dashboard", icon: Home },
    { label: "Properties", href: "/landlord/properties", icon: Building2 },
    { label: "Agreements", href: "/landlord/agreements", icon: FileSignature },
    { label: "Finance", href: "/landlord/finance", icon: BarChart3 },
  ],
  STUDENT: [
    { label: "Home", href: "/student/dashboard", icon: Home },
    { label: "Search", href: "/student/accommodation", icon: Search },
    { label: "Payments", href: "/student/payments", icon: CreditCard },
    { label: "Agreement", href: "/student/agreement", icon: FileSignature },
  ],
  CLEANER: [
    { label: "Tasks", href: "/cleaner/tasks", icon: ListChecks },
    { label: "History", href: "/cleaner/history", icon: History },
    { label: "Alerts", href: "/cleaner/notifications", icon: Bell },
  ],
};

export const homeIcon = Home;
