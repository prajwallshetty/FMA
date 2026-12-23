import type { Metadata } from "next";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page";
import { PhotoGrid } from "@/components/layout/shared-lists";
import { enumOptions } from "@/components/tables/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, formatMoney, isoDate, titleCase } from "@/lib/format";
import { submitCheckIn, submitCheckOut } from "@/modules/checkin/actions";
import { listCheckInsAndOuts } from "@/modules/checkin/service";

export const metadata: Metadata = { title: "Check-in / Check-out" };

export default async function CheckInOutPage({ params }: AreaProps) {
  const { actor } = await backOffice(params);
  const { checkIns, checkOuts, readyForCheckIn, readyForCheckOut } = await listCheckInsAndOuts(actor);
  const today = isoDate(new Date());

  return (
    <>
      <PageHeader
        title="Check-in & Check-out"
        description="Manage student move-ins, inventory inspections, checkout damages, cleaning verification, deposit settlements and automatic room availability."
      />
      <Tabs defaultValue="checkin" className="space-y-4">
        <TabsList>
          <TabsTrigger value="checkin">Check-in ({readyForCheckIn.length} pending)</TabsTrigger>
          <TabsTrigger value="checkout">Check-out ({readyForCheckOut.length} active)</TabsTrigger>
          <TabsTrigger value="history">Inspection History ({checkIns.length + checkOuts.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="checkin" className="grid gap-4">
          <Panel title="Record Student Check-in" description="Verify signed documents, deposit, room condition, inventory and inspection photos.">
            {readyForCheckIn.length === 0 ? (
              <EmptyState title="No allocations awaiting check-in" description="Allocate a room to a student first." />
            ) : (
              <ActionForm action={submitCheckIn} submit="Complete Check-in" className="sm:grid-cols-2">
                <Field
                  name="allocationId"
                  label="Student & Room Allocation"
                  required
                  emptyOption="Choose allocation"
                  options={readyForCheckIn.map((a) => ({
                    value: a.id,
                    label: `${a.student.name} · ${a.bed.room.property.name}, Room ${a.bed.room.roomNumber} (${a.bed.label})`,
                  }))}
                  className="sm:col-span-2"
                />
                <Field name="checkInDate" label="Check-in Date" type="date" defaultValue={today} required />
                <Field name="file" label="Room condition photo (optional)" type="file" accept="image/png,image/jpeg,image/webp" />
                <Field name="roomCondition" label="Room Condition" placeholder="Clean, freshly painted, all fixtures working" rows={2} required className="sm:col-span-2" />
                <Field
                  name="inventoryText"
                  label="Inventory Checklist (one item per line: Item | Condition | Qty)"
                  rows={4}
                  defaultValue={"Bed & Mattress | Good | 1\nDesk & Chair | Good | 1\nWardrobe | Good | 1\nRoom Keys | Issued | 2"}
                  className="sm:col-span-2"
                />
                <CheckField name="depositConfirmed" label="Security deposit confirmed / received" defaultChecked />
                <CheckField name="signedDocsVerified" label="Signed accommodation agreement verified" defaultChecked />
                <Field name="notes" label="Additional Notes" rows={2} className="sm:col-span-2" />
              </ActionForm>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="checkout" className="grid gap-4">
          <Panel title="Record Check-out & Deposit Settlement" description="Completing checkout inspection automatically closes the allocation and updates room availability.">
            {readyForCheckOut.length === 0 ? (
              <EmptyState title="No active stays awaiting check-out" />
            ) : (
              <ActionForm action={submitCheckOut} submit="Complete Check-out & Settle Deposit" className="sm:grid-cols-2">
                <Field
                  name="allocationId"
                  label="Active Stay"
                  required
                  emptyOption="Choose active stay"
                  options={readyForCheckOut.map((a) => ({
                    value: a.id,
                    label: `${a.student.name} · ${a.bed.room.property.name}, Room ${a.bed.room.roomNumber} (Deposit: ${formatMoney(a.agreement?.depositAmount ?? 0)})`,
                  }))}
                  className="sm:col-span-2"
                />
                <Field name="checkOutDate" label="Check-out Date" type="date" defaultValue={today} required />
                <Field
                  name="roomStatusAfter"
                  label="Room Availability After Inspection"
                  options={enumOptions({ AVAILABLE: "AVAILABLE", MAINTENANCE: "MAINTENANCE", UNAVAILABLE: "UNAVAILABLE" }, titleCase)}
                  defaultValue="AVAILABLE"
                  required
                />
                <Field name="roomInspection" label="Room Inspection Summary" rows={2} required className="sm:col-span-2" />
                <Field
                  name="inventoryText"
                  label="Inventory Verification (Item | Condition | Qty)"
                  rows={3}
                  defaultValue={"Bed & Mattress | Checked | 1\nDesk & Chair | Checked | 1\nRoom Keys | Returned | 2"}
                  className="sm:col-span-2"
                />
                <Field name="damages" label="Damages Found (if any)" rows={2} className="sm:col-span-2" />
                <Field name="damageCost" label="Damage Cost" defaultValue="0.00" />
                <Field name="depositDeductions" label="Total Deposit Deductions" defaultValue="0.00" />
                <CheckField name="cleaningVerified" label="Checkout cleaning verified satisfactory" defaultChecked />
                <Field name="file" label="Inspection photo (optional)" type="file" accept="image/png,image/jpeg,image/webp" />
                <Field name="cleaningNotes" label="Cleaning Verification Notes" rows={2} />
                <Field name="settlementNotes" label="Refund / Settlement Notes" rows={2} />
              </ActionForm>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="history" className="grid gap-4 lg:grid-cols-2">
          <Panel title="Completed Check-ins" flush>
            {checkIns.length === 0 ? (
              <EmptyState title="No check-ins recorded yet" />
            ) : (
              <ul className="divide-y divide-border">
                {checkIns.map((ci) => (
                  <li key={ci.id} className="p-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-primary">{ci.student.name}</span>
                      <StatusBadge status={ci.acknowledgedByStudent ? "VERIFIED" : "PENDING"} label={ci.acknowledgedByStudent ? "Acknowledged" : "Awaiting Ack"} />
                    </div>
                    <p className="text-xs text-muted-foreground">{ci.property.name}, Room {ci.room.roomNumber} ({ci.bed.label}) · {formatDate(ci.checkInDate)}</p>
                    <p className="text-xs">{ci.roomCondition}</p>
                    {ci.photos.length > 0 && <PhotoGrid kind="inspection" photos={ci.photos.map((p) => ({ id: p.id, label: p.caption ?? "Check-in" }))} />}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Completed Check-outs" flush>
            {checkOuts.length === 0 ? (
              <EmptyState title="No check-outs recorded yet" />
            ) : (
              <ul className="divide-y divide-border">
                {checkOuts.map((co) => (
                  <li key={co.id} className="p-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-primary">{co.student.name}</span>
                      <StatusBadge status={co.roomStatusAfter} />
                    </div>
                    <p className="text-xs text-muted-foreground">{co.property.name}, Room {co.room.roomNumber} · {formatDate(co.checkOutDate)}</p>
                    <p className="text-xs">{co.roomInspection}</p>
                    <p className="text-xs font-medium text-primary">
                      Deductions: {formatMoney(co.depositDeductions)} · Refund: {formatMoney(co.refundAmount)} · Cleaning: {co.cleaningVerified ? "Verified" : "Unverified"}
                    </p>
                    {co.photos.length > 0 && <PhotoGrid kind="inspection" photos={co.photos.map((p) => ({ id: p.id, label: p.caption ?? "Check-out" }))} />}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </TabsContent>
      </Tabs>
    </>
  );
}
