import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, titleCase } from "@/lib/format";
import { parseList } from "@/lib/list";
import { effectiveStatus } from "@/modules/invitations/service";
import { propertyOptions } from "@/modules/properties/service";
import { createUser, revokeSessions, setActive, setManagerUserPermissions, setPermissions, setProperties, setRole } from "@/modules/users/actions";
import { listUsers, rolePermissionMatrix } from "@/modules/users/service";
import { RoleName } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Managers & Permissions" };

export default async function ManagersPage({ params, searchParams }: AreaProps) {
  const { actor, area } = await backOffice(params);
  if (area !== "admin") notFound();

  const list = parseList(await searchParams, { sortable: ["name", "email", "createdAt"], defaultSort: "createdAt" });
  const [{ rows, total }, properties, matrix] = await Promise.all([
    listUsers(actor, list),
    propertyOptions(actor),
    rolePermissionMatrix(actor),
  ]);
  const roles = enumOptions(RoleName, titleCase);
  const managerRole = matrix.roles.find((r) => r.name === "MANAGER");
  const managerBaseSet = new Set(managerRole?.permissions.map((rp) => rp.permissionId) ?? []);

  return (
    <>
      <PageHeader
        title="Managers & Permissions"
        description="Only Admins and Managers have authenticated login accounts. Control manager accounts, property scopes and granular permissions."
      />

      <Panel title="Create & Invite Admin or Manager" description="They receive a single-use link to set their password." className="mb-5">
        <ActionForm action={createUser} submit="Create and invite" reset className="sm:grid-cols-4">
          <Field name="name" label="Name" required />
          <Field name="email" label="Email" type="email" required />
          <Field name="phone" label="Phone" />
          <Field name="role" label="Role" required options={roles} defaultValue="MANAGER" />
        </ActionForm>
      </Panel>

      <Panel title="Authenticated Accounts (Admin & Manager)" flush className="mb-5">
        <DataTable
          basePath="/admin/managers"
          params={list}
          rows={rows}
          total={total}
          rowKey={(u) => u.id}
          searchPlaceholder="Search managers or admins"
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
              render: (u) =>
                u.id !== actor.userId && (
                  <details className="relative">
                    <summary className="cursor-pointer text-xs font-medium text-brand-ink">Manage</summary>
                    <div className="mt-2 ml-auto grid w-72 max-w-full whitespace-normal gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-lg">
                      <ActionForm action={setRole} submit="Change role">
                        <input type="hidden" name="id" value={u.id} />
                        <Field name="role" label="Role" options={roles} defaultValue={u.roles[0]?.role.name} />
                      </ActionForm>

                      {u.roles[0]?.role.name === "MANAGER" && (
                        <>
                          <ActionForm action={setProperties} submit="Save properties">
                            <input type="hidden" name="id" value={u.id} />
                            <fieldset className="grid gap-1 text-xs">
                              <legend className="mb-1 font-semibold text-primary">Assigned properties</legend>
                              {properties.map((p) => (
                                <label key={p.id} className="flex items-center gap-2">
                                  <input type="checkbox" name="properties[]" value={p.id} defaultChecked={u.propertyAssignments.some((a) => a.property.id === p.id)} />
                                  {p.name}
                                </label>
                              ))}
                            </fieldset>
                          </ActionForm>

                          <ActionForm action={setManagerUserPermissions} submit="Save manager permissions">
                            <input type="hidden" name="id" value={u.id} />
                            <input type="hidden" name="permissions[]" value="" />
                            <fieldset className="grid max-h-48 gap-1 overflow-y-auto text-xs">
                              <legend className="mb-1 font-semibold text-primary">Manager permission overrides</legend>
                              {matrix.permissions.map((p) => {
                                const override = u.managerPermissions.find((mp) => mp.permissionId === p.id);
                                const checked = override ? override.granted : managerBaseSet.has(p.id);
                                return (
                                  <label key={p.id} className="flex items-center gap-2">
                                    <input type="checkbox" name="permissions[]" value={p.id} defaultChecked={checked} />
                                    {p.key}
                                  </label>
                                );
                              })}
                            </fieldset>
                          </ActionForm>
                        </>
                      )}

                      <ActionButton action={revokeSessions} fields={{ id: u.id }} confirm={{ title: `Sign ${u.name} out everywhere?`, description: "All of their sessions end now.", label: "Revoke sessions" }}>Revoke sessions</ActionButton>
                      <ActionButton action={setActive} fields={{ id: u.id, active: String(!u.isActive) }} variant={u.isActive ? "destructive" : "outline"}>
                        {u.isActive ? "Suspend" : "Reactivate"}
                      </ActionButton>
                    </div>
                  </details>
                ),
            },
          ]}
        />
      </Panel>

      {managerRole && (
        <Panel title="Default Manager Role Permissions" description="Baseline permissions granted to all Managers unless overridden individually above.">
          <ActionForm action={setPermissions} submit="Save Manager Role Defaults">
            <input type="hidden" name="role" value="MANAGER" />
            <input type="hidden" name="permissions[]" value="" />
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {matrix.permissions.map((p) => (
                <label key={p.id} title={p.description ?? undefined} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" name="permissions[]" value={p.id} defaultChecked={managerBaseSet.has(p.id)} />
                  <span>{p.key}</span>
                </label>
              ))}
            </div>
          </ActionForm>
        </Panel>
      )}
    </>
  );
}
