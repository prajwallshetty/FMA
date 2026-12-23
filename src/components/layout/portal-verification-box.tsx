"use client";

import { useState, useTransition } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { requestVerificationCode } from "@/modules/portal/actions";
import type { AccessSubjectType } from "@/generated/prisma/enums";

export function PortalVerificationButton({
  token,
  subjectType,
  purpose,
  label = "Send 6-digit verification code",
}: {
  token: string;
  subjectType: AccessSubjectType;
  purpose: string;
  label?: string;
}) {
  const [info, setInfo] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send() {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("token", token);
      fd.set("subjectType", subjectType);
      fd.set("purpose", purpose);
      const res = await requestVerificationCode({}, fd);
      if (!res.ok) {
        toast.error(res.message ?? "Could not send verification code.");
        return;
      }
      setInfo(res.message ?? "Verification code sent.");
      toast.success("Verification code sent to your email.");
    });
  }

  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={send}>
        <ShieldCheck className="mr-1.5 size-3.5 text-brand-ink" aria-hidden />
        {pending ? "Sending..." : label}
      </Button>
      {info && <p className="rounded-md bg-secondary/50 px-3 py-2 text-xs text-primary">{info}</p>}
    </div>
  );
}
