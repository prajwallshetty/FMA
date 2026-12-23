import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm, Field } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { adminAccessConfigured } from "@/lib/auth/admin-access";
import { getPendingAdmin } from "@/lib/auth/session";
import { logout, submitAdminAccessCode } from "@/modules/auth/actions";

export const metadata: Metadata = { title: "Admin access" };

export default async function AdminAccessPage() {
  const pending = await getPendingAdmin();
  if (!pending) redirect("/login");
  return (
    <>
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Admin access code</h1>
      <p className="mt-1 text-sm text-muted-foreground">Signed in as {pending.email}. Enter the admin access code to continue.</p>
      {adminAccessConfigured() ? (
        <ActionForm action={submitAdminAccessCode} submit="Continue" submitClass="[&_button]:w-full" className="mt-4">
          <Field name="code" label="Access code" type="password" autoComplete="off" required />
        </ActionForm>
      ) : (
        <p className="mt-4 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">Admin access is not configured on this server. The system owner must set ADMIN_ACCESS_CODE_HASH.</p>
      )}
      <form action={logout} className="mt-3">
        <Button type="submit" variant="ghost" size="lg" className="w-full">Sign out</Button>
      </form>
    </>
  );
}
