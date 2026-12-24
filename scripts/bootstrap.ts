// Safe for production. Creates roles and permissions, plus a first admin when
// no user exists. Never deletes or overwrites anything.
//   BOOTSTRAP_ADMIN_EMAIL=you@company.com npm run bootstrap               prompts for the password
//   BOOTSTRAP_ADMIN_EMAIL=you@company.com npm run bootstrap -- --invite   prints a one-time link instead,
//     so the admin chooses the password in the browser and it never passes through a terminal.
import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { hash } from "@node-rs/argon2";
import { PrismaClient } from "../src/generated/prisma/client";
import { seedPermissions } from "../prisma/permissions";
import { readSecret } from "./prompt";

async function main() {
  const url = process.env.DATABASE_URL!;
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.replace(/sslmode=require\b/, "sslmode=verify-full") }) });
  console.log(`Database: ${new URL(url).hostname}`);
  await seedPermissions(prisma);
  if ((await prisma.user.count()) === 0) {
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    if (!email) throw new Error("Set BOOTSTRAP_ADMIN_EMAIL to create the first admin.");
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "ADMIN" } });
    if (process.argv.includes("--invite")) {
      const token = randomBytes(32).toString("base64url");
      await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { email, name: process.env.BOOTSTRAP_ADMIN_NAME ?? "Administrator", roles: { create: { roleId: role.id } } } });
        await tx.invitation.create({
          data: { userId: user.id, email, role: "ADMIN", tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 24 * 3_600_000) },
        });
      });
      const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
      console.log(`Created admin ${email}. Open this link once, within 24 hours, to choose the password:\n${base}/invite?token=${token}`);
      console.log("Bootstrap complete.");
      return prisma.$disconnect();
    }
    // Prompting keeps the password out of shell history and process listings.
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? (await readSecret(`Password for ${email} (input hidden): `));
    if (password.length < 12) throw new Error("Use a password of at least 12 characters.");
    await prisma.user.create({
      data: {
        email,
        name: "Administrator",
        emailVerifiedAt: new Date(),
        passwordHash: await hash(password, { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 }),
        roles: { create: { roleId: role.id } },
      },
    });
    console.log(`Created admin ${email}.`);
  } else {
    console.log("Users already exist; no admin was created.");
  }
  console.log("Bootstrap complete.");
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
