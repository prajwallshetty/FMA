import type { PrismaClient } from "../src/generated/prisma/client";
import { RoleName } from "../src/generated/prisma/enums";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../src/lib/permissions/matrix";

// Adds missing roles, permissions and default grants. It never removes a grant,
// so changes an admin made in Settings survive a redeploy. A permission that is
// new to this database is granted to every role that lists it by default, so a
// feature added in a release works for existing roles; a grant an admin later
// removes is not put back, because the permission already exists by then.
export async function seedPermissions(client: PrismaClient) {
  const added = new Set<string>();
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    if (!(await client.permission.findUnique({ where: { key }, select: { id: true } }))) added.add(key);
    await client.permission.upsert({ where: { key }, create: { key, description }, update: { description } });
  }
  for (const name of Object.values(RoleName)) {
    const existed = await client.role.findUnique({ where: { name } });
    const role = await client.role.upsert({ where: { name }, create: { name }, update: {} });
    const keys = existed && name !== RoleName.ADMIN ? ROLE_PERMISSIONS[name].filter((k) => added.has(k)) : ROLE_PERMISSIONS[name];
    for (const key of keys) {
      const permission = await client.permission.findUniqueOrThrow({ where: { key } });
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        create: { roleId: role.id, permissionId: permission.id },
        update: {},
      });
    }
  }
}
