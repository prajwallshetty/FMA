// Development seed data only. All people, emails and addresses are fictional.
// Password for every seeded staff account (Admin & Manager): DemoPassword123!
import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { hash } from "@node-rs/argon2";
import { PrismaClient } from "../src/generated/prisma/client";
import { RoleName } from "../src/generated/prisma/enums";
import { seedPermissions } from "./permissions";

const url = process.env.DATABASE_URL ?? "";
if (process.env.NODE_ENV === "production" || !/localhost|127\.0\.0\.1/.test(url)) {
  throw new Error("Refusing to seed: the seed only runs against a local database.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function issueSeedToken(subjectType: "STUDENT" | "LANDLORD", subjectId: string, createdById: string) {
  const rawToken = randomBytes(24).toString("base64url");
  await prisma.accessToken.create({
    data: {
      subjectType,
      studentId: subjectType === "STUDENT" ? subjectId : null,
      landlordId: subjectType === "LANDLORD" ? subjectId : null,
      tokenHash: sha256(rawToken),
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
      createdById,
    },
  });
  return rawToken;
}

async function main() {
  if (await prisma.user.count()) {
    console.log("Database already has users; only permissions were refreshed.");
    await seedPermissions(prisma);
    return;
  }
  await seedPermissions(prisma);

  const passwordHash = await hash("DemoPassword123!", { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id])) as Record<RoleName, string>;
  const perms = Object.fromEntries((await prisma.permission.findMany()).map((p) => [p.key, p.id]));
  const createStaff = (email: string, name: string, role: RoleName, phone?: string) =>
    prisma.user.create({ data: { email, name, phone, passwordHash, emailVerifiedAt: new Date(), roles: { create: { roleId: roles[role] } } } });

  const admin = await createStaff("admin@example.com", "Amara Okafor", "ADMIN");
  const manager = await createStaff("manager@example.com", "Jonas Weber", "MANAGER", "+49 30 5550011");
  const manager2 = await createStaff("manager2@example.com", "Lena Fischer", "MANAGER", "+49 89 5550022");

  // Example per-manager override: manager2 cannot record rent payments or manage contracts.
  for (const deniedKey of ["payments.write", "invoices.write", "contracts.write"] as const) {
    if (perms[deniedKey]) {
      await prisma.managerPermissions.create({
        data: { userId: manager2.id, permissionId: perms[deniedKey], granted: false },
      });
    }
  }

  const landlord = await prisma.landlord.create({
    data: {
      contactName: "Helga Brandt",
      companyName: "Brandt Immobilien GmbH",
      email: "landlord@example.com",
      phone: "+49 30 5550100",
      city: "Berlin",
      country: "Germany",
      bankName: "Deutsche Bank",
      bankAccountHolder: "Brandt Immobilien GmbH",
      bankIban: "DE89370400440532013000",
      bankBic: "COBADEFFXXX",
      paymentNotes: "Monthly settlement on the 5th of each month.",
    },
  });
  const landlord2 = await prisma.landlord.create({
    data: {
      contactName: "Tobias Klein",
      email: "landlord2@example.com",
      phone: "+49 89 5550101",
      city: "Munich",
      country: "Germany",
      bankName: "Commerzbank",
      bankAccountHolder: "Tobias Klein",
      bankIban: "DE44500105175407324931",
      bankBic: "COBADEFFXXX",
    },
  });

  const amenities = ["Wi-Fi", "Laundry room", "Bike storage", "Shared kitchen"];
  const propertySeeds = [
    {
      name: "Spree Campus House",
      type: "RESIDENCE_HALL",
      addressLine1: "Uferstrasse 12",
      city: "Berlin",
      postcode: "10557",
      landlordId: landlord.id,
      managerId: manager.id,
      depositAmount: 70000,
      rentDetails: "Utilities, high-speed Wi-Fi and heating included. Monthly rent due by the 3rd.",
      floors: [["101", "SINGLE", 1, 62000], ["102", "SINGLE", 1, 62000], ["103", "TWIN", 2, 48000], ["201", "ENSUITE", 1, 74000], ["202", "ENSUITE", 1, 74000], ["203", "TWIN", 2, 48000]],
    },
    {
      name: "Mitte Student Flats",
      type: "SHARED_FLAT",
      addressLine1: "Linienstrasse 88",
      city: "Berlin",
      postcode: "10119",
      landlordId: landlord.id,
      managerId: manager.id,
      depositAmount: 55000,
      rentDetails: "Shared kitchen & weekly hallway cleaning included.",
      floors: [["A1", "SHARED", 3, 41000], ["A2", "SHARED", 3, 41000], ["B1", "DOUBLE", 2, 52000]],
    },
    {
      name: "Isar Residence",
      type: "STUDIO_BUILDING",
      addressLine1: "Erhardtstrasse 5",
      city: "Munich",
      postcode: "80469",
      landlordId: landlord2.id,
      managerId: manager2.id,
      depositAmount: 90000,
      rentDetails: "Private studio apartments, electricity billed quarterly if above fair-use cap.",
      floors: [["S1", "STUDIO", 1, 89000], ["S2", "STUDIO", 1, 89000], ["S3", "STUDIO", 1, 92000]],
    },
  ] as const;

  const properties = [];
  for (const seed of propertySeeds) {
    properties.push(
      await prisma.property.create({
        data: {
          landlordId: seed.landlordId,
          name: seed.name,
          type: seed.type,
          addressLine1: seed.addressLine1,
          city: seed.city,
          postcode: seed.postcode,
          country: "Germany",
          description: `${seed.name} offers furnished student rooms close to public transport.`,
          rentDetails: seed.rentDetails,
          depositAmount: seed.depositAmount,
          amenities,
          staff: { create: { userId: seed.managerId } },
          rooms: {
            create: seed.floors.map(([roomNumber, type, capacity, monthlyRent]) => ({
              roomNumber,
              type,
              capacity,
              monthlyRent,
              status: "AVAILABLE",
              amenities: ["Desk", "Wardrobe"],
              beds: { create: Array.from({ length: capacity }, (_, i) => ({ label: `Bed ${i + 1}` })) },
            })),
          },
        },
      }),
    );
  }

  const names = ["Sofia Rossi", "Liam Murphy", "Noah Schmidt", "Aisha Khan", "Mateo Garcia", "Emma Larsen", "Yuki Tanaka", "Omar Haddad", "Chloe Martin", "Lucas Silva", "Priya Nair", "Hannah Vogel"];
  const institutions = ["Humboldt University", "TU Berlin", "LMU Munich", "Freie Universitaet Berlin"];
  const students = [];
  for (const [i, name] of names.entries()) {
    const email = i === 0 ? "student@example.com" : i === 1 ? "student2@example.com" : `${name.split(" ")[0].toLowerCase()}@example.com`;
    students.push(
      await prisma.student.create({
        data: {
          name,
          email,
          phone: `+4915155500${String(i).padStart(2, "0")}`,
          institution: institutions[i % institutions.length],
          courseOfStudy: ["Computer Science", "Medicine", "Law", "Economics"][i % 4],
          dateOfBirth: day(`200${i % 6}-0${(i % 8) + 1}-15`),
          nationality: ["Italian", "Irish", "German", "Pakistani"][i % 4],
          city: "Berlin",
          country: "Germany",
          emergencyName: "Parent Contact",
          emergencyPhone: "+49 30 5550199",
          emergencyRelation: "Parent",
        },
      }),
    );
  }

  const rentalTemplate = await prisma.documentTemplate.create({
    data: {
      name: "Standard Student Rental Agreement",
      category: "RENTAL_AGREEMENT",
      bodyText:
        "RESIDENTIAL STUDENT ACCOMMODATION AGREEMENT ({{reference}})\nOrganization: {{organization}}\nStudent: {{student_name}} ({{student_email}})\nProperty: {{property_name}}, {{property_address}}\nRoom & Bed: {{room}} / {{bed}}\nTerm: {{start_date}} to {{end_date}}\nMonthly Rent: {{monthly_rent}}\n\nThe student agrees to keep the room in good condition, follow house rules, complete assigned cleaning rotations, and settle rent by the due date.",
      isActive: true,
      createdById: admin.id,
    },
  });
  await prisma.documentTemplate.create({
    data: {
      name: "Landlord Management Mandate",
      category: "LANDLORD_AGREEMENT",
      bodyText:
        "LANDLORD MANAGEMENT AGREEMENT ({{reference}})\nOrganization: {{organization}}\nLandlord: {{landlord_name}} ({{landlord_email}})\nProperty: {{property_name}}, {{property_address}}\n\nFind Me Accommodation acts as appointed accommodation manager for student placements, rent collection and property inspections.",
      isActive: true,
      createdById: admin.id,
    },
  });

  const now = new Date();
  const monthStart = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const allBeds = await prisma.bed.findMany({ include: { room: { include: { property: true } } }, orderBy: [{ room: { propertyId: "asc" } }, { room: { roomNumber: "asc" } }, { label: "asc" }] });
  const beds = allBeds.filter((_, i) => i % 2 === 0);

  let number = 0;
  const seq = async (name: string, prefix: string) => {
    const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT nextval('"${name}"') AS n`);
    return `${prefix}-${now.getUTCFullYear()}-${String(n).padStart(6, "0")}`;
  };

  for (let i = 0; i < 8; i++) {
    const student = students[i];
    const bed = beds[i];
    const start = monthStart(-5 - (i % 3));
    const end = monthStart(8);
    const application = await prisma.studentApplication.create({
      data: {
        studentId: student.id,
        propertyId: bed.room.propertyId,
        preferredLocation: bed.room.property.city,
        budget: bed.room.monthlyRent + 5000,
        expectedDuration: "12 months",
        moveInDate: start,
        moveOutDate: end,
        status: i === 7 ? "AGREEMENT_SENT" : "ACTIVE",
        submittedAt: start,
        decidedAt: start,
        reviewedById: manager.id,
      },
    });
    const allocation = await prisma.roomAllocation.create({
      data: {
        studentId: student.id,
        bedId: bed.id,
        applicationId: application.id,
        startDate: start,
        endDate: end,
        status: i === 7 ? "RESERVED" : "ACTIVE",
        createdById: manager.id,
      },
    });
    const agreement = await prisma.rentalAgreement.create({
      data: {
        allocationId: allocation.id,
        studentId: student.id,
        propertyId: bed.room.propertyId,
        reference: await seq("agreement_number_seq", "AGR"),
        startDate: start,
        endDate: end,
        monthlyRent: bed.room.monthlyRent,
        depositAmount: bed.room.monthlyRent,
        terms: rentalTemplate.bodyText ?? "",
        status: i === 7 ? "DRAFT" : "ACTIVE",
      },
    });
    await prisma.deposit.create({
      data: {
        studentId: student.id,
        propertyId: bed.room.propertyId,
        rentalAgreementId: agreement.id,
        amount: bed.room.monthlyRent,
        amountPaid: bed.room.monthlyRent,
        status: "HELD",
        paidAt: start,
      },
    });

    const contractRef = await seq("contract_number_seq", "CTR");
    const contract = await prisma.contract.create({
      data: {
        rentalAgreementId: agreement.id,
        studentId: student.id,
        propertyId: bed.room.propertyId,
        templateId: rentalTemplate.id,
        type: "STUDENT_ACCOMMODATION",
        reference: contractRef,
        title: `Student Rental Agreement (${agreement.reference})`,
        terms: rentalTemplate.bodyText ?? "",
        status: i === 7 ? "SENT" : "SIGNED",
        envelopeId: `seed_env_${i}`,
        sentAt: start,
        signedAt: i === 7 ? null : start,
      },
    });

    if (i < 7) {
      await prisma.signature.create({
        data: {
          contractId: contract.id,
          signerType: "STUDENT",
          studentId: student.id,
          signerName: student.name,
          signerEmail: student.email,
          signatureText: student.name,
          verificationMethod: "EMAIL_OTP",
          verifiedAt: start,
          signedAt: start,
          status: "SIGNED",
        },
      });
    } else {
      await prisma.signature.create({
        data: {
          contractId: contract.id,
          signerType: "STUDENT",
          studentId: student.id,
          signerName: student.name,
          signerEmail: student.email,
          status: "PENDING",
        },
      });
    }

    if (i < 6) {
      await prisma.checkIn.create({
        data: {
          studentId: student.id,
          allocationId: allocation.id,
          propertyId: bed.room.propertyId,
          roomId: bed.roomId,
          bedId: bed.id,
          conductedById: manager.id,
          checkInDate: start,
          roomCondition: "Clean, freshly painted, desk and mattress in good order.",
          inventory: [
            { item: "Bed and mattress", condition: "Good", quantity: 1 },
            { item: "Desk and chair", condition: "Good", quantity: 1 },
            { item: "Room keys", condition: "Good", quantity: 1 },
          ],
          depositConfirmed: true,
          signedDocsVerified: true,
          acknowledgedByStudent: i < 5,
          acknowledgedAt: i < 5 ? start : null,
        },
      });
    }

    const schedule = await prisma.rentSchedule.create({
      data: { rentalAgreementId: agreement.id, studentId: student.id, monthlyAmount: bed.room.monthlyRent, startDate: start, endDate: end },
    });
    await prisma.student.update({ where: { id: student.id }, data: { status: i === 7 ? "APPROVED" : "ACTIVE" } });

    if (bed.room.capacity === 1) {
      await prisma.room.update({ where: { id: bed.roomId }, data: { status: i === 7 ? "RESERVED" : "OCCUPIED" } });
    }

    if (i === 7) continue;

    for (let m = start; m <= monthStart(0); m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
      const current = m.getTime() === monthStart(0).getTime();
      const unpaid = current && i % 3 === 0;
      const partial = current && i % 3 === 1;
      const amount = bed.room.monthlyRent;
      const amountPaid = unpaid ? 0 : partial ? Math.floor(amount / 2) : amount;
      const invoice = await prisma.invoice.create({
        data: {
          number: await seq("invoice_number_seq", "INV"),
          studentId: student.id,
          propertyId: bed.room.propertyId,
          rentScheduleId: schedule.id,
          description: `Rent ${m.toISOString().slice(0, 7)} - ${bed.room.property.name}`,
          periodStart: m,
          periodEnd: new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)),
          issueDate: new Date(m.getTime() - 7 * 86_400_000),
          dueDate: m,
          amount,
          amountPaid,
          status: amountPaid >= amount ? "PAID" : "OVERDUE",
        },
      });
      if (amountPaid > 0) {
        await prisma.payment.create({
          data: {
            invoiceId: invoice.id,
            studentId: student.id,
            amount: amountPaid,
            method: number++ % 2 ? "CARD" : "BANK_TRANSFER",
            paidAt: new Date(m.getTime() + (i + 1) * 86_400_000),
            receiptNumber: await seq("receipt_number_seq", "RCT"),
            recordedById: manager.id,
          },
        });
      }
    }
  }

  const pending = [
    [students[8], properties[0], "SUBMITTED"],
    [students[9], properties[1], "UNDER_REVIEW"],
    [students[10], properties[2], "ADDITIONAL_INFO_REQUIRED"],
    [students[11], properties[0], "APPROVED"],
  ] as const;
  for (const [student, property, status] of pending) {
    await prisma.studentApplication.create({
      data: {
        studentId: student.id,
        propertyId: property.id,
        preferredLocation: property.city,
        budget: 70000,
        expectedDuration: "1 semester",
        preferredRoom: "SINGLE",
        moveInDate: monthStart(1),
        moveOutDate: monthStart(13),
        message: "I am starting my degree next term and would like a quiet room.",
        status,
        submittedAt: new Date(),
        infoRequest: status === "ADDITIONAL_INFO_REQUIRED" ? "Please upload proof of enrolment." : null,
        decidedAt: status === "APPROVED" ? new Date() : null,
      },
    });
    await prisma.student.update({ where: { id: student.id }, data: { status: status === "APPROVED" ? "APPROVED" : "APPLICANT" } });
  }

  await prisma.cleaningSchedule.create({
    data: {
      propertyId: properties[0].id,
      title: "Weekly Common Area & Room Rotation",
      frequency: "WEEKLY",
      nextDueAt: new Date(now.getTime() + 7 * 86_400_000),
      checklist: ["Floor vacuumed & mopped", "Bathroom sanitized", "Kitchen counters wiped", "Bins emptied"],
      isActive: true,
      createdById: admin.id,
    },
  });

  const checklist = ["Floor cleaned", "Bathroom cleaned", "Dust removed", "Windows cleaned", "Bins emptied", "Furniture checked"];
  const rooms = await prisma.room.findMany({ take: 6, orderBy: { roomNumber: "asc" } });
  const statuses = ["ASSIGNED", "SCHEDULED", "COMPLETED", "VERIFIED", "COMPLETED", "MISSED"] as const;
  for (const [i, room] of rooms.entries()) {
    const taskStatus = statuses[i];
    await prisma.cleaningTask.create({
      data: {
        propertyId: room.propertyId,
        roomId: room.id,
        studentId: students[i].id,
        createdById: manager.id,
        title: `Room ${room.roomNumber} student cleaning`,
        instructions: "Follow standard cleaning checklist and upload completion photo if requested.",
        scheduledFor: new Date(now.getTime() + (i - 2) * 86_400_000),
        status: taskStatus,
        completedAt: taskStatus === "COMPLETED" || taskStatus === "VERIFIED" ? new Date(now.getTime() - i * 3_600_000) : null,
        verifiedAt: taskStatus === "VERIFIED" ? new Date() : null,
        verifiedById: taskStatus === "VERIFIED" ? manager.id : null,
        missedReason: taskStatus === "MISSED" ? "Room was not cleaned on scheduled inspection day." : null,
        checklist: { create: checklist.map((label, position) => ({ label, position, isDone: taskStatus === "COMPLETED" || taskStatus === "VERIFIED" })) },
      },
    });
  }

  const issues = [
    ["PLUMBING", "Shower drains slowly", "REPORTED", "HIGH", null],
    ["ELECTRICAL", "Desk lamp socket not working", "REVIEWED", "MEDIUM", "Maintenance Technician"],
    ["INTERNET", "Wi-Fi drops every evening", "IN_PROGRESS", "MEDIUM", "IT Support"],
    ["HEATING", "Radiator stays cold", "IN_PROGRESS", "URGENT", "Heating Contractor"],
    ["FURNITURE", "Wardrobe door hinge broken", "RESOLVED", "LOW", "Housekeeping"],
  ] as const;
  for (const [i, [category, title, status, priority, responsibility]] of issues.entries()) {
    const bed = beds[i];
    await prisma.maintenanceRequest.create({
      data: {
        propertyId: bed.room.propertyId,
        roomId: bed.roomId,
        studentId: students[i].id,
        category,
        title,
        description: `${title}. Noticed this week.`,
        status,
        priority,
        resolvedAt: status === "RESOLVED" ? new Date() : null,
        events: { create: { type: "STATUS_CHANGE", message: "Request reported by student" } },
        assignments: responsibility ? { create: { technicianName: `Karl Bauer (${responsibility})`, technicianPhone: "+49 30 5550155" } } : undefined,
      },
    });
  }

  const today = new Date();
  const visit = (roomId: string | null, propertyId: string, type: "ROUTINE" | "SAFETY" | "CLEANLINESS", days: number) => ({ roomId, propertyId, type, scheduledFor: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, 10)), createdById: manager.id });
  await prisma.roomInspection.create({
    data: { ...visit(beds[0].roomId, beds[0].room.propertyId, "ROUTINE", 5), message: "Please make sure we can reach the heating and the windows.", checklist: ["Walls, floor and ceiling", "Windows and blinds", "Heating", "Lights and sockets", "Water and drains", "Furniture"].map((label) => ({ label, ok: null })) },
  });
  await prisma.roomInspection.create({
    data: {
      ...visit(null, beds[0].room.propertyId, "SAFETY", -12), status: "COMPLETED", result: "ACTION_NEEDED", completedAt: new Date(), completedById: manager.id, findings: "Escape routes clear: Bicycles in the hallway on the first floor.",
      checklist: [{ label: "Smoke detector present and working", ok: true }, { label: "Escape routes clear", ok: false, note: "Bicycles in the hallway on the first floor." }, { label: "Fire extinguisher in date", ok: true }],
    },
  });

  const studentToken = await issueSeedToken("STUDENT", students[0].id, admin.id);
  const landlordToken = await issueSeedToken("LANDLORD", landlord.id, admin.id);
  console.log("Seed complete.");
  console.log("  Admin login:   admin@example.com / DemoPassword123!");
  console.log("  Manager login: manager@example.com / DemoPassword123!");
  console.log(`  Student portal sample:  /student/${studentToken}`);
  console.log(`  Landlord portal sample: /landlord/${landlordToken}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
