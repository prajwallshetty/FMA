"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { id } from "@/lib/forms/fields";
import { erasePersonalData } from "./service";

export const erasePerson = action({ schema: z.object({ id, person: z.enum(["student", "landlord"]) }) }, async (input, actor) => {
  await erasePersonalData(actor, input.person, input.id);
  return "Personal data erased. Invoices, payments and signed agreements were kept.";
});
