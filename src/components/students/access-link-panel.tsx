"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { ActionButton, useHydrated } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { generateAccessLink, revokeLink } from "@/modules/students/actions";

type Status = { state: "none" | "active" | "expired"; expiresAt?: string; lastUsedAt?: string; useCount?: number };

// The raw link is only ever known at the moment it is created, so it is shown
// here once and not stored anywhere the page can read back.
export function AccessLinkPanel({ studentId, status, canManage }: { studentId: string; status: Status; canManage: boolean }) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const hydrated = useHydrated();

  const create = () =>
    start(async () => {
      const result = await generateAccessLink(studentId);
      if (result.url) {
        setLink(result.url);
        setCopied(false);
        toast.success("New link created. Copy it now: it will not be shown again.");
      } else toast.error(result.error ?? "Could not create the link.");
    });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      toast.error("Copy failed. Select the link and copy it by hand.");
    }
  };

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        A personal sign-in link for this student. Anyone with it can open their account, so send it only to the student. Creating a new link cancels the old one.
      </p>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Status</dt>
          <dd className="mt-1 font-medium">{status.state === "active" ? "Active" : status.state === "expired" ? "Expired" : "No link yet"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Expires</dt>
          <dd className="mt-1">{status.expiresAt ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Last used</dt>
          <dd className="mt-1">{status.lastUsedAt ? `${status.lastUsedAt} (${status.useCount}×)` : "Never"}</dd>
        </div>
      </dl>
      {link && (
        <div className="grid gap-2 rounded-xl border border-brand/30 bg-brand-soft/50 p-3">
          <label htmlFor="new-access-link" className="text-xs font-semibold text-brand-ink">Copy this link now. It is shown only once.</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input id="new-access-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-card px-3 font-mono text-xs" />
            <Button type="button" variant="navy" onClick={copy}>
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={create} disabled={pending || !hydrated}>
            <KeyRound className="size-4" aria-hidden />
            {status.state === "none" ? "Create access link" : "Create new link"}
          </Button>
          {status.state !== "none" && (
            <ActionButton action={revokeLink} fields={{ id: studentId }} variant="outline" confirm={{ title: "Revoke this link?", description: "It stops working immediately. You can create a new one at any time.", label: "Revoke link" }}>
              Revoke
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
}
