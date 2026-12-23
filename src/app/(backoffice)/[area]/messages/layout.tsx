import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { LinkButton, PageHeader } from "@/components/layout/page";
import { ProfileTabs } from "@/components/students/profile-tabs";
import { backOffice } from "@/lib/backoffice";
import { can } from "@/lib/permissions/actor";

export default async function MessagesLayout({ children, params }: { children: ReactNode; params: Promise<{ area: string }> }) {
  const { actor, base } = await backOffice(params);
  if (!can(actor, "notifications.read")) notFound();
  const root = `${base}/messages`;
  return (
    <>
      <PageHeader
        title="Notification centre"
        description="WhatsApp messages and automated reminders to students."
        actions={
          can(actor, "settings.manage") ? (
            <>
              <LinkButton href={`${base}/settings/reminders`} variant="outline">Reminder settings</LinkButton>
              <LinkButton href={`${base}/settings/whatsapp`} variant="outline">WhatsApp settings</LinkButton>
            </>
          ) : undefined
        }
      />
      <ProfileTabs
        label="Notification centre sections"
        tabs={[
          { href: root, label: "History" },
          { href: `${root}/upcoming`, label: "Scheduled" },
          ...(can(actor, "notifications.send") ? [{ href: `${root}/send`, label: "Send a message" }] : []),
          { href: `${root}/templates`, label: "Templates" },
        ]}
      />
      {children}
    </>
  );
}
