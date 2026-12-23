import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/database/client";
import { NotFoundError } from "@/lib/errors";
import { inspectAccessToken } from "@/modules/access/service";
import { createApplicationForStudent, submitPublicApplication } from "@/modules/applications/service";
import { archiveLandlord, getLandlord } from "@/modules/landlords/service";
import { archiveProperty, propertyHistory, setRoomStatus, updateProperty } from "@/modules/properties/service";
import { saveSettings, DEFAULT_APPLICATION_FIELDS } from "@/lib/settings";
import { issuePortalToken, makeProperty, makeWorld, resetDatabase } from "../helpers";

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  await resetDatabase();
  w = await makeWorld();
  await saveSettings({ applicationFields: DEFAULT_APPLICATION_FIELDS.map((f) => ({ ...f, required: ["name", "email"].includes(f.key) })) });
});

describe("the public application form", () => {
  const apply = (extra = {}) => submitPublicApplication({ name: "Mallory", email: "student-a@test.local", phone: "+49 151 6666666", addressLine: "Attacker Street 1", emergencyPhone: "+49 151 7777777", ...extra }, null, "7.7.7.7");

  it("never changes an existing student's record, and shows staff what was entered", async () => {
    const before = await db.student.update({ where: { id: w.studentA.id }, data: { phone: "+491515550000", addressLine: "Home 1", status: "ACTIVE" } });
    await apply({ whatsappOptIn: true });
    const after = await db.student.findUniqueOrThrow({ where: { id: w.studentA.id } });
    expect(after).toMatchObject({ name: before.name, phone: before.phone, addressLine: "Home 1", emergencyPhone: null, status: "ACTIVE", whatsappOptIn: false });
    const note = await db.studentNote.findFirstOrThrow({ where: { studentId: w.studentA.id } });
    expect(note.body).toContain("Attacker Street 1");
    expect(note.body).toContain("Mallory");
  });

  it("saves a new applicant with an international phone number and dated WhatsApp consent", async () => {
    await apply({ email: "new@test.local", phone: "0151 6666666", whatsappOptIn: true });
    const student = await db.student.findUniqueOrThrow({ where: { email: "new@test.local" } });
    expect(student).toMatchObject({ phone: "+491516666666", whatsappOptIn: true, status: "APPLICANT" });
    expect(student.whatsappOptInAt).toBeInstanceOf(Date);
  });

  it("rejects a phone number that is not one", async () => {
    await expect(apply({ email: "new@test.local", phone: "call me" })).rejects.toThrow();
  });
});

describe("properties and landlords stay inside each manager's portfolio", () => {
  const input = (landlordId: string, extra = {}) => ({ landlordId, name: "Renamed House", type: "RESIDENCE_HALL" as const, addressLine1: "1 Test Street", city: "Berlin", postcode: "10115", country: "Germany", amenities: [], isListed: true, ...extra });

  it("refuses an unknown or archived landlord when a property is edited", async () => {
    await expect(updateProperty(w.managerA, w.propertyA.id, input("nope"))).rejects.toThrow(/landlord/i);
    await db.landlord.update({ where: { id: w.landlordB.id }, data: { archivedAt: new Date() } });
    await expect(updateProperty(w.admin, w.propertyA.id, input(w.landlordB.id))).rejects.toThrow(/landlord/i);
  });

  it("refuses a duplicate name and postcode when a property is edited", async () => {
    const other = await makeProperty(w.landlordA.id, w.managerA.userId);
    await expect(updateProperty(w.managerA, w.propertyA.id, input(w.landlordA.id, { name: other.name }))).rejects.toThrow(/already exists/);
    await expect(updateProperty(w.managerA, w.propertyA.id, input(w.landlordA.id, { name: w.propertyA.name }))).resolves.toBeUndefined();
  });

  it("shows a manager only their own properties of a shared landlord", async () => {
    await makeProperty(w.landlordA.id, w.managerB.userId);
    expect((await getLandlord(w.managerA, w.landlordA.id)).properties.map((p) => p.id)).toEqual([w.propertyA.id]);
    expect((await getLandlord(w.admin, w.landlordA.id)).properties).toHaveLength(2);
    await db.property.update({ where: { id: w.propertyA.id }, data: { archivedAt: new Date() } });
    await expect(archiveLandlord(w.admin, w.landlordA.id)).rejects.toThrow(/properties first/);
  });

  it("refuses an application for a property the manager cannot see", async () => {
    await expect(createApplicationForStudent(w.managerA, { studentId: w.studentA.id, propertyId: w.propertyB.id })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("switches off a landlord's link when the landlord is archived", async () => {
    const token = await issuePortalToken(w.admin, "LANDLORD", w.landlordA.id);
    await archiveProperty(w.admin, w.propertyA.id);
    await archiveLandlord(w.admin, w.landlordA.id);
    expect((await inspectAccessToken(token, "LANDLORD")).state).not.toBe("active");
    expect(await db.accessToken.count({ where: { landlordId: w.landlordA.id, revokedAt: null } })).toBe(0);
  });

  it("keeps a history of changes to a property and its rooms", async () => {
    await updateProperty(w.managerA, w.propertyA.id, input(w.landlordA.id));
    await setRoomStatus(w.managerA, w.propertyA.rooms[0].id, "MAINTENANCE");
    const history = await propertyHistory(w.managerA, w.propertyA.id);
    expect(history.map((h) => h.action)).toEqual(["room.status_changed", "property.updated"]);
    expect(history[0].detail).toContain("101");
    await expect(propertyHistory(w.managerB, w.propertyA.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
