import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, Field } from "@/components/forms/form";
import { getActor } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions/actor";
import { login } from "@/modules/auth/actions";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, string> = {
  reset: "Your password has been changed. Please sign in.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  // Someone with a valid session never sees the sign-in form again.
  const actor = await getActor();
  if (actor) redirect(ROLE_HOME[actor.role]);
  const query = await searchParams;
  const notice = Object.keys(NOTICES).find((key) => query[key]);
  return (
    <>
      <h1 className="text-lg font-bold text-primary">Admin & Manager Sign in</h1>
      <p className="mt-1 text-xs text-muted-foreground">Students and landlords access their portal using their personal secure link.</p>
      {notice && <p className="mt-3 rounded-md bg-success-soft px-3 py-2 text-sm text-success">{NOTICES[notice]}</p>}
      <ActionForm action={login} submit="Sign in" submitClass="[&_button]:w-full" className="mt-4">
        <Field name="email" label="Email" type="email" autoComplete="email" required />
        <Field name="password" label="Password" type="password" autoComplete="current-password" required />
      </ActionForm>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <Link href="/forgot-password" className="text-brand-ink hover:underline">Forgot password?</Link>
        <Link href="/apply" className="font-medium text-primary hover:text-brand-ink hover:underline">Student Application Form →</Link>
      </div>
    </>
  );
}
