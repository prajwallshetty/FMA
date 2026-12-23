import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Field } from "@/components/forms/form";
import { Facts } from "@/components/layout/page";
import { formatDateTime, titleCase } from "@/lib/format";
import { acceptInvite } from "@/modules/auth/actions";
import { INVITATION_PROBLEMS, inspectInvitation } from "@/modules/invitations/service";

export const metadata: Metadata = { title: "Accept invitation" };

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const view = token ? await inspectInvitation(token) : { state: "invalid" as const };
  if (view.state !== "valid") {
    return (
      <>
        <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Invitation unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">{INVITATION_PROBLEMS[view.state]}</p>
        <p className="mt-4 text-sm"><Link href="/login" className="text-brand-ink hover:underline">Go to sign in</Link></p>
      </>
    );
  }
  return (
    <>
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Set up your account</h1>
      <div className="mt-4">
        <Facts items={[["Name", view.name], ["Email", view.email], ["Role", titleCase(view.role)], ["Link expires", formatDateTime(view.expiresAt)]]} />
      </div>
      <ActionForm action={acceptInvite} submit="Create my account" submitClass="[&_button]:w-full" className="mt-5">
        <input type="hidden" name="token" value={token} />
        <Field name="password" label="Choose a password" type="password" autoComplete="new-password" hint="At least 10 characters." required />
        <Field name="confirm" label="Confirm password" type="password" autoComplete="new-password" required />
      </ActionForm>
      <p className="mt-4 text-xs text-muted-foreground">Not you? Ignore this invitation; nothing happens until a password is set.</p>
    </>
  );
}
