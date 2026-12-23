import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Logo } from "@/components/brand/logo";
import { Panel } from "@/components/layout/page";
import { getSettings } from "@/lib/settings";

/** A page of plain text an admin wrote under Settings. */
export async function LegalPage({ title, text }: { title: string; text: "privacyNotice" | "imprint" }) {
  await connection(); // Otherwise the text would be the one from the day of the build.
  const body = (await getSettings())[text];
  if (!body) notFound();
  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto max-w-3xl">
        <Logo />
        <h1 className="mt-8 mb-4 font-heading text-2xl font-extrabold tracking-tight text-primary sm:text-3xl">{title}</h1>
        <Panel><p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-line text-foreground">{body}</p></Panel>
        <LegalLinks className="mt-6" />
      </div>
    </main>
  );
}

export async function LegalLinks({ className = "" }: { className?: string }) {
  const { privacyNotice, imprint } = await getSettings();
  const links = [...(privacyNotice ? [["/privacy", "Privacy notice"]] : []), ...(imprint ? [["/imprint", "Imprint"]] : [])];
  if (links.length === 0) return null;
  return (
    <nav aria-label="Legal" className={`flex flex-wrap justify-center gap-x-5 text-xs ${className}`}>
      {/* A new tab, so that a half-filled form is not lost. */}
      {links.map(([href, label]) => <Link key={href} href={href} target="_blank" className="inline-flex min-h-11 items-center font-medium text-brand-ink hover:underline sm:min-h-8">{label}</Link>)}
    </nav>
  );
}
