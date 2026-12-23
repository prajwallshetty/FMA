import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { SectionTabs } from "@/components/layout/section-tabs";
import { backOffice } from "@/lib/backoffice";

const TABS = [
  { label: "General", href: "/admin/settings" },
  { label: "Users", href: "/admin/settings/users" },
  { label: "Invitations", href: "/admin/settings/invitations" },
  { label: "Roles", href: "/admin/settings/roles" },
  { label: "Reminders", href: "/admin/settings/reminders" },
  { label: "Automations", href: "/admin/settings/automations" },
  { label: "WhatsApp", href: "/admin/settings/whatsapp" },
  { label: "Integrations", href: "/admin/settings/integrations" },
  { label: "System verification", href: "/admin/settings/verification" },
  { label: "Audit log", href: "/admin/settings/audit" },
];

export default async function SettingsLayout({ children, params }: { children: ReactNode; params: Promise<{ area: string }> }) {
  const { area } = await backOffice(params);
  if (area !== "admin") notFound();
  return (
    <>
      <SectionTabs label="Settings" tabs={TABS} />
      {children}
    </>
  );
}
