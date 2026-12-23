import type { Metadata } from "next";
import { ShieldAlert } from "lucide-react";
import { ActionButton, ActionForm, CheckField, ConsentField, Field } from "@/components/forms/form";
import { EmptyState, Facts, Kpi, KpiGrid, Panel } from "@/components/layout/page";
import { PortalVerificationButton } from "@/components/layout/portal-verification-box";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate, formatDateTime, formatMoney, isoDate, titleCase } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { inspectAccessToken } from "@/modules/access/service";
import { currentAllocation } from "@/modules/allocations/service";
import { studentCleaningTasks } from "@/modules/cleaning/service";
import { studentContracts } from "@/modules/contracts/service";
import { studentPortalMaintenanceList } from "@/modules/maintenance/service";
import { portalNotifications } from "@/modules/notifications/service";
import {
  acknowledgePortalCheckIn,
  completePortalCleaning,
  signStudentAgreement,
  submitPortalMaintenance,
  togglePortalCleaningChecklist,
  updateStudentPortalProfile,
  uploadPortalCleaningPhoto,
} from "@/modules/portal/actions";
import { studentPortalFinancials } from "@/modules/rent/service";
import { outstanding } from "@/modules/rent/status";
import { db } from "@/lib/database/client";
import { AccessSubjectType, MaintenanceCategory, MaintenancePriority } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Student Portal" };

function InvalidPortal({ state }: { state: "invalid" | "expired" | "revoked" }) {
  const msg =
    state === "revoked"
      ? "This student access link has been revoked by your accommodation manager."
      : state === "expired"
        ? "This student access link has expired. Please request a fresh link from your accommodation manager."
        : "This student access link is not valid.";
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

export default async function StudentPortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const check = await inspectAccessToken(token, AccessSubjectType.STUDENT);
  if (check.state !== "valid" || !check.record.student) {
    return <InvalidPortal state={check.state === "valid" ? "invalid" : check.state} />;
  }

  const student = check.record.student;
  const [settings, allocation, financials, contracts, cleaningTasks, maintenance, notices, documents] = await Promise.all([
    getSettings(),
    currentAllocation(student.id),
    studentPortalFinancials(student.id),
    studentContracts(student.id),
    studentCleaningTasks(student.id),
    studentPortalMaintenanceList(student.id),
    portalNotifications({ studentId: student.id }),
    db.document.findMany({ where: { studentId: student.id, deletedAt: null }, orderBy: { updatedAt: "desc" } }),
  ]);

  const room = allocation?.bed.room;
  const openCleaning = cleaningTasks.filter((t) => t.status !== "VERIFIED").length;
  const pendingContracts = contracts.filter((c) => ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(c.status));

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/fma-logo.svg" alt={settings.organizationName} className="size-9 rounded-lg" />
            <div>
              <p className="text-sm font-bold text-primary">{settings.organizationName}</p>
              <p className="text-xs text-muted-foreground">Personal Student Portal · {student.name}</p>
            </div>
          </div>
          <StatusBadge status={student.status} />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <KpiGrid>
          <Kpi
            label="Monthly Rent"
            value={allocation?.agreement ? formatMoney(allocation.agreement.monthlyRent, allocation.agreement.currency) : "—"}
            hint={room ? `${room.property.name} · Room ${room.roomNumber}` : "No active allocation"}
          />
          <Kpi
            label="Next Payment Due"
            value={financials.next ? formatDate(financials.next.dueDate) : "All clear"}
            hint={financials.next ? formatMoney(outstanding(financials.next), financials.next.currency) : undefined}
          />
          <Kpi
            label="Outstanding Balance"
            value={formatMoney(financials.outstanding, settings.currency)}
            tone={financials.outstanding > 0 ? "warning" : undefined}
          />
          <Kpi
            label="Action Items"
            value={`${pendingContracts.length} Agreements · ${openCleaning} Cleaning`}
            tone={pendingContracts.length > 0 ? "warning" : undefined}
          />
        </KpiGrid>

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="flex h-auto flex-wrap gap-1 bg-card p-1.5 border border-border rounded-xl">
            <TabsTrigger value="overview">Accommodation & Check-in</TabsTrigger>
            <TabsTrigger value="rent">Rent & Payments</TabsTrigger>
            <TabsTrigger value="agreements">Agreements & Sign ({contracts.length})</TabsTrigger>
            <TabsTrigger value="cleaning">Cleaning ({cleaningTasks.length})</TabsTrigger>
            <TabsTrigger value="maintenance">Maintenance ({maintenance.length})</TabsTrigger>
            <TabsTrigger value="profile">Personal Info</TabsTrigger>
          </TabsList>

          {/* 1. Overview & Check-in / Check-out */}
          <TabsContent value="overview" className="grid gap-4 lg:grid-cols-2">
            <Panel title="Assigned Accommodation">
              {room && allocation ? (
                <Facts
                  items={[
                    ["Property", room.property.name],
                    ["Address", `${room.property.addressLine1}, ${room.property.postcode} ${room.property.city}`],
                    ["Room & Bed", `Room ${room.roomNumber} (${titleCase(room.type)}), ${allocation.bed.label}`],
                    ["Stay Term", `${formatDate(allocation.startDate)} to ${formatDate(allocation.endDate)}`],
                    ["Allocation Status", <StatusBadge key="st" status={allocation.status} />],
                    ["Facilities", room.property.amenities.join(", ")],
                  ]}
                />
              ) : (
                <EmptyState title="No room assigned yet" description="Once your room is allocated, your property and room details will appear here." />
              )}
            </Panel>

            <Panel title="Check-in & Check-out Information">
              {allocation?.checkIn ? (
                <div className="space-y-4">
                  <Facts
                    items={[
                      ["Check-in Date", formatDate(allocation.checkIn.checkInDate)],
                      ["Room Condition", allocation.checkIn.roomCondition],
                      ["Deposit Confirmed", allocation.checkIn.depositConfirmed ? "Yes" : "Pending"],
                      ["Acknowledgement", allocation.checkIn.acknowledgedByStudent ? `Acknowledged ${formatDateTime(allocation.checkIn.acknowledgedAt)}` : "Pending your acknowledgement"],
                    ]}
                  />
                  {!allocation.checkIn.acknowledgedByStudent && (
                    <ActionForm action={acknowledgePortalCheckIn} submit="Acknowledge Check-in & Inventory">
                      <input type="hidden" name="token" value={token} />
                      <input type="hidden" name="checkInId" value={allocation.checkIn.id} />
                      <Field name="note" label="Optional note" placeholder="Everything looks good" />
                    </ActionForm>
                  )}
                  {allocation.checkOut && (
                    <div className="rounded-lg border border-border bg-muted p-3 text-sm">
                      <p className="font-semibold text-primary">Check-out Recorded ({formatDate(allocation.checkOut.checkOutDate)})</p>
                      <p className="mt-1 text-muted-foreground">Inspection: {allocation.checkOut.roomInspection}</p>
                      <p className="mt-1 text-muted-foreground">
                        Deductions: {formatMoney(allocation.checkOut.depositDeductions, settings.currency)} · Refund: {formatMoney(allocation.checkOut.refundAmount, settings.currency)}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <EmptyState title="Check-in not recorded yet" description="Check-in inspection details and inventory will appear here once completed." />
              )}
            </Panel>

            <Panel title="Documents" flush>
              {documents.length === 0 ? (
                <EmptyState title="No documents yet" />
              ) : (
                <ul>
                  {documents.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
                      <span className="font-medium text-primary">{d.title}</span>
                      <a href={`/api/portal/student/${token}/documents/${d.id}/download`} className="text-brand-ink hover:underline">
                        Download
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Recent Updates" flush>
              {notices.length === 0 ? (
                <EmptyState title="No notifications yet" />
              ) : (
                <ul>
                  {notices.map((n) => (
                    <li key={n.id} className="border-b border-border px-4 py-2.5 last:border-0">
                      <p className="text-sm font-medium text-primary">{n.title}</p>
                      <p className="text-xs text-muted-foreground">{n.body}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{formatDateTime(n.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>

          {/* 2. Rent, Deposits & Payment History */}
          <TabsContent value="rent" className="grid gap-4">
            <Panel title="Invoices & Due Dates" flush>
              {financials.invoices.length === 0 ? (
                <EmptyState title="No invoices issued yet" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                        <th className="px-4 py-2.5">Invoice</th>
                        <th className="px-4 py-2.5">Period</th>
                        <th className="px-4 py-2.5">Due Date</th>
                        <th className="px-4 py-2.5 text-right">Amount</th>
                        <th className="px-4 py-2.5 text-right">Outstanding</th>
                        <th className="px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financials.invoices.map((inv) => (
                        <tr key={inv.id} className="border-b border-border last:border-0">
                          <td className="px-4 py-2.5 font-medium text-primary">{inv.number}</td>
                          <td className="px-4 py-2.5">{inv.description}</td>
                          <td className="px-4 py-2.5">{formatDate(inv.dueDate)}</td>
                          <td className="tabular px-4 py-2.5 text-right">{formatMoney(inv.amount, inv.currency)}</td>
                          <td className="tabular px-4 py-2.5 text-right font-medium">{formatMoney(outstanding(inv), inv.currency)}</td>
                          <td className="px-4 py-2.5"><StatusBadge status={inv.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Payment History & Receipts" flush>
                {financials.payments.length === 0 ? (
                  <EmptyState title="No payments recorded yet" />
                ) : (
                  <ul>
                    {financials.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
                        <span>
                          <span className="font-medium text-primary">{p.receiptNumber}</span> · {formatDate(p.paidAt)}
                        </span>
                        <span className="flex items-center gap-3">
                          <span className="tabular font-medium">{formatMoney(p.amount, p.currency)}</span>
                          <a href={`/api/portal/student/${token}/receipts/${p.id}`} className="text-brand-ink hover:underline">Receipt PDF</a>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Security Deposits" flush>
                {financials.deposits.length === 0 ? (
                  <EmptyState title="No deposit records" />
                ) : (
                  <ul>
                    {financials.deposits.map((dep) => (
                      <li key={dep.id} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm last:border-0">
                        <div>
                          <p className="font-medium text-primary">{dep.property.name}</p>
                          <p className="text-xs text-muted-foreground">
                            Held: {formatMoney(dep.amountPaid, dep.currency)} · Deductions: {formatMoney(dep.deductions, dep.currency)} · Refunded: {formatMoney(dep.refundedAmount, dep.currency)}
                          </p>
                        </div>
                        <StatusBadge status={dep.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </TabsContent>

          {/* 3. Agreements & Verified E-Signature */}
          <TabsContent value="agreements" className="grid gap-4">
            {contracts.length === 0 ? (
              <Panel><EmptyState title="No agreements yet" description="Your accommodation agreements will appear here when issued." /></Panel>
            ) : (
              contracts.map((c) => {
                const canSign = ["SENT", "VIEWED", "PARTIALLY_SIGNED"].includes(c.status);
                const doc = c.documents[0];
                return (
                  <Panel
                    key={c.id}
                    title={c.title}
                    description={`Reference: ${c.reference ?? c.agreement?.reference ?? c.id.slice(-8).toUpperCase()}`}
                    actions={<StatusBadge status={c.status} />}
                  >
                    {doc && (
                      <div className="mb-4 flex flex-wrap gap-4 text-sm">
                        <a href={`/api/portal/student/${token}/documents/${doc.id}/download?inline=1`} target="_blank" rel="noreferrer" className="font-medium text-brand-ink hover:underline">
                          View PDF Document
                        </a>
                        <a href={`/api/portal/student/${token}/documents/${doc.id}/download`} className="font-medium text-primary hover:underline">
                          Download PDF (v{doc.currentVersion})
                        </a>
                      </div>
                    )}
                    {canSign ? (
                      <div className="rounded-xl border border-brand/25 bg-secondary/20 p-4 space-y-3">
                        <p className="text-sm font-semibold text-primary">Electronic Signature Verification Required</p>
                        <p className="text-xs text-muted-foreground">
                          Step 1: Request a 6-digit verification code sent to your registered email ({student.email}). Step 2: Type your full legal name and submit.
                        </p>
                        <PortalVerificationButton token={token} subjectType={AccessSubjectType.STUDENT} purpose={`SIGN_${c.id}`} />
                        <ActionForm action={signStudentAgreement} submit="Verify & Sign Agreement" className="sm:grid-cols-2">
                          <input type="hidden" name="token" value={token} />
                          <input type="hidden" name="contractId" value={c.id} />
                          <Field name="verificationCode" label="6-digit verification code" placeholder="123456" required />
                          <Field name="signatureText" label="Full legal name (electronic signature)" defaultValue={student.name} required />
                          <ConsentField name="agreeTerms" label="I have read and agree to the terms of this agreement." required />
                        </ActionForm>
                      </div>
                    ) : (
                      <Facts
                        items={[
                          ["Sent", formatDateTime(c.sentAt)],
                          ["Signed", formatDateTime(c.signedAt)],
                          ["Verification", c.signatures[0] ? `${c.signatures[0].verificationMethod} · SHA-256 recorded` : "—"],
                        ]}
                      />
                    )}
                  </Panel>
                );
              })
            )}
          </TabsContent>

          {/* 4. Cleaning Instructions & Schedules */}
          <TabsContent value="cleaning" className="grid gap-4">
            {cleaningTasks.length === 0 ? (
              <Panel><EmptyState title="No cleaning schedules assigned" description="Assigned room and shared-area cleaning schedules will appear here." /></Panel>
            ) : (
              cleaningTasks.map((task) => {
                const locked = task.status === "VERIFIED" || task.status === "MISSED";
                return (
                  <Panel
                    key={task.id}
                    title={task.title}
                    description={`${task.property.name}${task.room ? `, Room ${task.room.roomNumber}` : ""} · Due ${formatDateTime(task.scheduledFor)}`}
                    actions={<StatusBadge status={task.status} />}
                  >
                    {task.instructions && <p className="mb-3 rounded-lg bg-muted p-3 text-sm">{task.instructions}</p>}
                    {task.missedReason && <p className="mb-3 rounded-lg bg-danger-soft p-3 text-sm text-destructive">Missed reason: {task.missedReason}</p>}
                    {task.verificationNote && <p className="mb-3 rounded-lg bg-success-soft p-3 text-sm text-success">Manager note: {task.verificationNote}</p>}

                    <div className="mb-4">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cleaning Checklist</p>
                      <ul className="divide-y divide-border rounded-lg border border-border">
                        {task.checklist.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                            <span className={item.isDone ? "line-through text-muted-foreground" : "text-primary"}>{item.label}</span>
                            {!locked ? (
                              <ActionButton
                                action={togglePortalCleaningChecklist}
                                fields={{ token, itemId: item.id, isDone: item.isDone ? "false" : "true" }}
                                size="sm"
                                variant={item.isDone ? "secondary" : "outline"}
                              >
                                {item.isDone ? "Done ✓" : "Mark done"}
                              </ActionButton>
                            ) : (
                              <StatusBadge status={item.isDone ? "COMPLETED" : "MISSED"} label={item.isDone ? "Done" : "Not done"} />
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    {task.photos.length > 0 && (
                      <div className="mb-4 grid grid-cols-3 gap-2">
                        {task.photos.map((p) => (
                          <a key={p.id} href={`/api/portal/student/${token}/photos/cleaning/${p.id}`} target="_blank" rel="noreferrer" className="block aspect-[4/3] overflow-hidden rounded-lg border border-border">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/portal/student/${token}/photos/cleaning/${p.id}`} alt={titleCase(p.stage)} className="h-full w-full object-cover" />
                          </a>
                        ))}
                      </div>
                    )}

                    {!locked && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <ActionForm action={uploadPortalCleaningPhoto} submit="Upload Photo" reset>
                          <input type="hidden" name="token" value={token} />
                          <input type="hidden" name="taskId" value={task.id} />
                          <Field name="stage" label="Stage" options={[{ value: "AFTER", label: "After cleaning" }, { value: "BEFORE", label: "Before cleaning" }]} />
                          <Field name="file" label="Photo" type="file" accept="image/png,image/jpeg,image/webp" required />
                        </ActionForm>
                        {task.status !== "COMPLETED" && (
                          <ActionForm action={completePortalCleaning} submit="Mark Cleaning Completed">
                            <input type="hidden" name="token" value={token} />
                            <input type="hidden" name="taskId" value={task.id} />
                            <Field name="note" label="Completion notes" rows={2} />
                          </ActionForm>
                        )}
                      </div>
                    )}
                  </Panel>
                );
              })
            )}
          </TabsContent>

          {/* 5. Maintenance Requests */}
          <TabsContent value="maintenance" className="grid gap-4 lg:grid-cols-3">
            <Panel title="Report Maintenance Issue" className="lg:col-span-1">
              {allocation ? (
                <ActionForm action={submitPortalMaintenance} submit="Submit Request" reset>
                  <input type="hidden" name="token" value={token} />
                  <Field name="category" label="Issue category" options={enumOptions(MaintenanceCategory, titleCase)} required />
                  <Field name="priority" label="Priority" options={enumOptions(MaintenancePriority, titleCase)} defaultValue="MEDIUM" required />
                  <Field name="title" label="Summary" required />
                  <Field name="description" label="Description" rows={3} required />
                  <Field name="file" label="Photo (optional)" type="file" accept="image/png,image/jpeg,image/webp" />
                </ActionForm>
              ) : (
                <EmptyState title="Allocation required" description="Maintenance requests are linked to your assigned room." />
              )}
            </Panel>

            <Panel title="My Maintenance Requests" className="lg:col-span-2" flush>
              {maintenance.length === 0 ? (
                <EmptyState title="No maintenance requests yet" />
              ) : (
                <ul className="divide-y divide-border">
                  {maintenance.map((m) => (
                    <li key={m.id} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-primary">{m.title}</p>
                        <div className="flex gap-1.5">
                          <StatusBadge status={m.priority} />
                          <StatusBadge status={m.status} />
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {titleCase(m.category)} · {m.property.name}{m.room ? `, Room ${m.room.roomNumber}` : ""} · Reported {formatDateTime(m.createdAt)}
                      </p>
                      <p className="text-sm">{m.description}</p>
                      {m.events.length > 0 && (
                        <ul className="mt-2 space-y-1 border-l-2 border-brand/40 pl-3 text-xs text-muted-foreground">
                          {m.events.map((ev) => (
                            <li key={ev.id}>{ev.message} ({formatDateTime(ev.createdAt)})</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>

          {/* 6. Update Permitted Personal Information */}
          <TabsContent value="profile">
            <Panel title="Update Personal Information" description="Requires email verification before saving changes.">
              <div className="mb-4">
                <PortalVerificationButton token={token} subjectType={AccessSubjectType.STUDENT} purpose="UPDATE_PROFILE" />
              </div>
              <ActionForm action={updateStudentPortalProfile} submit="Verify & Save Changes" className="sm:grid-cols-2">
                <input type="hidden" name="token" value={token} />
                <Field name="verificationCode" label="6-digit verification code" placeholder="123456" required />
                <Field name="phone" label="Phone number" defaultValue={student.phone} />
                <Field name="dateOfBirth" label="Date of birth" type="date" defaultValue={student.dateOfBirth ? isoDate(new Date(student.dateOfBirth)) : ""} />
                <Field name="nationality" label="Nationality" defaultValue={student.nationality} />
                <Field name="institution" label="University / college" defaultValue={student.institution} />
                <Field name="courseOfStudy" label="Course of study" defaultValue={student.courseOfStudy} />
                <Field name="addressLine" label="Home address" defaultValue={student.addressLine} />
                <Field name="city" label="City" defaultValue={student.city} />
                <Field name="postcode" label="Postcode" defaultValue={student.postcode} />
                <Field name="country" label="Country" defaultValue={student.country} />
                <Field name="emergencyName" label="Emergency contact name" defaultValue={student.emergencyName} />
                <Field name="emergencyPhone" label="Emergency contact phone" defaultValue={student.emergencyPhone} />
                <Field name="emergencyRelation" label="Relationship" defaultValue={student.emergencyRelation} />
                <CheckField name="whatsappOptIn" label="Receive WhatsApp updates" defaultChecked={student.whatsappOptIn} />
              </ActionForm>
            </Panel>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
