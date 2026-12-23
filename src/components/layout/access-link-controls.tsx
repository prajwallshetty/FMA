"use client";

import { useState, useTransition } from "react";
import { Check, Copy, RefreshCw, Send, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generatePortalLink, revokePortalLinks } from "@/modules/access/actions";
import type { AccessSubjectType } from "@/generated/prisma/enums";

export function AccessLinkControls({
  subjectType,
  subjectId,
  hasActive,
}: {
  subjectType: AccessSubjectType;
  subjectId: string;
  hasActive: boolean;
}) {
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  function runGenerate(sendEmail: boolean, actionName: string) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("subjectType", subjectType);
      fd.set("subjectId", subjectId);
      fd.set("sendEmail", String(sendEmail));
      fd.set("actionName", actionName);
      const res = await generatePortalLink({}, fd);
      if (!res.ok) {
        toast.error(res.message ?? "Could not generate access link.");
        return;
      }
      const match = res.message?.match(/https?:\/\/[^\s]+/);
      if (match) setGeneratedUrl(match[0]);
      toast.success(sendEmail ? "Secure link generated and sent." : "New secure link generated.");
    });
  }

  function runRevoke() {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("subjectType", subjectType);
      fd.set("subjectId", subjectId);
      const res = await revokePortalLinks({}, fd);
      if (!res.ok) {
        toast.error(res.message ?? "Could not revoke link.");
        return;
      }
      setGeneratedUrl(null);
      toast.success(res.message ?? "Link revoked.");
    });
  }

  async function copyUrl() {
    if (!generatedUrl) return;
    await navigator.clipboard.writeText(generatedUrl);
    setCopied(true);
    toast.success("Secure portal link copied to clipboard.");
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={pending} onClick={() => runGenerate(false, hasActive ? "access_link.regenerated" : "access_link.generated")}>
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
          {hasActive ? "Regenerate link" : "Generate link"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => runGenerate(true, "access_link.resent")}>
          <Send className="mr-1.5 size-3.5" aria-hidden />
          {hasActive ? "Resend link by email" : "Generate & email"}
        </Button>
        {hasActive && (
          <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={runRevoke}>
            <ShieldOff className="mr-1.5 size-3.5" aria-hidden />
            Revoke link
          </Button>
        )}
      </div>
      {generatedUrl && (
        <div className="rounded-lg border border-brand/30 bg-secondary/40 p-3">
          <p className="mb-1.5 text-xs font-medium text-primary">
            Copy this secure link now (for security, only its SHA-256 hash is stored in the database):
          </p>
          <div className="flex gap-2">
            <Input readOnly value={generatedUrl} aria-label="Generated secure link" className="h-9 bg-card font-mono text-xs" />
            <Button type="button" size="sm" variant="outline" onClick={copyUrl} className="shrink-0">
              {copied ? <Check className="mr-1 size-3.5 text-success" /> : <Copy className="mr-1 size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
