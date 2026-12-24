import "server-only";
import { db } from "@/lib/database/client";
import { DomainError } from "@/lib/errors";

// Fixed-window counters in Postgres, so the count is shared across serverless
// instances. The upsert is a single atomic statement.
export async function incrementCounter(key: string, windowSeconds: number): Promise<number> {
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSeconds}))
    ON CONFLICT ("key") DO UPDATE SET
      "count"   = CASE WHEN "RateLimitBucket"."resetAt" < now() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" < now()
                       THEN now() + make_interval(secs => ${windowSeconds})
                       ELSE "RateLimitBucket"."resetAt" END
    RETURNING "count"`;
  return rows[0].count;
}

export async function readCounter(key: string): Promise<number> {
  const bucket = await db.rateLimitBucket.findUnique({ where: { key } });
  return bucket && bucket.resetAt > new Date() ? bucket.count : 0;
}

/** Gives one attempt back, so that only failures use up a limit. */
export async function refundAttempt(key: string) {
  await db.$executeRaw`UPDATE "RateLimitBucket" SET "count" = "count" - 1 WHERE "key" = ${key} AND "count" > 0`;
}

export async function clearCounter(key: string) {
  await db.rateLimitBucket.deleteMany({ where: { key } });
}

export async function consumeRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  return (await incrementCounter(key, windowSeconds)) <= limit;
}

export async function enforceRateLimit(key: string, limit: number, windowSeconds: number) {
  if (!(await consumeRateLimit(key, limit, windowSeconds))) {
    throw new DomainError("Too many attempts. Please wait a few minutes and try again.");
  }
}
