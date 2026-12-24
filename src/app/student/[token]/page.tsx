import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble, CalendarClock, ChevronRight, CreditCard, FileSignature, Sparkles } from "lucide-react";
import { ActionButton, ActionForm, CheckField, Field } from "@/components/forms/form";
import { EmptyState, Facts, Kpi, KpiGrid, Panel } from "@/components/layout/page";
import { AgreementCard, canSign } from "@/components/portal/agreement-card";
import { ActivityCalendar, TodoList } from "@/components/portal/todo";
import { PortalTabs } from "@/components/portal/tabs";
import { PortalShell, PortalUnavailable } from "@/components/portal/shell";
import { InspectionDetails } from "@/components/portal/inspection-details";
import { PortalVerificationButton } from "@/components/portal/verification-button";
import { enumOptions, RecordTable } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate, formatDateTime, formatMoney, isoDate, titleCase, todayIn } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { inspectAccessToken } from "@/modules/access/service";
import { portalStay } from "@/modules/allocations/service";
import { studentCleaningTasks } from "@/modules/cleaning/service";
import { studentContracts } from "@/modules/contracts/service";
import { studentPortalMaintenanceList } from "@/modules/maintenance/service";
import { portalNotifications } from "@/modules/notifications/service";
import {
  acknowledgePortalCheckIn,
  completePortalCleaning,
  payOnline,
  signStudentAgreement,
  submitPortalMaintenance,
  togglePortalCleaningChecklist,
  updateStudentPortalProfile,
  uploadPortalCleaningPhoto,
} from "@/modules/portal/actions";
import { monthFrom, studentTodo } from "@/modules/portal/todo";
import { onlinePaymentsAvailable } from "@/modules/rent/online";
import { studentPortalFinancials } from "@/modules/rent/service";
import { outstanding } from "@/modules/rent/status";
import { db } from "@/lib/database/client";
import { AccessSubjectType, MaintenanceCategory, MaintenancePriority } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Student Portal" };

const TABS = ["overview", "todo", "rent", "agreements", "cleaning", "maintenance", "profile"];

export default async function StudentPortalPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ tab?: string | string[]; month?: string | string[] }> }) {
  const [{ token }, { month }] = await Promise.all([params, searchParams]);
  const check = await inspectAccessToken(token, AccessSubjectType.STUDENT);
  if (check.state !== "valid" || !check.record.student) {
    return <PortalUnavailable state={check.state === "valid" ? "invalid" : check.state} />;
  }

  const student = check.record.student;
  const [settings, allocation, financials, contracts, cleaningTasks, maintenance, notices, documents] = await Promise.all([
    getSettings(),
    portalStay(student.id),
    studentPortalFinancials(student.id),
    studentContracts(student.id),
    studentCleaningTasks(student.id),
    studentPortalMaintenanceList(student.id),
    portalNotifications({ studentId: student.id }),
    db.document.findMany({ where: { studentId: student.id, deletedAt: null }, orderBy: { updatedAt: "desc" } }),
  ]);

  const shown = monthFrom(typeof month === "string" ? month : undefined, todayIn(settings.timeZone));
  const plan = await studentTodo({ studentId: student.id, name: student.name, stay: allocation, financials, contracts, cleaning: cleaningTasks }, shown);
  const link = (to: string) => `/student/${token}?tab=${to}`;
  const repairs = maintenance.filter((m) => !["RESOLVED", "CLOSED"].includes(m.status));
  const room = allocation?.bed.room;
  const openCleaning = cleaningTasks.filter((t) => ["ASSIGNED", "MISSED"].includes(t.status) && !t.verifiedById).length;
  const toSign = contracts.filter((c) => canSign(c, "STUDENT"));

  const canPay = await onlinePaymentsAvailable();
  const payable = [
    ...financials.invoices.filter((i) => i.status !== "PAID" && i.status !== "REFUNDED" && outstanding(i) > 0).map((i) => ({ id: i.id, kind: "invoiceId", label: i.number, detail: `${i.description} · due ${formatDate(i.dueDate)}`, owed: outstanding(i), currency: i.currency })),
    ...financials.deposits.filter((d) => d.status === "PENDING" && outstanding(d) > 0).map((d) => ({ id: d.id, kind: "depositId", label: "Security deposit", detail: d.property.name, owed: outstanding(d), currency: d.currency })),
  ];

  return (
    <PortalShell organization={settings.organizationName} title={`Hello, ${student.name.split(" ")[0]}`} badge={<StatusBadge status={student.status} />}>
        {toSign.length > 0 && (
          <Link href={link("agreements")} className="bg-brand-gradient mb-4 flex items-center gap-3 rounded-2xl px-4 py-3.5 text-white shadow-coral">
            <FileSignature className="size-6 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-semibold">{toSign.length === 1 ? "An agreement needs your signature" : `${toSign.length} agreements need your signature`}</span>
              <span className="block truncate">{toSign[0].title}</span>
            </span>
            <ChevronRight className="size-5 shrink-0" aria-hidden />
          </Link>
        )}
        <KpiGrid>
          <Kpi
            icon={BedDouble}
            label="Monthly rent"
            value={allocation?.agreement ? formatMoney(allocation.agreement.monthlyRent, allocation.agreement.currency) : "—"}
            hint={room ? `${room.property.name} · Room ${room.roomNumber}` : "No active allocation"}
          />
          <Kpi
            icon={CalendarClock}
            label="Next payment due"
            value={financials.next ? formatDate(financials.next.dueDate) : "All clear"}
            hint={financials.next ? formatMoney(outstanding(financials.next), financials.next.currency) : undefined}
          />
          <Kpi
            icon={CreditCard}
            label="Outstanding balance"
            value={formatMoney(financials.outstanding, settings.currency)}
            tone={financials.outstanding > 0 ? "warning" : undefined}
          />
          <Kpi icon={Sparkles} label="Cleaning to do" value={openCleaning} tone={openCleaning > 0 ? "brand" : "success"} />
        </KpiGrid>

        <PortalTabs tabs={TABS}>
          <TabsList>
            <TabsTrigger value="overview">Home</TabsTrigger>
            <TabsTrigger value="todo">To do{plan.todo.length > 0 && <span className="tabular rounded-full bg-brand-ink px-1.5 text-xs font-bold text-white">{plan.todo.length}</span>}</TabsTrigger>
            <TabsTrigger value="rent">Rent</TabsTrigger>
            <TabsTrigger value="agreements">Agreements</TabsTrigger>
            <TabsTrigger value="cleaning">Cleaning</TabsTrigger>
            <TabsTrigger value="maintenance">Maintenance</TabsTrigger>
            <TabsTrigger value="profile">My details</TabsTrigger>
          </TabsList>

          {/* 1. Overview & Check-in / Check-out */}
          <TabsContent value="overview" className="grid gap-4 lg:grid-cols-2">
            <Panel title="What to do next" flush className="lg:col-span-2" actions={<Link href={link("todo")} className="text-sm font-medium text-brand-ink hover:underline">Everything and calendar</Link>}>
              <TodoList entries={plan.todo.slice(0, 3)} today={plan.today} link={link} empty="Nothing to do right now" />
            </Panel>
            <Panel title="Your room">
              {room && allocation ? (
                <Facts
                  items={[
                    ["Property", room.property.name],
                    ["Address", `${room.property.addressLine1}, ${room.property.postcode} ${room.property.city}`],
                    ["Room and bed", `Room ${room.roomNumber} (${titleCase(room.type)}), ${allocation.bed.label}`],
                    ["Your stay", `${formatDate(allocation.startDate)} to ${formatDate(allocation.endDate)}`],
                    ["Status", <StatusBadge key="st" status={allocation.status} />],
                    ["Facilities", room.property.amenities.join(", ")],
                  ]}
                />
              ) : (
                <EmptyState title="No room assigned yet" description="Once your room is allocated, your property and room details will appear here." />
              )}
            </Panel>

            <Panel title="Check-in and check-out">
              {allocation?.checkIn ? (
                <div className="space-y-4">
                  <Facts
                    items={[
                      ["Check-in date", formatDate(allocation.checkIn.checkInDate)],
                      ["Room condition", allocation.checkIn.roomCondition],
                      ["Deposit received", allocation.checkIn.depositConfirmed ? "Yes" : "Pending"],
                      ["Acknowledgement", allocation.checkIn.acknowledgedByStudent ? `Acknowledged ${formatDateTime(allocation.checkIn.acknowledgedAt)}` : "Pending your acknowledgement"],
                    ]}
                  />
                  <InspectionDetails title="Inventory" items={allocation.checkIn.inventory} photos={allocation.checkIn.photos} token={token} />
                  {!allocation.checkIn.acknowledgedByStudent && allocation.status !== "ENDED" && (
                    <ActionForm action={acknowledgePortalCheckIn} submit="Confirm room and inventory">
                      <input type="hidden" name="token" value={token} />
                      <input type="hidden" name="checkInId" value={allocation.checkIn.id} />
                      <Field name="note" label="Optional note" placeholder="Everything looks good" />
                    </ActionForm>
                  )}
                  {allocation.checkOut && (
                    <div className="rounded-lg border border-border bg-muted p-3 text-sm">
                      <p className="font-semibold text-primary">Check-out recorded ({formatDate(allocation.checkOut.checkOutDate)})</p>
                      <p className="mt-1 text-muted-foreground">Inspection: {allocation.checkOut.roomInspection}</p>
                      <p className="mt-1 text-muted-foreground">
                        Deductions: {formatMoney(allocation.checkOut.depositDeductions, settings.currency)} · Refund: {formatMoney(allocation.checkOut.refundAmount, settings.currency)}
                      </p>
                      {allocation.checkOut.damages && <p className="mt-1 text-muted-foreground">Damage: {allocation.checkOut.damages}</p>}
                      <div className="mt-3"><InspectionDetails title="Inventory at check-out" items={allocation.checkOut.inventoryVerification} photos={allocation.checkOut.photos} token={token} /></div>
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

            <Panel title="Recent updates" flush>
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

          {/* What the student is responsible for, and when */}
          <TabsContent value="todo" className="grid items-start gap-4 lg:grid-cols-3">
            <div className="grid gap-4 lg:col-span-2">
              <Panel title="To do" description="Now and in the next 30 days" flush>
                <TodoList entries={plan.todo} today={plan.today} link={link} empty="You are up to date" />
              </Panel>
              <ActivityCalendar month={shown} today={plan.today} entries={plan.calendar} base={link("todo")} />
            </div>
            <div className="grid gap-4">
              <Panel title="Good to know" flush>
                <TodoList entries={plan.coming} today={plan.today} link={link} empty="No visits or other dates in the next 30 days" />
              </Panel>
              {plan.energyTip && <Panel title="Heating and electricity"><p className="text-sm">{plan.energyTip}</p></Panel>}
              <Panel title="Your open repairs" flush>
                {repairs.length === 0 ? <EmptyState title="No open repairs" /> : (
                  <ul>
                    {repairs.map((m) => (
                      <li key={m.id} className="border-b border-border last:border-0">
                        <Link href={link("maintenance")} className="block px-4 py-3 hover:bg-brand-soft/45 sm:px-5">
                          <span className="flex items-start justify-between gap-2"><span className="text-sm font-semibold text-primary">{m.title}</span><StatusBadge status={m.status} /></span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{m.events.at(-1)?.message ?? "Reported"} · {formatDateTime(m.events.at(-1)?.createdAt ?? m.createdAt)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </TabsContent>

          {/* 2. Rent, Deposits & Payment History */}
          <TabsContent value="rent" className="grid gap-4">
            {canPay && payable.length > 0 && (
              <Panel title="Pay by card" description="Your card details go to the payment provider only. A payment shows as paid once the provider confirms it.">
                <ul className="grid gap-4 md:grid-cols-2">
                  {payable.map((item) => (
                    <li key={item.id} className="rounded-2xl border border-border p-4">
                      <p className="font-medium text-primary">{item.label}</p>
                      <p className="mb-3 text-xs text-muted-foreground">{item.detail}</p>
                      <ActionForm action={payOnline} submit="Pay by card">
                        <input type="hidden" name="token" value={token} />
                        <input type="hidden" name={item.kind} value={item.id} />
                        <Field name="amount" label={`Amount (${item.currency})`} inputMode="decimal" defaultValue={(item.owed / 100).toFixed(2)} required hint="You can pay part of it." />
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel title="Invoices" flush>
              {financials.invoices.length === 0 ? (
                <EmptyState title="No invoices issued yet" />
              ) : (
                <RecordTable
                  rows={financials.invoices}
                  rowKey={(inv) => inv.id}
                  columns={[
                    { key: "number", label: "Invoice", render: (inv) => <span className="font-medium text-primary">{inv.number}</span> },
                    { key: "description", label: "For", render: (inv) => inv.description },
                    { key: "due", label: "Due", render: (inv) => formatDate(inv.dueDate) },
                    { key: "amount", label: "Amount", align: "right", render: (inv) => formatMoney(inv.amount, inv.currency) },
                    { key: "outstanding", label: "Outstanding", align: "right", render: (inv) => formatMoney(outstanding(inv), inv.currency) },
                    { key: "status", label: "Status", render: (inv) => <StatusBadge status={inv.status} /> },
                  ]}
                />
              )}
            </Panel>

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Payments and receipts" flush>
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

              <Panel title="Security deposit" flush>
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
              contracts.map((c) => <AgreementCard key={c.id} contract={c} party="STUDENT" token={token} name={student.name} email={student.email} action={signStudentAgreement} />)
            )}
          </TabsContent>

          {/* 4. Cleaning Instructions & Schedules */}
          <TabsContent value="cleaning" className="grid gap-4">
            {cleaningTasks.length === 0 ? (
              <Panel><EmptyState title="No cleaning schedules assigned" description="Assigned room and shared-area cleaning schedules will appear here." /></Panel>
            ) : (
              cleaningTasks.map((task) => {
                const locked = task.status === "VERIFIED" || (task.status === "MISSED" && Boolean(task.verifiedById));
                return (
                  <Panel
                    key={task.id}
                    title={task.title}
                    description={`${task.property.name}${task.room ? `, Room ${task.room.roomNumber}` : ""} · Due ${formatDateTime(task.scheduledFor)}`}
                    actions={<StatusBadge status={task.status} />}
                  >
                    {task.instructions && <p className="mb-3 rounded-lg bg-muted p-3 text-sm">{task.instructions}</p>}
                    {task.missedReason && <p className="mb-3 rounded-lg bg-danger-soft p-3 text-sm text-destructive">Marked as missed: {task.missedReason}</p>}
                    {task.verificationNote && <p className="mb-3 rounded-lg bg-success-soft p-3 text-sm text-success">Manager note: {task.verificationNote}</p>}

                    <div className="mb-4">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Checklist</p>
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
                        <ActionForm action={uploadPortalCleaningPhoto} submit="Add photo" reset>
                          <input type="hidden" name="token" value={token} />
                          <input type="hidden" name="taskId" value={task.id} />
                          <Field name="stage" label="Stage" options={[{ value: "AFTER", label: "After cleaning" }, { value: "BEFORE", label: "Before cleaning" }]} />
                          <Field name="file" label="Photo" type="file" accept="image/png,image/jpeg,image/webp" required />
                        </ActionForm>
                        {task.status !== "COMPLETED" && (
                          <ActionForm action={completePortalCleaning} submit="Mark as done">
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
            <Panel title="Report a problem" className="lg:col-span-1">
              {allocation ? (
                <ActionForm action={submitPortalMaintenance} submit="Send request" reset>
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

            <Panel title="My requests" className="lg:col-span-2" flush>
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
            <Panel title="My details" description="To protect your account we email you a code before saving changes.">
              <div className="mb-4">
                <PortalVerificationButton token={token} subjectType={AccessSubjectType.STUDENT} purpose="UPDATE_PROFILE" />
              </div>
              <ActionForm action={updateStudentPortalProfile} submit="Save changes" className="sm:grid-cols-2">
                <input type="hidden" name="token" value={token} />
                <Field name="verificationCode" label="6-digit code" inputMode="numeric" placeholder="123456" required />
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
                <CheckField name="whatsappOptIn" label="Send me WhatsApp messages" hint="Reminders about rent, cleaning and your stay. You can stop at any time here or by replying STOP." defaultChecked={student.whatsappOptIn} />
              </ActionForm>
            </Panel>
          </TabsContent>
        </PortalTabs>
    </PortalShell>
  );
}
