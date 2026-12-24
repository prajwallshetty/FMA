import type { VerificationMethod } from "@/generated/prisma/enums";

export const METHOD_LABEL: Record<VerificationMethod, string> = {
  AUTOMATED: "Automated test",
  DEPLOYMENT_CHECK: "Live check",
  MANUAL: "Manually verified",
};
