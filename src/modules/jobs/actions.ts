"use server";
import { z } from "zod";
import { action } from "@/lib/forms/action";
import { audit } from "@/lib/audit";
import { runDailyJobs, runDueAutomations } from "./service";

export const runJobsNow = action({ schema: z.object({}), permission: "settings.manage" }, async (_input, actor) => {
  const results = [...(await runDailyJobs({ force: true })), await runDueAutomations()];
  await audit(actor, { action: "jobs.run_manually", entityType: "JobRun" });
  const failed = results.filter((r) => "failed" in r).length;
  return failed ? `${failed} jobs failed. See the job history.` : "All jobs completed.";
});
