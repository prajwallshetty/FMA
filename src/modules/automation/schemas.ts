import { z } from "zod";
import type { AutomationAction, Condition } from "./definitions";

// How conditions and actions are checked when they are read back from the database.
export const conditionSchema: z.ZodType<Condition> = z.object({ field: z.string(), op: z.enum(["gte", "lte", "eq", "neq"]), value: z.union([z.string(), z.number()]) });
export const actionSchema: z.ZodType<AutomationAction> = z.object({ to: z.enum(["student", "managers", "landlord"]), title: z.string(), body: z.string(), email: z.boolean(), whatsapp: z.boolean() });
