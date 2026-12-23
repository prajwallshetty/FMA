// Sends a report to a running site, where admins see it in Settings > System verification.
//   VERIFICATION_URL=https://your-site VERIFICATION_TOKEN=... npx tsx scripts/verify/send.ts [report.json]
import { readFileSync } from "node:fs";

async function main() {
  const { VERIFICATION_URL: url, VERIFICATION_TOKEN: token } = process.env;
  if (!url || !token) throw new Error("VERIFICATION_URL and VERIFICATION_TOKEN are required");
  const response = await fetch(`${url.replace(/\/$/, "")}/api/verification`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: readFileSync(process.argv[2] ?? ".data/verification/report.json"),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`The site answered ${response.status}: ${text.slice(0, 300)}`);
  console.log(text);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
