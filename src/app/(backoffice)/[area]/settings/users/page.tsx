import type { Metadata } from "next";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { propertyOptions } from "@/modules/properties/service";
import { createUser, revokeSessions, setActive, setProperties, setRole } from "@/modules/users/actions";
import { effectiveStatus } from "@/modules/invitations/service";
import { listUsers } from "@/modules/users/service";
import { RoleName } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage({ params, searchParams }: AreaProps) {
  const { actor } = await backOffice(params);
  const list = parseList(await searchParams, { sortable: ["name", "email", "createdAt"], defaultSort: "createdAt" });
  const [{ rows, total }, properties] = await Promise.all([listUsers(actor, list), propertyOptions(actor)]);
  const roles = enumOptions(RoleName, titleCase);
  return (
    <>
      <PageHeader title="Users" />
      <Panel title="Invite user" description="They receive a single-use link to set their password. Pending invitations are on the Invitations tab." className="mb-4">
        <ActionForm action={createUser} submit="Create and invite" reset className="sm:grid-cols-4">
          <Field name="name" label="Name" required />
          <Field name="email" label="Email" type="email" required />
          <Field name="phone" label="Phone" />
          <Field name="role" label="Role" required options={roles.filter((r) => r.value !== "LANDLORD")} hint="Add landlords from the Landlords page." />
        </ActionForm>
      </Panel>
      <Panel flush>
        <DataTable
          basePath="/admin/settings/users"
          params={list}
          rows={rows}
          total={total}
          rowKey={(u) => u.id}
          searchPlaceholder="Search users"
          filters={[{ name: "role", label: "Role", options: roles }]}
          columns={[
            { key: "name", label: "Name", sortKey: "name", render: (u) => <span className="font-medium text-primary">{u.name}</span> },
            { key: "email", label: "Email", sortKey: "email", hideOnMobile: true, render: (u) => u.email },
            { key: "role", label: "Role", render: (u) => titleCase(u.roles[0]?.role.name ?? "") },
            {
              key: "state",
              label: "Account",
              render: (u) => {
                const invite = u.invitation && effectiveStatus(u.invitation);
                if (invite && invite !== "ACCEPTED" && !u.passwordHash) return <StatusBadge status={invite} label={`Invitation ${titleCase(invite).toLowerCase()}`} />;
                return <StatusBadge status={u.isActive ? "ACTIVE" : "SUSPENDED"} label={u.isActive ? "Active" : "Suspended"} />;
              },
            },
            { key: "created", label: "Created", sortKey: "createdAt", hideOnMobile: true, render: (u) => formatDate(u.createdAt) },
            {
              key: "manage",
              label: "",
              align: "right",
              render: (u) => u.id !== actor.userId && (
                <details className="relative">
                  <summary className="cursor-pointer text-xs text-brand-ink">Manage</summary>
                  <div className="absolute right-0 z-10 mt-1 grid w-72 gap-3 rounded-2xl border border-border bg-card p-3 text-left shadow-raised">
                    <ActionForm action={setRole} submit="Change role">
                      <input type="hidden" name="id" value={u.id} />
                      <Field name="role" label="Role" options={roles} defaultValue={u.roles[0]?.role.name} />
                    </ActionForm>
                    {u.roles[0]?.role.name === "STAFF" && (
                      <ActionForm action={setProperties} submit="Save properties">
                        <input type="hidden" name="id" value={u.id} />
                        <fieldset className="grid gap-1 text-sm">
                          <legend className="mb-1 font-medium">Assigned properties</legend>
                          {properties.map((p) => (
                            <label key={p.id} className="flex items-center gap-2"><input type="checkbox" name="properties[]" value={p.id} defaultChecked={u.propertyAssignments.some((a) => a.property.id === p.id)} />{p.name}</label>
                          ))}
                        </fieldset>
                      </ActionForm>
                    )}
                    <ActionButton action={revokeSessions} fields={{ id: u.id }} confirm={{ title: `Sign ${u.name} out everywhere?`, description: "All of their sessions end now. They can sign in again.", label: "Revoke sessions" }}>Revoke sessions</ActionButton>
                    <ActionButton action={setActive} fields={{ id: u.id, active: String(!u.isActive) }} variant={u.isActive ? "destructive" : "outline"} confirm={u.isActive ? { title: "Suspend this user?", description: "They are signed out immediately and cannot sign in until reactivated.", label: "Suspend" } : undefined}>{u.isActive ? "Suspend" : "Reactivate"}</ActionButton>
                  </div>
                </details>
              ),
            },
          ]}
        />
      </Panel>
    </>
  );
}
