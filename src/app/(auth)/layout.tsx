import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { BedDouble, ShieldCheck, Sparkles } from "lucide-react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { LegalLinks } from "@/components/layout/legal";
import { getActor } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions/actor";

const HIGHLIGHTS = [
  { icon: BedDouble, title: "Every bed accounted for", body: "Properties, rooms, beds and allocations stay in step across your whole portfolio." },
  { icon: Sparkles, title: "Cleaning and maintenance", body: "Assign, track and close jobs with photo evidence from any phone." },
  { icon: ShieldCheck, title: "Contracts and rent", body: "E-signature, invoicing and payment reconciliation in one audited trail." },
];

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();
  if (actor) redirect(ROLE_HOME[actor.role]);
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Brand panel: hidden on phones so the form stays above the fold. */}
      <aside className="relative hidden w-[46%] shrink-0 flex-col justify-between overflow-hidden bg-sidebar p-10 lg:flex">
        <span aria-hidden className="bg-brand-gradient pointer-events-none absolute -top-24 -right-24 size-80 rounded-full opacity-25 blur-3xl" />
        <span aria-hidden className="pointer-events-none absolute -bottom-32 -left-20 size-96 rounded-full bg-brand/10 blur-3xl" />
        <Logo tone="light" />
        <div className="relative">
          <h2 className="font-heading text-3xl leading-tight font-extrabold tracking-tight text-white">
            Premium student
            <br />
            accommodation management
          </h2>
          <ul className="mt-8 space-y-5">
            {HIGHLIGHTS.map((item) => (
              <li key={item.title} className="flex gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white" aria-hidden>
                  <item.icon className="size-5" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-white">{item.title}</span>
                  <span className="mt-0.5 block text-sm text-white/75">{item.body}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-white/70">The Right Provider</p>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex justify-center lg:hidden">
            <LogoMark className="size-12" />
          </div>
          <div className="rounded-3xl border border-border bg-card p-6 shadow-card sm:p-7">{children}</div>
          <p className="mt-6 text-center text-xs text-muted-foreground">Find Me Accommodation · The Right Provider</p>
          <LegalLinks />
        </div>
      </main>
    </div>
  );
}
