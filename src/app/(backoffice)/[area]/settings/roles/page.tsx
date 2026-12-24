import type { Metadata } from "next";
import { ActionForm } from "@/components/forms/form";
import { PageHeader, Panel } from "@/components/layout/page";
import { adminPage } from "@/lib/backoffice";
import { titleCase } from "@/lib/format";
import { setPermissions } from "@/modules/users/actions";
import { rolePermissionMatrix } from "@/modules/users/service";

export const metadata: Metadata = { title: "Roles" };

export default async function RolesPage({ params }: { params: Promise<{ area: string }> }) {
  const { actor } = await adminPage(params);
  const { roles, permissions } = await rolePermissionMatrix(actor);
  return (
    <>
      <PageHeader title="Manager Role Permissions" description="Baseline permissions for Managers. Per-manager overrides are available under Managers & Permissions." />
      <div className="grid gap-4">
        {roles.filter((r) => r.name !== "ADMIN").map((role) => (
          <Panel key={role.id} title={titleCase(role.name)}>
            <ActionForm action={setPermissions} submit="Save">
              <input type="hidden" name="role" value={role.name} />
              <input type="hidden" name="permissions[]" value="" />
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {permissions.map((p) => (
                  <label key={p.id} title={p.description ?? undefined} className="flex items-center gap-2 text-xs">
                    <input type="checkbox" name="permissions[]" value={p.id} defaultChecked={role.permissions.some((rp) => rp.permissionId === p.id)} />{p.key}
                  </label>
                ))}
              </div>
            </ActionForm>
          </Panel>
        ))}
      </div>
    </>
  );
}
