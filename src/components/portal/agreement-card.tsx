import type { ReactNode } from "react";
import { CheckCircle2, Clock, Download, FileText } from "lucide-react";
import { cn } from "cn";
import { ActionForm, ConsentField, Field } from "@/components/forms/form";
import { Panel } from "@/components/layout/page";
import { PortalVerificationButton } from "@/components/portal/verification-button";
import { declineAgreement } from "@/modules/portal/actions";
import { SignaturePad } from "@/components/portal/signature-pad";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import type { FormAction } from "@/lib/forms/state";
import { formatDateTime, titleCase } from "@/lib/format";

type Party = "STUDENT" | "LANDLORD";
type AgreementContract = {
  id: string;
  title: string;
  reference: string | null;
  status: string;
  expiresAt: Date | null;
  agreement: { reference: string } | null;
  documents: { id: string }[];
  signatures: { id: string; signerType: string; signerName: string; status: string; signedAt: Date | null; declinedAt: Date | null }[];
};

export const canSign = (contract: Pick<AgreementContract, "status" | "signatures">, party: Party) =>
  ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(contract.status) && contract.signatures.some((s) => s.signerType === party && s.status === "PENDING");

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground" aria-hidden>{n}</span>
      <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
        <p className="font-semibold text-primary">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** One agreement in a portal: its file, who has signed, and the signing steps when it is this person's turn. */
export function AgreementCard({ contract, party, token, name, email, action }: { contract: AgreementContract; party: Party; token: string; name: string; email: string; action: FormAction }) {
  const file = contract.documents[0];
  const href = file && `/api/portal/${party.toLowerCase()}/${token}/documents/${file.id}/download`;
  const signing = canSign(contract, party);
  const final = contract.status === "SIGNED";
  return (
    <Panel title={contract.title} description={`Reference ${contract.reference ?? contract.agreement?.reference ?? contract.id.slice(-8).toUpperCase()}`} actions={<StatusBadge status={contract.status} />}>
      <ul className="grid gap-2 sm:grid-cols-2">
        {contract.signatures.map((s) => (
          <li key={s.id} className="flex items-center gap-3 rounded-xl bg-muted px-3.5 py-2.5 text-sm">
            {s.status === "SIGNED" ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden /> : <Clock className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
            <span className="min-w-0">
              <span className="block truncate font-medium text-primary">{s.signerName} ({titleCase(s.signerType)})</span>
              <span className="block text-xs text-muted-foreground">{s.status === "SIGNED" ? `Signed ${formatDateTime(s.signedAt)}` : s.status === "DECLINED" ? (s.declinedAt ? `Declined ${formatDateTime(s.declinedAt)}` : "Not signed") : s.signerType === party && signing ? "Waiting for you" : "Not signed yet"}</span>
            </span>
          </li>
        ))}
      </ul>

      {href && !signing && (
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={`${href}?inline=1`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "lg" })}><FileText className="size-4" aria-hidden />View PDF</a>
          <a href={href} className={buttonVariants({ variant: final ? "default" : "outline", size: "lg" })}><Download className="size-4" aria-hidden />{final ? "Download signed PDF" : "Download PDF"}</a>
        </div>
      )}

      {signing && (
        <div className="mt-4 rounded-2xl border border-brand/30 bg-brand-soft/40 p-4 text-sm sm:p-5">
          <ol className="space-y-6">
            <Step n={1} title="Read the agreement">
              {href && <a href={`${href}?inline=1`} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "bg-card")}><FileText className="size-4" aria-hidden />Open the agreement PDF</a>}
              {contract.expiresAt && <p className="text-xs text-muted-foreground">Please sign by {formatDateTime(contract.expiresAt)}.</p>}
            </Step>
            <Step n={2} title="Get your code">
              <p className="text-muted-foreground">We send a 6-digit code to {email} to confirm it is you.</p>
              <PortalVerificationButton token={token} subjectType={party} purpose={`SIGN_${contract.id}`} />
            </Step>
            <Step n={3} title="Sign">
              <ActionForm action={action} submit="Sign agreement">
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="contractId" value={contract.id} />
                <Field name="verificationCode" label="6-digit code" placeholder="123456" inputMode="numeric" autoComplete="one-time-code" required className="max-w-48" />
                <Field name="signatureText" label="Your full legal name" defaultValue={name} autoComplete="name" required hint="Your typed name is your electronic signature." />
                <SignaturePad name="signatureImage" />
                <ConsentField name="agreeTerms" label="I have read this agreement and I agree to its terms." required />
              </ActionForm>
            </Step>
          </ol>
          <details className="mt-5 border-t border-border pt-3">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-muted-foreground">I do not want to sign this agreement</summary>
            <p className="mb-3 text-muted-foreground">Declining withdraws the agreement for everyone. Get your code in step 2 first.</p>
            <ActionForm action={declineAgreement} submit="Decline agreement">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="party" value={party} />
              <input type="hidden" name="contractId" value={contract.id} />
              <Field name="verificationCode" label="6-digit code to decline" inputMode="numeric" autoComplete="one-time-code" required className="max-w-48" />
              <Field name="reason" label="Reason (optional)" rows={3} />
              <ConsentField name="confirmDecline" label="I will not sign this agreement." required />
            </ActionForm>
          </details>
        </div>
      )}
    </Panel>
  );
}
