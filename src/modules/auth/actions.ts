"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { loadActor } from "@/lib/auth/actor";
import { clientIp, createSession, destroySession } from "@/lib/auth/session";
import { action, publicAction } from "@/lib/forms/action";
import { email, password, text } from "@/lib/forms/fields";
import { ROLE_HOME } from "@/lib/permissions/actor";
import { acceptInvitation } from "@/modules/invitations/service";
import { authenticate, changePassword, requestPasswordReset, resetPassword } from "./service";

// A correct email and password is the whole sign-in, for every role. What the
// person can then see and do is decided by their role and permissions.
async function signIn(userId: string) {
  const actor = await loadActor(userId);
  await createSession(userId);
  return actor ? ROLE_HOME[actor.role] : "/login";
}

export const login = publicAction(z.object({ email, password: z.string().min(1, "Enter your password.").max(128) }), async (input) => {
  const userId = await authenticate(input.email, input.password, await clientIp());
  return { redirect: await signIn(userId) };
});

export const acceptInvite = publicAction(
  z
    .object({ token: text(200), password, confirm: z.string().max(128) })
    .refine((v) => v.password === v.confirm, { message: "The passwords do not match.", path: ["confirm"] }),
  async (input) => {
    const userId = await acceptInvitation(input.token, input.password, await clientIp());
    await destroySession();
    return { redirect: await signIn(userId) };
  },
);

export const forgotPassword = publicAction(z.object({ email }), async (input) => {
  await requestPasswordReset(input.email, await clientIp());
  return "If that address has an active account, a reset link is on its way.";
});

export const setNewPassword = publicAction(z.object({ token: text(200), password }), async (input) => {
  await resetPassword(input.token, input.password);
  return { redirect: "/login?reset=1" };
});

export const updatePassword = action({ schema: z.object({ current: z.string().min(1).max(128), next: password }) }, async (input, actor) => {
  await changePassword(actor.userId, input.current, input.next);
  await destroySession();
  return { redirect: "/login?reset=1" };
});

export async function logout() {
  await destroySession();
  redirect("/login");
}
