import type { ReactNode } from "react";
import { SectionTabs } from "@/components/layout/section-tabs";
import { adminPage } from "@/lib/backoffice";

const TABS = [
  { label: "General", href: "/admin/settings" },
  { label: "Users", href: "/admin/settings/users" },
  { label: "Invitations", href: "/admin/settings/invitations" },
  { label: "Roles", href: "/admin/settings/roles" },
  { label: "Reminders", href: "/admin/settings/reminders" },
  { label: "Automations", href: "/admin/settings/automations" },
  { label: "WhatsApp", href: "/admin/settings/whatsapp" },
  { label: "Integrations", href: "/admin/settings/integrations" },
  { label: "System health", href: "/admin/settings/health" },
  { label: "System verification", href: "/admin/settings/verification" },
  { label: "Audit log", href: "/admin/settings/audit" },
];

export default async function SettingsLayout({ children, params }: { children: ReactNode; params: Promise<{ area: string }> }) {
  await adminPage(params);
  return (
    <>
      <SectionTabs label="Settings" tabs={TABS} />
      {children}
    </>
  );
}
