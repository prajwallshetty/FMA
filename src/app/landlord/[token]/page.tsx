import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble, Building2, ChevronRight, CreditCard, FileSignature, Wallet } from "lucide-react";
import { EmptyState, Kpi, KpiGrid, Panel } from "@/components/layout/page";
import { AgreementCard, canSign } from "@/components/portal/agreement-card";
import { PortalShell, PortalUnavailable } from "@/components/portal/shell";
import { RecordTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate, formatDateTime, formatMoney, titleCase } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { inspectAccessToken } from "@/modules/access/service";
import { signLandlordAgreement } from "@/modules/portal/actions";
import { landlordPortalData } from "@/modules/reports/service";
import { AccessSubjectType } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Landlord Portal" };

const TABS = ["properties", "finance", "agreements", "maintenance", "documents"];

export default async function LandlordPortalPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ token }, { tab }] = await Promise.all([params, searchParams]);
  const check = await inspectAccessToken(token, AccessSubjectType.LANDLORD);
  if (check.state !== "valid" || !check.record.landlord) {
    return <PortalUnavailable state={check.state === "valid" ? "invalid" : check.state} />;
  }

  const landlord = check.record.landlord;
  const [settings, data] = await Promise.all([getSettings(), landlordPortalData(landlord.id)]);
  const toSign = data.contracts.filter((c) => canSign(c, "LANDLORD"));

  return (
    <PortalShell organization={settings.organizationName} title={landlord.companyName ?? landlord.contactName}>
        {toSign.length > 0 && (
          <Link href={`/landlord/${token}?tab=agreements`} className="bg-brand-gradient mb-4 flex items-center gap-3 rounded-2xl px-4 py-3.5 text-white shadow-coral">
            <FileSignature className="size-6 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-semibold">{toSign.length === 1 ? "An agreement needs your signature" : `${toSign.length} agreements need your signature`}</span>
              <span className="block truncate">{toSign[0].title}</span>
            </span>
            <ChevronRight className="size-5 shrink-0" aria-hidden />
          </Link>
        )}
        <KpiGrid>
          <Kpi icon={Building2} tone="navy" label="Your properties" value={data.properties.length} />
          <Kpi icon={BedDouble} label="Occupancy" value={`${data.occupancy}%`} hint={`${data.occupiedBeds} of ${data.totalBeds} beds occupied`} />
          <Kpi icon={Wallet} tone="success" label="Rent collected" value={formatMoney(data.collected, data.currency)} />
          <Kpi icon={CreditCard} label="Outstanding rent" value={formatMoney(data.outstanding, data.currency)} tone={data.outstanding > 0 ? "warning" : undefined} />
        </KpiGrid>

        <Tabs key={tab} defaultValue={TABS.includes(tab ?? "") ? tab : "properties"} className="gap-4">
          <TabsList>
            <TabsTrigger value="properties">Properties</TabsTrigger>
            <TabsTrigger value="finance">Rent</TabsTrigger>
            <TabsTrigger value="agreements">Agreements</TabsTrigger>
            <TabsTrigger value="maintenance">Maintenance</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
          </TabsList>

          {/* 1. Assigned Properties, Occupancy & Permitted Student Info */}
          <TabsContent value="properties" className="grid gap-4">
            {data.properties.length === 0 ? (
              <Panel><EmptyState title="No properties assigned" /></Panel>
            ) : (
              data.properties.map((p) => (
                <Panel key={p.id} flush title={p.name} description={`${p.addressLine1}, ${p.postcode} ${p.city} · ${titleCase(p.type)}`}>
                  <div>
                    {p.rooms.length === 0 ? (
                      <EmptyState title="No rooms set up yet" />
                    ) : (
                      <RecordTable
                        rows={p.rooms}
                        rowKey={(room) => room.id}
                        columns={[
                          { key: "room", label: "Room", render: (room) => <span className="font-medium text-primary">Room {room.roomNumber}</span> },
                          { key: "type", label: "Type", render: (room) => titleCase(room.type) },
                          { key: "status", label: "Status", render: (room) => <StatusBadge status={room.status} /> },
                          { key: "rent", label: "Monthly rent", align: "right", render: (room) => formatMoney(room.monthlyRent, data.currency) },
                          { key: "beds", label: "", render: (room) => (
                            <span className="flex flex-wrap gap-1.5">
                              {room.beds.map((bed) => {
                                const occ = bed.allocations[0];
                                return (
                                  <span key={bed.id} className="rounded-full bg-muted px-2.5 py-1 text-xs whitespace-normal">
                                    <strong>{bed.label}:</strong> {occ ? `${occ.student.name}${occ.student.institution ? ` (${occ.student.institution})` : ""}` : "Vacant"}
                                  </span>
                                );
                              })}
                            </span>
                          ) },
                        ]}
                      />
                    )}
                  </div>
                </Panel>
              ))
            )}
          </TabsContent>

          {/* 2. Rental Information */}
          <TabsContent value="finance" className="grid gap-4 lg:grid-cols-2">
            <Panel title="Recent rent payments" flush>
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

            <Panel title="Recent invoices" flush>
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
              data.contracts.map((c) => <AgreementCard key={c.id} contract={c} party="LANDLORD" token={token} name={landlord.contactName} email={landlord.email} action={signLandlordAgreement} />)
            )}
          </TabsContent>

          {/* 4. Maintenance Requests */}
          <TabsContent value="maintenance">
            <Panel title="Maintenance requests" flush>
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
            <Panel title="Documents" flush>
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
    </PortalShell>
  );
}
