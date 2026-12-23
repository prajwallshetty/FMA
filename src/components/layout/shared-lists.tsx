import Link from "next/link";
import { Download, Eye } from "lucide-react";
import { ActionButton, ActionForm, Field } from "@/components/forms/form";
import { EmptyState, LinkButton, Panel } from "@/components/layout/page";
import { DataTable, enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatDateTime, titleCase } from "@/lib/format";
import type { ListParams } from "@/lib/list";
import { can, type Actor } from "@/lib/permissions/actor";
import { deleteDocument, uploadDocument, uploadVersion } from "@/modules/documents/actions";
import { listDocuments } from "@/modules/documents/service";
import { markNotificationRead } from "@/modules/notifications/actions";
import { listNotifications } from "@/modules/notifications/service";
import { DocumentCategory } from "@/generated/prisma/enums";

export async function DocumentsPanel({ actor, params, basePath, linkOptions }: {
  actor: Actor;
  params: ListParams;
  basePath: string;
  linkOptions?: { students: { value: string; label: string }[]; properties: { value: string; label: string }[]; landlords: { value: string; label: string }[] };
}) {
  const { rows, total } = await listDocuments(actor, params);
  const canWrite = can(actor, "documents.write");
  const student = actor.role === "STUDENT";
  return (
    <div className="grid gap-4">
      {canWrite && (
        <Panel title="Upload a document" description="PDF, PNG, JPEG or WebP, up to 4 MB.">
          <ActionForm action={uploadDocument} submit="Upload" reset className="sm:grid-cols-2">
            <Field name="title" label="Title" required />
            <Field
              name="category"
              label="Category"
              required
              options={enumOptions(student ? { STUDENT_ID: "STUDENT_ID", STUDENT_APPLICATION: "STUDENT_APPLICATION" } : DocumentCategory, titleCase)}
            />
            {linkOptions && (
              <>
                <Field name="studentId" label="Student" emptyOption="None" options={linkOptions.students} />
                <Field name="propertyId" label="Property" emptyOption="None" options={linkOptions.properties} />
                <Field name="landlordId" label="Landlord" emptyOption="None" options={linkOptions.landlords} />
              </>
            )}
            <Field name="file" label="File" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required />
          </ActionForm>
        </Panel>
      )}
      <Panel flush>
        <DataTable
          basePath={basePath}
          params={params}
          rows={rows}
          total={total}
          rowKey={(d) => d.id}
          searchPlaceholder="Search documents"
          filters={[{ name: "category", label: "Category", options: enumOptions(DocumentCategory, titleCase) }]}
          emptyTitle="No documents yet"
          columns={[
            { key: "title", label: "Document", render: (d) => <span className="font-medium">{d.title}</span> },
            { key: "category", label: "Category", hideOnMobile: true, render: (d) => titleCase(d.category) },
            { key: "about", label: "Linked to", hideOnMobile: true, render: (d) => d.student?.user.name ?? d.property?.name ?? d.landlord?.contactName ?? "—" },
            { key: "version", label: "Version", align: "right", hideOnMobile: true, render: (d) => `v${d.currentVersion}` },
            { key: "updated", label: "Updated", hideOnMobile: true, render: (d) => formatDate(d.updatedAt) },
            {
              key: "actions",
              label: "",
              align: "right",
              render: (d) => (
                <div className="flex justify-end gap-1">
                  <a aria-label={`Preview ${d.title}`} target="_blank" rel="noreferrer" href={`/api/documents/${d.id}/download?inline=1`} className="rounded p-1.5 text-muted-foreground hover:bg-muted"><Eye className="size-4" /></a>
                  <a aria-label={`Download ${d.title}`} href={`/api/documents/${d.id}/download`} className="rounded p-1.5 text-muted-foreground hover:bg-muted"><Download className="size-4" /></a>
                  {canWrite && !student && (
                    <details className="relative">
                      <summary className="cursor-pointer rounded px-1.5 py-1 text-xs text-brand-ink hover:bg-muted">New version</summary>
                      <div className="absolute right-0 z-10 mt-1 w-64 rounded-2xl border border-border bg-card p-3 text-left shadow-raised">
                        <ActionForm action={uploadVersion} submit="Upload" reset>
                          <input type="hidden" name="id" value={d.id} />
                          <Field name="file" label="File" type="file" required />
                        </ActionForm>
                      </div>
                    </details>
                  )}
                  {canWrite && (!student || d.category === "STUDENT_ID" || d.category === "STUDENT_APPLICATION") && (
                    <ActionButton action={deleteDocument} fields={{ id: d.id }} size="sm" variant="ghost" confirm={{ title: "Delete this document?", description: "It will no longer be available to anyone.", label: "Delete" }}>Delete</ActionButton>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}

export async function NotificationsPanel({ actor, params, basePath }: { actor: Actor; params: ListParams; basePath: string }) {
  const { rows, total } = await listNotifications(actor, params);
  return (
    <Panel flush title="All notifications" actions={rows.some((n) => !n.readAt) ? <ActionButton action={markNotificationRead} size="sm">Mark all as read</ActionButton> : undefined}>
      {rows.length === 0 ? (
        <EmptyState title="You're all caught up" />
      ) : (
        <>
          <ul>
            {rows.map((n) => (
              <li key={n.id} className="flex items-start gap-3 border-b border-border px-4 py-3 last:border-0">
                <span aria-label={n.readAt ? "Read" : "Unread"} className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-brand"}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-primary">{n.link ? <Link href={n.link} className="hover:underline">{n.title}</Link> : n.title}</p>
                  <p className="whitespace-pre-line text-sm text-muted-foreground">{n.body}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</p>
                </div>
                {!n.readAt && <ActionButton action={markNotificationRead} fields={{ id: n.id }} size="sm" variant="ghost">Mark read</ActionButton>}
              </li>
            ))}
          </ul>
          {total > params.pageSize && (
            <div className="border-t border-border px-4 py-2.5">
              <LinkButton variant="outline" href={`${basePath}?page=${params.page + 1}`}>Older</LinkButton>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

export function PhotoGrid({ photos, kind }: { photos: { id: string; label: string }[]; kind: "cleaning" | "maintenance" | "property" }) {
  if (photos.length === 0) return <p className="text-sm text-muted-foreground">No photographs yet.</p>;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {photos.map((p) => (
        <a key={p.id} href={`/api/photos/${kind}/${p.id}`} target="_blank" rel="noreferrer" className="group relative block aspect-[4/3] overflow-hidden rounded-xl bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived URLs cannot go through the image optimizer */}
          <img src={`/api/photos/${kind}/${p.id}`} alt={p.label} className="h-full w-full object-cover" loading="lazy" />
          <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{p.label}</span>
        </a>
      ))}
    </div>
  );
}

export function Timeline({ events }: { events: { id: string; message: string; createdAt: Date; isInternal?: boolean; actor?: { name: string } | null }[] }) {
  return (
    <ol className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className="border-l-2 border-border pl-3">
          <p className="text-sm">{e.message} {e.isInternal && <StatusBadge status="NEUTRAL" label="Internal" tone="neutral" />}</p>
          <p className="text-xs text-muted-foreground">{e.actor?.name ?? "System"} · {formatDateTime(e.createdAt)}</p>
        </li>
      ))}
    </ol>
  );
}

export function PropertyMap({ name, address }: { name: string; address: string }) {
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY;
  const query = encodeURIComponent(`${name}, ${address}`);
  return (
    <div className="space-y-2">
      {key && <iframe title={`Map of ${name}`} className="h-56 w-full rounded-xl border border-border" loading="lazy" referrerPolicy="no-referrer-when-downgrade" src={`https://www.google.com/maps/embed/v1/place?key=${key}&q=${query}`} />}
      <p className="text-sm">{address}</p>
      <a className="text-sm text-brand-ink hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${query}`}>Get directions in Google Maps</a>
    </div>
  );
}
