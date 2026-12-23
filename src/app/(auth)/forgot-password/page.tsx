import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Field } from "@/components/forms/form";
import { forgotPassword } from "@/modules/auth/actions";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Reset your password</h1>
      <p className="mt-1 text-sm text-muted-foreground">We will email you a link to choose a new one.</p>
      <ActionForm action={forgotPassword} submit="Send reset link" submitClass="[&_button]:w-full" className="mt-4">
        <Field name="email" label="Email" type="email" autoComplete="email" required />
      </ActionForm>
      <p className="mt-4 text-sm"><Link href="/login" className="text-brand-ink hover:underline">Back to sign in</Link></p>
    </>
  );
}
