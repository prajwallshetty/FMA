// Checks the settings in the environment before a release: npm run config:check
import "dotenv/config";
import { configChecks } from "../src/lib/config-check";

const checks = configChecks(process.env);
for (const c of checks) console.log(`${c.ok ? "ok     " : c.level === "error" ? "ERROR  " : "warning"} ${c.name}${c.ok ? "" : `: ${c.detail}`}`);
const errors = checks.filter((c) => !c.ok && c.level === "error").length;
console.log(errors ? `${errors} problems must be fixed.` : "Nothing blocks a release.");
if (errors) process.exit(1);
