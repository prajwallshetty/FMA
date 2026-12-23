"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { optionalText, text } from "@/lib/forms/fields";
import { VerificationStatus } from "@/generated/prisma/enums";
import * as service from "./service";

export const runChecks = action({ schema: z.object({}), permission: "settings.manage" }, async (_input, actor) => {
  const s = await service.runDeploymentChecks(actor);
  return `Checks finished: ${s.PASS} passed, ${s.FAIL} failed, ${s.BLOCKED} blocked, ${s.NOT_TESTED} not tested.`;
});

export const recordResult = action(
  {
    schema: z.object({ testId: text(20), status: z.enum(VerificationStatus), actual: text(2000), environment: text(120), failure: optionalText(2000), evidence: optionalText(1000), linkedBug: optionalText(300) }),
    permission: "settings.manage",
  },
  async (input, actor, form) => {
    await service.recordManualResult(actor, input, form.get("file"));
    return "Result saved as manually verified.";
  },
);
