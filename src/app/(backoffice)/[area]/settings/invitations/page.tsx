import type { Metadata } from "next";
import { ActionButton } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { adminPage, type AreaProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { resend, revoke } from "@/modules/invitations/actions";
import { listInvitations } from "@/modules/invitations/service";

export const metadata: Metadata = { title: "Invitations" };

const STATUSES = ["PENDING", "ACCEPTED", "EXPIRED", "REVOKED", "FAILED"].map((value) => ({ value, label: titleCase(value) }));

export default async function InvitationsPage({ params, searchParams }: AreaProps) {
  const { actor } = await adminPage(params);
  const list = parseList(await searchParams, { sortable: [], defaultSort: "createdAt" });
  const { rows, total } = await listInvitations(actor, list);
  return (
    <>
      <PageHeader title="Invitations" description="Every account starts as an invitation. Links work once and expire." />
      <Panel flush>
        <DataTable
          basePath="/admin/settings/invitations"
          params={list}
          rows={rows}
          total={total}
          rowKey={(i) => i.id}
          searchPlaceholder="Search by name or email"
          filters={[{ name: "status", label: "Status", options: STATUSES }]}
          emptyTitle="No invitations yet"
          emptyDescription="Create users from the Users tab, or students and landlords from their pages."
          columns={[
            { key: "name", label: "Name", render: (i) => <span className="font-medium text-primary">{i.user.name}</span> },
            { key: "email", label: "Email", hideOnMobile: true, render: (i) => i.email },
            { key: "role", label: "Role", render: (i) => titleCase(i.role) },
            { key: "status", label: "Status", render: (i) => <StatusBadge status={i.effective} /> },
            { key: "expires", label: "Expires", hideOnMobile: true, render: (i) => (i.effective === "ACCEPTED" ? `Accepted ${formatDateTime(i.acceptedAt)}` : formatDateTime(i.expiresAt)) },
            { key: "sent", label: "Sent", align: "right", hideOnMobile: true, render: (i) => i.sendCount },
            { key: "by", label: "Invited by", hideOnMobile: true, render: (i) => i.invitedBy?.name ?? "—" },
            { key: "error", label: "Delivery", hideOnMobile: true, render: (i) => (i.lastError ? <span className="text-xs text-destructive">{i.lastError}</span> : "—") },
            {
              key: "actions",
              label: "",
              align: "right",
              render: (i) =>
                i.effective !== "ACCEPTED" && (
                  <div className="flex justify-end gap-1">
                    <ActionButton action={resend} fields={{ id: i.id }} size="sm" variant="ghost">Resend</ActionButton>
                    {i.effective !== "REVOKED" && (
                      <ActionButton action={revoke} fields={{ id: i.id }} size="sm" variant="ghost" confirm={{ title: `Revoke the invitation for ${i.user.name}?`, description: "The link stops working and the account is deactivated. You can resend later.", label: "Revoke" }}>Revoke</ActionButton>
                    )}
                  </div>
                ),
            },
          ]}
        />
      </Panel>
    </>
  );
}
