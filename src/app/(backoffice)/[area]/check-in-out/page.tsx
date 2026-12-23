import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, CheckField, Field } from "@/components/forms/form";
import { InventoryField } from "@/components/forms/inventory-field";
import { EmptyState, Facts, ListRow, PageHeader, Panel } from "@/components/layout/page";
import { PhotoGrid } from "@/components/layout/shared-lists";
import { enumOptions } from "@/components/tables/data-table";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { backOffice, type AreaProps } from "@/lib/backoffice";
import { formatDate, formatMoney, isoDate, titleCase, todayIn } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { submitCheckIn, submitCheckOut } from "@/modules/checkin/actions";
import { listCheckInsAndOuts, type InventoryItem } from "@/modules/checkin/service";

export const metadata: Metadata = { title: "Check-in and check-out" };

const STANDARD_INVENTORY: InventoryItem[] = [
  { item: "Bed and mattress", condition: "Good", quantity: 1 },
  { item: "Desk and chair", condition: "Good", quantity: 1 },
  { item: "Wardrobe", condition: "Good", quantity: 1 },
  { item: "Room keys", condition: "Good", quantity: 2 },
];
const PHOTO_TYPES = "image/png,image/jpeg,image/webp";
const TABS = ["checkin", "checkout", "history"];

export default async function CheckInOutPage({ params, searchParams }: AreaProps) {
  const { actor, base } = await backOffice(params);
  const query = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const q = one(query.q)?.slice(0, 100) ?? "";
  const [lists, settings] = await Promise.all([listCheckInsAndOuts(actor, { q, stay: one(query.stay) }), getSettings()]);
  const { checkIns, checkOuts, readyForCheckIn, readyForCheckOut, checkInCount, checkOutCount, chosenArrival: arriving, chosenDeparture: leaving } = lists;
  const today = isoDate(todayIn(settings.timeZone));
  const money = (amount: number) => formatMoney(amount, settings.currency);
  const tab = typeof query.tab === "string" && TABS.includes(query.tab) ? query.tab : "checkin";
  const place = (a: { bed: { label: string; room: { roomNumber: string; property: { name: string } } } }) => `${a.bed.room.property.name}, Room ${a.bed.room.roomNumber} (${a.bed.label})`;
  const link = (which: string, stay?: string) => `${base}/check-in-out?tab=${which}${stay ? `&stay=${stay}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const more = (shown: number, total: number) => total > shown && <p className="border-t border-border px-5 py-3 text-sm text-muted-foreground">Showing the first {shown} of {total}. Search to find another stay.</p>;

  const signed = arriving?.agreement?.contracts[0]?.status === "SIGNED";
  const incoming = arriving?.agreement?.deposit;
  const deposit = leaving?.agreement?.deposit;
  const held = deposit && ["PENDING", "HELD"].includes(deposit.status) ? deposit.amountPaid : 0;
  const settled = Boolean(deposit && !["PENDING", "HELD"].includes(deposit.status));
  // Older records were saved without a quantity.
  const checkInInventory = ((leaving?.checkIn?.inventory ?? []) as (Omit<InventoryItem, "quantity"> & { quantity?: number })[]).map((i) => ({ ...i, quantity: i.quantity ?? 1 }));

  return (
    <>
      <PageHeader title="Check-in and check-out" description="Hand over rooms, inspect them when students leave, and settle deposits." />
      <form action={`${base}/check-in-out`} className="mb-4 flex max-w-md gap-2">
        <input type="hidden" name="tab" value={tab} />
        <Input type="search" name="q" defaultValue={q} placeholder="Search student, property or room" aria-label="Search stays" className="h-10" />
        <Button type="submit" variant="outline" size="lg">Search</Button>
      </form>
      <Tabs key={`${tab}-${arriving?.id ?? leaving?.id ?? ""}`} defaultValue={tab} className="gap-4">
        <TabsList>
          <TabsTrigger value="checkin">Check-in ({checkInCount})</TabsTrigger>
          <TabsTrigger value="checkout">Check-out ({checkOutCount})</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="checkin" className="grid gap-4">
          {arriving && tab === "checkin" ? (
            <Panel title={`Check in ${arriving.student.name}`} description={place(arriving)} actions={<Link href={link("checkin")} className={buttonVariants({ variant: "outline", size: "sm" })}>Choose another stay</Link>}>
              <div className="mb-5 rounded-2xl bg-muted p-4">
                <Facts
                  items={[
                    ["Agreement", <StatusBadge key="a" status={arriving.agreement?.contracts[0]?.status ?? "DRAFT"} />],
                    ["Deposit", incoming ? <span key="d" className="flex flex-wrap items-center gap-2">{money(incoming.amount)} <StatusBadge status={incoming.status} /></span> : "No deposit"],
                  ]}
                />
                {!signed && <p className="mt-3 text-sm text-warning">Not everyone has signed the agreement yet. You can still record the arrival, but the agreement cannot be marked as checked.</p>}
              </div>
              <ActionForm action={submitCheckIn} submit="Complete check-in" className="sm:grid-cols-2">
                <input type="hidden" name="allocationId" value={arriving.id} />
                <Field name="checkInDate" label="Check-in date" type="date" defaultValue={today} required />
                <Field name="photos" label="Room photos" type="file" accept={PHOTO_TYPES} multiple hint="Up to 8 photos, 4 MB in total." />
                <Field name="roomCondition" label="Room condition" placeholder="Clean, freshly painted, everything works" rows={2} required className="sm:col-span-2" />
                <InventoryField name="inventory" label="Inventory" items={STANDARD_INVENTORY} conditions={["New", "Good", "Used", "Damaged", "Missing"]} />
                {signed && <CheckField name="signedDocsVerified" label="I have checked the signed agreement" />}
                {incoming?.status === "PENDING" && <CheckField name="depositConfirmed" label={`Deposit of ${money(incoming.amount - incoming.amountPaid)} received`} hint="Records the deposit as paid in full." />}
                {incoming?.status === "HELD" && <input type="hidden" name="depositConfirmed" value="on" />}
                <Field name="notes" label="Notes" rows={2} className="sm:col-span-2" />
              </ActionForm>
            </Panel>
          ) : (
            <Panel title="Waiting for check-in" flush>
              {readyForCheckIn.length === 0 ? (
                <EmptyState title={q ? "No match" : "Nobody is waiting to check in"} description={q ? "No stay waiting for check-in matches your search." : "Students appear here once a room is allocated to them."} />
              ) : (
                <ul>
                  {readyForCheckIn.map((a) => (
                    <li key={a.id}>
                      <ListRow title={a.student.name} meta={`${place(a)} · from ${formatDate(a.startDate)}`} trailing={<Link href={link("checkin", a.id)} className={buttonVariants({ size: "sm" })} aria-label={`Check in ${a.student.name}`}>Check in</Link>} />
                    </li>
                  ))}
                </ul>
              )}
              {more(readyForCheckIn.length, checkInCount)}
            </Panel>
          )}
        </TabsContent>

        <TabsContent value="checkout" className="grid gap-4">
          {leaving && tab === "checkout" ? (
            <Panel title={`Check out ${leaving.student.name}`} description={place(leaving)} actions={<Link href={link("checkout")} className={buttonVariants({ variant: "outline", size: "sm" })}>Choose another stay</Link>}>
              <div className="mb-5 rounded-2xl bg-muted p-4">
                <Facts
                  items={[
                    ["Stay", `${formatDate(leaving.startDate)} – ${formatDate(leaving.endDate)}`],
                    ["Deposit held", settled ? <span key="d" className="flex flex-wrap items-center gap-2">Already settled <StatusBadge status={deposit!.status} /></span> : money(held)],
                  ]}
                />
              </div>
              <ActionForm action={submitCheckOut} submit="Complete check-out" className="sm:grid-cols-2">
                <input type="hidden" name="allocationId" value={leaving.id} />
                <Field name="checkOutDate" label="Check-out date" type="date" defaultValue={today} required />
                <Field name="roomStatusAfter" label="Room afterwards" options={enumOptions({ AVAILABLE: "AVAILABLE", MAINTENANCE: "MAINTENANCE", UNAVAILABLE: "UNAVAILABLE" }, titleCase)} defaultValue="AVAILABLE" required />
                <Field name="roomInspection" label="Room inspection" rows={2} required className="sm:col-span-2" />
                <InventoryField name="inventory" label="Inventory" items={checkInInventory.length > 0 ? checkInInventory : STANDARD_INVENTORY} conditions={["Returned in order", "Worn", "Damaged", "Missing"]} compare={checkInInventory.length > 0} />
                <Field name="photos" label="Inspection photos" type="file" accept={PHOTO_TYPES} multiple hint="Up to 8 photos, 4 MB in total." className="sm:col-span-2" />
                <CheckField name="cleaningVerified" label="The room was left clean" />
                <Field name="cleaningNotes" label="Cleaning notes" />
                <Field name="damages" label="Damage found" rows={2} className="sm:col-span-2" />
                <Field name="damageCost" label={`Cost of the damage (${settings.currency})`} inputMode="decimal" defaultValue="0.00" />
                {held > 0 && <Field name="depositDeductions" label={`Keep from the deposit (${settings.currency})`} inputMode="decimal" defaultValue="0.00" hint={`Up to ${money(held)}. The rest is refunded.`} />}
                <CheckField name="invoiceRemainder" label="Invoice damage the deposit does not cover" hint="Creates an invoice for the student, due in 14 days." />
                {held > 0 && <Field name="refundReference" label="Refund reference" hint="For example the bank transfer reference." />}
                <Field name="settlementNotes" label="Settlement notes" rows={2} className="sm:col-span-2" />
              </ActionForm>
            </Panel>
          ) : (
            <Panel title="Current stays" flush>
              {readyForCheckOut.length === 0 ? (
                <EmptyState title={q ? "No match" : "No stays to check out"} />
              ) : (
                <ul>
                  {readyForCheckOut.map((a) => (
                    <li key={a.id}>
                      <ListRow title={a.student.name} meta={`${place(a)} · ${a.status === "ENDED" ? "ended" : "until"} ${formatDate(a.endDate)}`} trailing={<Link href={link("checkout", a.id)} className={buttonVariants({ size: "sm", variant: a.status === "ENDED" ? "default" : "outline" })} aria-label={`Check out ${a.student.name}`}>Check out</Link>} />
                    </li>
                  ))}
                </ul>
              )}
              {more(readyForCheckOut.length, checkOutCount)}
            </Panel>
          )}
        </TabsContent>

        <TabsContent value="history" className="grid items-start gap-4 lg:grid-cols-2">
          <Panel title="Check-ins" flush>
            {checkIns.length === 0 ? (
              <EmptyState title="No check-ins yet" />
            ) : (
              <ul className="divide-y divide-border">
                {checkIns.map((ci) => (
                  <li key={ci.id} className="space-y-2 p-4 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`${base}/students/${ci.student.id}`} className="font-semibold text-primary hover:text-brand-ink">{ci.student.name}</Link>
                      <StatusBadge status={ci.acknowledgedByStudent ? "VERIFIED" : "PENDING"} label={ci.acknowledgedByStudent ? "Confirmed by student" : "Waiting for student"} />
                    </div>
                    <p className="text-xs text-muted-foreground">{ci.property.name}, Room {ci.room.roomNumber} ({ci.bed.label}) · {formatDate(ci.checkInDate)}</p>
                    <p>{ci.roomCondition}</p>
                    {ci.photos.length > 0 && <PhotoGrid kind="inspection" photos={ci.photos.map((p) => ({ id: p.id, label: p.caption ?? "Check-in" }))} />}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Check-outs" flush>
            {checkOuts.length === 0 ? (
              <EmptyState title="No check-outs yet" />
            ) : (
              <ul className="divide-y divide-border">
                {checkOuts.map((co) => (
                  <li key={co.id} className="space-y-2 p-4 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`${base}/students/${co.student.id}`} className="font-semibold text-primary hover:text-brand-ink">{co.student.name}</Link>
                      <StatusBadge status={co.cleaningVerified ? "VERIFIED" : "REQUIRES_ATTENTION"} label={co.cleaningVerified ? "Left clean" : "Cleaning not confirmed"} />
                    </div>
                    <p className="text-xs text-muted-foreground">{co.property.name}, Room {co.room.roomNumber} ({co.bed.label}) · {formatDate(co.checkOutDate)}</p>
                    <p>{co.roomInspection}</p>
                    {co.damages && <p>Damage: {co.damages} ({money(co.damageCost)})</p>}
                    <p className="font-medium text-primary">Kept {money(co.depositDeductions)} · To refund {money(co.refundAmount)}</p>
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
