import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { backOffice } from "@/lib/backoffice";

const TABS = [["General", ""], ["Users", "/users"], ["Invitations", "/invitations"], ["Roles", "/roles"], ["Reminders", "/reminders"], ["WhatsApp", "/whatsapp"], ["Integrations", "/integrations"], ["Audit log", "/audit"]];

export default async function SettingsLayout({ children, params }: { children: ReactNode; params: Promise<{ area: string }> }) {
  const { area } = await backOffice(params);
  if (area !== "admin") notFound();
  return (
    <>
      <nav aria-label="Settings" className="scrollbar-none -mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        {TABS.map(([label, path]) => <Link key={label} href={`/admin/settings${path}`} className="shrink-0 px-3 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-primary">{label}</Link>)}
      </nav>
      {children}
    </>
  );
}
