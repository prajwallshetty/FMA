import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/forms/form";
import { clientIp } from "@/lib/auth/session";
import { redeemLink } from "@/modules/students/actions";
import { previewAccessLink } from "@/modules/students/access-link";

export const metadata: Metadata = { title: "Open your account", robots: { index: false, follow: false } };

// Opening the page only checks the link. Signing in needs the button press, so
// a mail or chat app that fetches the link to build a preview cannot use it up.
export default async function AccessPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const preview = await previewAccessLink(token, await clientIp());
  if (!preview) {
    return (
      <>
        <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">This link has expired</h1>
        <p className="mt-1 text-sm text-muted-foreground">It may have been replaced by a newer one, or it is no longer active. Ask your accommodation team to send you a new link, or sign in with your email and password.</p>
        <Link href="/login" className="mt-4 inline-block text-sm font-medium text-brand-ink hover:underline">Go to sign in</Link>
      </>
    );
  }
  return (
    <>
      <h1 className="font-heading text-xl font-extrabold tracking-tight text-primary">Hello, {preview.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">Continue to your Find Me Accommodation account. Only use this link on a device you trust.</p>
      <ActionForm action={redeemLink} submit="Continue to my account" submitClass="[&_button]:w-full" className="mt-4">
        <input type="hidden" name="token" value={token} />
      </ActionForm>
      <Link href="/login" className="mt-4 inline-block text-sm text-muted-foreground hover:text-brand-ink hover:underline">Sign in with a password instead</Link>
    </>
  );
}
