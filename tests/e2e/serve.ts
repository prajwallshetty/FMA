import { execSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import path from "node:path";
import { Client } from "pg";
import { startDatabase } from "../../scripts/dev-db";
import { E2E_DB_PORT, E2E_HTTPS, E2E_PORT, E2E_SANDBOX, E2E_URL } from "./constants";

// E2E_DATABASE_URL reuses a running local server instead of starting one. The
// database is emptied first, so only a local one named *_e2e is accepted.
async function emptyDatabase(url: string) {
  const { hostname, pathname } = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(hostname) || !/_e2e\d*$/.test(pathname)) {
    throw new Error(`Refusing to empty ${hostname}${pathname}: E2E needs a local database named *_e2e`);
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await client.end();
}

/** An https address in front of the server, as a hosting provider would add. The certificate is made on the spot. */
function addHttps() {
  const dir = path.resolve(`${E2E_SANDBOX}-cert`);
  mkdirSync(dir, { recursive: true });
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout "${dir}/key.pem" -out "${dir}/cert.pem"`, { stdio: "pipe" });
  createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (incoming, outgoing) => {
    const forwarded = request({ port: E2E_PORT, method: incoming.method, path: incoming.url, headers: { ...incoming.headers, "x-forwarded-proto": "https" } }, (answer) => {
      outgoing.writeHead(answer.statusCode!, answer.rawHeaders);
      answer.pipe(outgoing);
    });
    forwarded.on("error", () => outgoing.destroy());
    incoming.pipe(forwarded);
  }).listen(Number(new URL(E2E_URL).port));
}

async function main() {
  if (E2E_HTTPS) addHttps();
  const dir = path.resolve(`.data/postgres-e2e-${E2E_DB_PORT}`);
  rmSync(dir, { recursive: true, force: true });
  rmSync(E2E_SANDBOX, { recursive: true, force: true });
  const external = process.env.E2E_DATABASE_URL;
  if (external) await emptyDatabase(external);
  const pg = external ? null : await startDatabase(dir, E2E_DB_PORT);
  const databaseUrl = external ?? `postgresql://sams:sams@localhost:${E2E_DB_PORT}/sams`;
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    DATABASE_URL_UNPOOLED: databaseUrl,
    APP_URL: E2E_URL,
    APP_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e",
    CRON_SECRET: "e2e-cron-secret",
    SANDBOX_DIR: E2E_SANDBOX,
    ALLOW_SANDBOX: "true",
    VERIFICATION_TOKEN: "e2e-verification-token-e2e-verification",
  };
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });
  execSync("npx tsx prisma/seed.ts", { env, stdio: "pipe" });
  const nextBin = path.resolve("node_modules/next/dist/bin/next");
  const server = spawn(process.execPath, [nextBin, "start", "-p", String(E2E_PORT)], { env: { ...env, NODE_ENV: "production" }, stdio: "inherit" });
  const stop = async () => {
    server.kill();
    await pg?.stop();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

void main();
