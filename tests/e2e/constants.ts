// Overridable so that shards can run side by side, each with its own server.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
export const E2E_DB_PORT = Number(process.env.E2E_DB_PORT ?? 54331);
export const E2E_SANDBOX = process.env.E2E_SANDBOX ?? ".data/e2e-sandbox";
