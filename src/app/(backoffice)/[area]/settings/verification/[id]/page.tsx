import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, Field } from "@/components/forms/form";
import { EmptyState, Facts, PageHeader, Panel } from "@/components/layout/page";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { backOffice, type RecordProps } from "@/lib/backoffice";
import { formatDateTime, titleCase } from "@/lib/format";
import { load } from "@/lib/load";
import { recordResult } from "@/modules/verification/actions";
import { moduleName } from "@/modules/verification/catalogue";
import { environmentName } from "@/modules/verification/checks";
import { METHOD_LABEL } from "@/modules/verification/labels";
import { verificationCase } from "@/modules/verification/service";
import { VerificationStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Test case" };

export default async function VerificationCasePage({ params }: RecordProps) {
  const { actor, base } = await backOffice(params);
  if (actor.role !== "ADMIN") notFound();
  const { id } = await params;
  const t = await load(verificationCase(actor, id));
  const latest = t.history[0];
  return (
    <>
      <PageHeader title={t.name} description={t.objective} crumbs={[{ label: "System verification", href: `${base}/settings/verification` }, { label: t.id }]} actions={<StatusBadge status={t.status} />} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Test">
          <Facts
            items={[
              ["Test ID", t.id],
              ["Module", moduleName(t.module)],
              ["Critical", t.critical ? "Yes" : "No"],
              ["Workflow", t.workflow ? `TEST ${t.workflow}` : null],
              ["Preconditions", t.preconditions],
              ["How it is proved", [t.tests.length ? `${t.tests.length} automated ${t.tests.length === 1 ? "test" : "tests"}` : "", t.check ? "a live check" : ""].filter(Boolean).join(" and ") || "By hand only"],
            ]}
          />
          <h3 className="mt-5 text-sm font-semibold text-primary">Steps</h3>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">{t.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          <h3 className="mt-4 text-sm font-semibold text-primary">Expected result</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t.expected}</p>
          {t.tests.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-brand-ink">Automated tests</summary>
              <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">{t.tests.map((key) => <li key={key} className="break-words"><span className="font-medium text-primary">{key.split("::")[0]}</span> {key.split("::")[1]}</li>)}</ul>
            </details>
          )}
        </Panel>

        <Panel title="Record a manual result" description="Saved as manually verified, with your name and the time.">
          <ActionForm action={recordResult} submit="Save result" reset className="sm:grid-cols-2">
            <input type="hidden" name="testId" value={t.id} />
            <Field name="status" label="Status" emptyOption="Choose" options={enumOptions(VerificationStatus, titleCase)} required />
            <Field name="environment" label="Environment" defaultValue={environmentName()} required />
            <Field name="actual" label="Actual result" rows={3} required className="sm:col-span-2" hint="What you did and what happened." />
            <Field name="failure" label="What went wrong" rows={2} className="sm:col-span-2" hint="Needed for a failed test." />
            <Field name="evidence" label="Evidence" hint="A note or link. A pass needs a note, link or file." />
            <Field name="linkedBug" label="Linked bug" hint="Ticket number or link." />
            <Field name="file" label="Evidence file" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="sm:col-span-2" />
          </ActionForm>
        </Panel>

        <Panel title="Latest result" className="lg:col-span-2">
          {!latest ? <EmptyState title="Not tested" description="No result has been recorded for this test." /> : (
            <Facts
              items={[
                ["Status", <StatusBadge key="s" status={latest.status} />],
                ["Method", METHOD_LABEL[latest.method]],
                ["Date", formatDateTime(latest.executedAt)],
                ["Environment", latest.environment],
                ["Version", latest.commit?.slice(0, 7)],
                ["Recorded by", latest.recordedBy],
                ["Actual result", latest.actual],
                ["Failure", latest.failure && <span key="f" className="whitespace-pre-wrap break-words">{latest.failure}</span>],
                ["Evidence", latest.evidenceKey ? <a key="e" className="text-brand-ink hover:underline" href={`/api/photos/verification/${latest.id}`}>{latest.evidence ?? "Open file"}</a> : latest.evidence],
                ["Linked bug", latest.linkedBug],
                ["Retest", t.retest],
              ]}
            />
          )}
        </Panel>

        {t.history.length > 1 && (
          <Panel title="Earlier results" flush className="lg:col-span-2">
            <ul>
              {t.history.slice(1).map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-border px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="text-sm text-primary">{formatDateTime(r.executedAt)} · {METHOD_LABEL[r.method]} on {r.environment}</p>
                    <p className="mt-0.5 line-clamp-2 text-xs break-words text-muted-foreground">{r.failure ?? r.actual} · {r.recordedBy}</p>
                  </div>
                  <StatusBadge status={r.status} />
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
