import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getActor } from "@/lib/auth/session";
import { ROLE_HOME } from "@/lib/permissions/actor";

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();
  if (actor) redirect(ROLE_HOME[actor.role]);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <div className="mb-6 flex items-center gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/fma-logo.svg" alt="Find Me Accommodation" className="size-9 rounded-lg shadow-sm" />
        <div>
          <p className="text-base font-bold tracking-tight text-primary">Find Me Accommodation</p>
          <p className="text-xs text-muted-foreground">The Right Provider</p>
        </div>
      </div>
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm">{children}</div>
    </main>
  );
}
