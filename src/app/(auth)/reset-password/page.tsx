import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm, Field } from "@/components/forms/form";
import { setNewPassword } from "@/modules/auth/actions";
import { isInvitationToken } from "@/modules/invitations/service";

export const metadata: Metadata = { title: "Choose a password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  // Invitations emailed before invitations had their own page linked here.
  if (token && (await isInvitationToken(token))) redirect(`/invite?token=${encodeURIComponent(token)}`);
  return (
    <>
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Choose a password</h1>
      <ActionForm action={setNewPassword} submit="Save password" submitClass="[&_button]:w-full" className="mt-4">
        <input type="hidden" name="token" value={token ?? ""} />
        <Field name="password" label="New password" type="password" autoComplete="new-password" hint="At least 10 characters." required />
      </ActionForm>
    </>
  );
}
