import type { Instrumentation } from "next";
import { logger } from "@/lib/logger";

// Unhandled server errors reach the platform log as structured JSON. Forward
// that log to an alerting service; see docs/DEPLOYMENT.md. The route is logged,
// not the address: /student/<token> would write a working private link into it.
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const digest = error && typeof error === "object" && "digest" in error ? String(error.digest) : undefined;
  logger.error("Unhandled request error", { error, digest, route: context.routePath, kind: context.routeType, method: request.method });
  // Also kept for Settings, System health. The database client only runs on Node.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { recordError } = await import("@/modules/monitoring/errors");
      await recordError({ route: context.routePath, method: request.method, name: error instanceof Error ? error.name : "Error", digest });
    } catch (failure) {
      logger.error("The error could not be recorded", { failure });
    }
  }
};
