import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/forms/form";
import { SandboxNotice } from "@/components/layout/page";
import { requireActor } from "@/lib/auth/session";
import { db } from "@/lib/database/client";
import { getESignature } from "@/lib/integrations/esignature";
import { sandboxSign } from "@/lib/sandbox-actions";

export const metadata: Metadata = { title: "Sandbox signing" };

export default async function SandboxSign({ params }: { params: Promise<{ id: string }> }) {
  if (getESignature().key !== "sandbox") notFound();
  const actor = await requireActor("STUDENT");
  const { id } = await params;
  const contract = await db.contract.findFirst({ where: { envelopeId: id, studentId: actor.studentId ?? "__none__" }, include: { agreement: true, documents: { take: 1 } } });
  if (!contract) notFound();
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <SandboxNotice>Sandbox signing. This simulates DocuSign and is not legally binding.</SandboxNotice>
      <div className="rounded-lg border border-border bg-card p-6">
        <p className="text-lg font-semibold text-primary">{contract.agreement.reference}</p>
        {contract.documents[0] && <a className="text-sm text-brand-ink hover:underline" target="_blank" rel="noreferrer" href={`/api/documents/${contract.documents[0].id}/download?inline=1`}>Read the agreement</a>}
        <div className="mt-4 flex gap-2">
          <ActionButton action={sandboxSign} fields={{ envelopeId: id, status: "VIEWED" }} size="lg">Mark as viewed</ActionButton>
          <ActionButton action={sandboxSign} fields={{ envelopeId: id, status: "SIGNED" }} variant="default" size="lg">Sign agreement</ActionButton>
        </div>
      </div>
    </main>
  );
}
