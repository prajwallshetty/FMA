"use server";
import { cookies } from "next/headers";
import { z } from "zod";
import { publicAction } from "@/lib/forms/action";
import { text } from "@/lib/forms/fields";
import { DomainError } from "@/lib/errors";
import { PAY_RETURN_COOKIE, payReturnPath } from "./pay-return";
import { reportSandboxOutcome } from "./sandbox";

export const completeSandboxCheckout = publicAction(z.object({ ref: text(200), outcome: z.enum(["succeeded", "failed"]) }), async ({ ref, outcome }) => {
  if (!(await reportSandboxOutcome(ref, outcome))) throw new DomainError("This payment page is closed.");
  return { redirect: payReturnPath((await cookies()).get(PAY_RETURN_COOKIE)?.value) };
});
