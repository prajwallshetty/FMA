// Overridable so that shards can run side by side, each with its own server.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
export const E2E_DB_PORT = Number(process.env.E2E_DB_PORT ?? 54331);
export const E2E_SANDBOX = process.env.E2E_SANDBOX ?? ".data/e2e-sandbox";

// chromium, firefox or webkit (Safari). The last two refuse parts of a secure
// site on plain http, so for them the tests go through a local https address.
export const E2E_BROWSER = (process.env.E2E_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit";
export const E2E_HTTPS = process.env.E2E_HTTPS === "1" || E2E_BROWSER !== "chromium";
export const E2E_URL = E2E_HTTPS ? `https://localhost:${E2E_PORT + 500}` : `http://localhost:${E2E_PORT}`;

/** The database behind the server under test. */
export const E2E_DATABASE = process.env.E2E_DATABASE_URL ?? `postgresql://sams:sams@localhost:${E2E_DB_PORT}/sams`;
