import type { Prisma } from "@/generated/prisma/client";

type Item = { item: string; condition?: string; quantity?: number; notes?: string };

/** The recorded inventory and photos of an inspection, so the student sees exactly what they are asked to confirm. */
export function InspectionDetails({ title, items, photos, token }: { title: string; items: Prisma.JsonValue; photos: { id: string; caption: string | null }[]; token: string }) {
  const rows = (Array.isArray(items) ? items : []) as unknown as Item[];
  if (rows.length === 0 && photos.length === 0) return null;
  return (
    <div className="space-y-3 text-sm">
      {rows.length > 0 && (
        <div>
          <p className="mb-1.5 font-semibold text-primary">{title}</p>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {rows.map((row, i) => (
              <li key={i} className="flex items-start justify-between gap-3 px-3.5 py-2">
                <span className="min-w-0"><span className="block text-foreground">{row.quantity && row.quantity !== 1 ? `${row.quantity} × ` : ""}{row.item}</span>{row.notes && <span className="block text-xs text-muted-foreground">{row.notes}</span>}</span>
                <span className="shrink-0 text-muted-foreground">{row.condition}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((photo, i) => (
            <li key={photo.id}>
              <a href={`/api/portal/student/${token}/photos/inspection/${photo.id}`} target="_blank" rel="noreferrer">
                {/* Private photo behind a short-lived signed address, so it cannot go through the image optimizer. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/portal/student/${token}/photos/inspection/${photo.id}`} alt={`${photo.caption ?? "Inspection photo"} ${i + 1}`} loading="lazy" className="aspect-square w-full rounded-xl border border-border object-cover" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
