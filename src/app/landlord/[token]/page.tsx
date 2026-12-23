import type { Metadata } from "next";
import { ShieldAlert } from "lucide-react";
import { ActionForm, ConsentField, Field } from "@/components/forms/form";
import { EmptyState, Facts, Kpi, KpiGrid, Panel } from "@/components/layout/page";
import { PortalVerificationButton } from "@/components/layout/portal-verification-box";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate, formatDateTime, formatMoney, titleCase } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { inspectAccessToken } from "@/modules/access/service";
import { signLandlordAgreement } from "@/modules/portal/actions";
import { landlordPortalData } from "@/modules/reports/service";
import { AccessSubjectType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Landlord Portal" };

function InvalidPortal({ state }: { state: "invalid" | "expired" | "revoked" }) {
  const msg =
    state === "revoked"
      ? "This landlord access link has been revoked."
      : state === "expired"
        ? "This landlord access link has expired. Please ask Find Me Accommodation for a fresh link."
        : "This landlord access link is not valid.";
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <Panel className="max-w-md text-center">
        <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-full bg-danger-soft text-destructive">
          <ShieldAlert className="size-5" />
        </div>
        <h1 className="text-lg font-bold text-primary">Link Unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">{msg}</p>
      </Panel>
    </main>
  );
}

export default async function LandlordPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const check = await inspectAccessToken(token, AccessSubjectType.LANDLORD);
  if (check.state !== "valid" || !check.record.landlord) {
    return <InvalidPortal state={check.state === "valid" ? "invalid" : check.state} />;
  }

  const landlord = check.record.landlord;
  const [settings, data] = await Promise.all([getSettings(), landlordPortalData(landlord.id)]);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/fma-logo.svg" alt={settings.organizationName} className="size-9 rounded-lg" />
            <div>
              <p className="text-sm font-bold text-primary">{settings.organizationName}</p>
              <p className="text-xs text-muted-foreground">Landlord Portal · {landlord.companyName ?? landlord.contactName}</p>
            </div>
          </div>
          <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-primary">
            {data.properties.length} Assigned {data.properties.length === 1 ? "Property" : "Properties"}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <KpiGrid>
          <Kpi label="Assigned Properties" value={data.properties.length} />
          <Kpi label="Room Occupancy" value={`${data.occupancy}%`} hint={`${data.occupiedBeds} of ${data.totalBeds} beds occupied`} />
          <Kpi label="Rent Collected" value={formatMoney(data.collected, data.currency)} />
          <Kpi label="Outstanding Rent" value={formatMoney(data.outstanding, data.currency)} tone={data.outstanding > 0 ? "warning" : undefined} />
        </KpiGrid>

        <Tabs defaultValue="properties" className="space-y-4">
          <TabsList className="flex h-auto flex-wrap gap-1 border border-border bg-card p-1.5 rounded-xl">
            <TabsTrigger value="properties">Properties & Occupancy</TabsTrigger>
            <TabsTrigger value="finance">Rental Information</TabsTrigger>
            <TabsTrigger value="agreements">Agreements & Sign ({data.contracts.length})</TabsTrigger>
            <TabsTrigger value="maintenance">Maintenance ({data.maintenance.length})</TabsTrigger>
            <TabsTrigger value="documents">Documents ({data.documents.length})</TabsTrigger>
          </TabsList>

          {/* 1. Assigned Properties, Occupancy & Permitted Student Info */}
          <TabsContent value="properties" className="grid gap-4">
            {data.properties.length === 0 ? (
              <Panel><EmptyState title="No properties assigned" /></Panel>
            ) : (
              data.properties.map((p) => (
                <Panel key={p.id} title={p.name} description={`${p.addressLine1}, ${p.postcode} ${p.city} · ${titleCase(p.type)}`}>
                  <div className="space-y-3">
                    {p.rooms.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No rooms configured yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                              <th className="px-3 py-2">Room</th>
                              <th className="px-3 py-2">Type</th>
                              <th className="px-3 py-2">Status</th>
                              <th className="px-3 py-2 text-right">Monthly Rent</th>
                              <th className="px-3 py-2">Beds & Occupants (Permitted Info)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {p.rooms.map((room) => (
                              <tr key={room.id} className="border-b border-border last:border-0">
                                <td className="px-3 py-2 font-medium text-primary">Room {room.roomNumber}</td>
                                <td className="px-3 py-2">{titleCase(room.type)}</td>
                                <td className="px-3 py-2"><StatusBadge status={room.status} /></td>
                                <td className="tabular px-3 py-2 text-right">{formatMoney(room.monthlyRent, data.currency)}</td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-wrap gap-1.5">
                                    {room.beds.map((bed) => {
                                      const occ = bed.allocations[0];
                                      return (
                                        <span key={bed.id} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs">
                                          <strong>{bed.label}:</strong>{" "}
                                          {occ ? `${occ.student.name}${occ.student.institution ? ` (${occ.student.institution})` : ""}` : "Vacant"}
                                        </span>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </Panel>
              ))
            )}
          </TabsContent>

          {/* 2. Rental Information */}
          <TabsContent value="finance" className="grid gap-4 lg:grid-cols-2">
            <Panel title="Recent Rent Payments" flush>
              {data.payments.length === 0 ? (
                <EmptyState title="No payments recorded yet" />
              ) : (
                <ul>
                  {data.payments.map((pay) => (
                    <li key={pay.id} className="flex items-center justify-between border-b border-border px-4 py-2.5 text-sm last:border-0">
                      <span>
                        <span className="font-medium text-primary">{pay.invoice.property.name}</span> · {pay.invoice.number}
                        <span className="block text-xs text-muted-foreground">{formatDate(pay.paidAt)}</span>
                      </span>
                      <span className="tabular font-semibold text-success">{formatMoney(pay.amount, pay.currency)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Invoices Summary" flush>
              {data.invoices.length === 0 ? (
                <EmptyState title="No invoices yet" />
              ) : (
                <ul>
                  {data.invoices.map((inv) => (
                    <li key={inv.id} className="flex items-center justify-between border-b border-border px-4 py-2.5 text-sm last:border-0">
                      <span>
                        <span className="font-medium text-primary">{inv.number}</span> · {inv.property.name}
                        <span className="block text-xs text-muted-foreground">Due {formatDate(inv.dueDate)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="tabular">{formatMoney(inv.amount, inv.currency)}</span>
                        <StatusBadge status={inv.status} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>

          {/* 3. Agreements & Landlord E-Signing */}
          <TabsContent value="agreements" className="grid gap-4">
            {data.contracts.length === 0 ? (
              <Panel><EmptyState title="No agreements yet" /></Panel>
            ) : (
              data.contracts.map((c) => {
                const isLandlordAgreement = c.landlordId === landlord.id;
                const canSign = isLandlordAgreement && ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(c.status);
                const doc = c.documents[0];
                return (
                  <Panel
                    key={c.id}
                    title={c.title}
                    description={`Reference: ${c.reference ?? c.agreement?.reference ?? c.id.slice(-8).toUpperCase()} · ${c.property?.name ?? c.agreement?.property.name ?? ""}`}
                    actions={<StatusBadge status={c.status} />}
                  >
                    {doc && (isLandlordAgreement || doc.category === "LANDLORD_AGREEMENT") && (
                      <div className="mb-4 flex gap-4 text-sm">
                        <a href={`/api/portal/landlord/${token}/documents/${doc.id}/download?inline=1`} target="_blank" rel="noreferrer" className="font-medium text-brand-ink hover:underline">
                          View PDF
                        </a>
                        <a href={`/api/portal/landlord/${token}/documents/${doc.id}/download`} className="font-medium text-primary hover:underline">
                          Download PDF
                        </a>
                      </div>
                    )}
                    {canSign ? (
                      <div className="space-y-3 rounded-xl border border-brand/25 bg-secondary/20 p-4">
                        <p className="text-sm font-semibold text-primary">Electronic Signature Verification Required</p>
                        <PortalVerificationButton token={token} subjectType={AccessSubjectType.LANDLORD} purpose={`SIGN_${c.id}`} />
                        <ActionForm action={signLandlordAgreement} submit="Verify & Sign Agreement" className="sm:grid-cols-2">
                          <input type="hidden" name="token" value={token} />
                          <input type="hidden" name="contractId" value={c.id} />
                          <Field name="verificationCode" label="6-digit verification code" placeholder="123456" required />
                          <Field name="signatureText" label="Full name (electronic signature)" defaultValue={landlord.contactName} required />
                          <ConsentField name="agreeTerms" label="I agree to the terms of this landlord agreement." required />
                        </ActionForm>
                      </div>
                    ) : (
                      <Facts
                        items={[
                          ["Type", titleCase(c.type)],
                          ["Status", <StatusBadge key="st" status={c.status} />],
                          ["Sent", formatDateTime(c.sentAt)],
                          ["Signed", formatDateTime(c.signedAt)],
                        ]}
                      />
                    )}
                  </Panel>
                );
              })
            )}
          </TabsContent>

          {/* 4. Maintenance Requests */}
          <TabsContent value="maintenance">
            <Panel title="Property Maintenance Requests" flush>
              {data.maintenance.length === 0 ? (
                <EmptyState title="No maintenance requests" />
              ) : (
                <ul className="divide-y divide-border">
                  {data.maintenance.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                      <div>
                        <p className="font-semibold text-primary">{m.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {m.property.name}{m.room ? `, Room ${m.room.roomNumber}` : ""} · {titleCase(m.category)} · {formatDateTime(m.createdAt)}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <StatusBadge status={m.priority} />
                        <StatusBadge status={m.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>

          {/* 5. Documents */}
          <TabsContent value="documents">
            <Panel title="Property & Landlord Documents" flush>
              {data.documents.length === 0 ? (
                <EmptyState title="No documents shared yet" />
              ) : (
                <ul>
                  {data.documents.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
                      <div>
                        <p className="font-medium text-primary">{d.title}</p>
                        <p className="text-xs text-muted-foreground">{titleCase(d.category)} · v{d.currentVersion}</p>
                      </div>
                      <a href={`/api/portal/landlord/${token}/documents/${d.id}/download`} className="text-brand-ink hover:underline">
                        Download
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
