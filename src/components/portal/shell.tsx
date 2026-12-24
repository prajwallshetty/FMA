import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { LegalLinks } from "@/components/layout/legal";
import { Panel } from "@/components/layout/page";

/** Frame shared by the student and landlord portals. */
export function PortalShell({ organization, title, badge, children }: { organization: string; title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <LogoMark className="size-9" />
            <div className="min-w-0">
              <h1 className="truncate font-heading text-base font-extrabold tracking-tight text-primary sm:text-lg">{title}</h1>
              <p className="truncate text-xs text-muted-foreground">{organization}</p>
            </div>
          </div>
          {badge && <div className="shrink-0">{badge}</div>}
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-6">{children}</main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-xs text-muted-foreground sm:px-6">This page opens with your personal link. Keep the link private.<LegalLinks /></footer>
    </div>
  );
}

const REASON = {
  revoked: "This link has been switched off. If you were sent a newer one, please use that.",
  expired: "This link has expired.",
  invalid: "This link is not valid. Check that you opened the whole address.",
} as const;

export function PortalUnavailable({ state }: { state: keyof typeof REASON }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <Panel className="max-w-md text-center">
        <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-danger-soft text-destructive" aria-hidden>
          <ShieldAlert className="size-5" />
        </span>
        <h1 className="font-heading text-lg font-bold text-primary">Link unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">{REASON[state]} Contact your accommodation manager for a new link.</p>
      </Panel>
    </main>
  );
}
