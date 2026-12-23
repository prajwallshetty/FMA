// Fails if a credential appears in any file that git would commit. Run in CI,
// and as a pre-commit hook (see README). Prints file and line, never the value.
//   npm run check:secrets
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const RULES: { name: string; pattern: RegExp }[] = [
  // Placeholders, template expressions and the local development credentials are allowed.
  { name: "database URL with password", pattern: /postgres(?:ql)?:\/\/[^\s:@/"'`]+:(?!sams@|PASSWORD@|password@|\*\*\*@|USER:|\$\{)[^\s@/"'`]+@/i },
  { name: "Neon password", pattern: /\bnpg_[A-Za-z0-9]{8,}/ },
  { name: "private key", pattern: new RegExp("-----BEGIN (?:RSA |EC |OPENSSH |)" + "PRIVATE KEY-----") },
  { name: "Stripe key", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9]{20,}/ },
  { name: "AWS access key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Resend key", pattern: /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}/ },
  {
    name: "secret assigned in an env-style file",
    pattern: /^(?:APP_SECRET|CRON_SECRET|DATABASE_URL_UNPOOLED|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|RESEND_API_KEY|MS365_CLIENT_SECRET|TWILIO_AUTH_TOKEN|WHATSAPP_META_TOKEN|WHATSAPP_META_APP_SECRET|WHATSAPP_META_VERIFY_TOKEN|XERO_CLIENT_SECRET|AWS_SECRET_ACCESS_KEY|DOCUSIGN_PRIVATE_KEY_BASE64|DOCUSIGN_WEBHOOK_SECRET|CLEANING_API_KEY|CLEANING_WEBHOOK_SECRET|AUTOMATION_WEBHOOK_SECRET)=\S+/m,
  },
];

const SKIP_DIRS = new Set(["node_modules", ".next", ".data", ".git", "test-results", "playwright-report", "generated"]);
const SELF = path.normalize("scripts/check-secrets.ts");

function committable(): { files: string[]; exact: boolean } {
  try {
    const out = execSync("git ls-files --cached --others --exclude-standard -z", { stdio: ["ignore", "pipe", "ignore"] }).toString();
    return { files: out.split("\0").filter(Boolean), exact: true };
  } catch {
    // Not a git repository yet: approximate .gitignore, which excludes .env* except the example.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) walk(full);
        } else if (!(entry.name.startsWith(".env") && entry.name !== ".env.example")) {
          files.push(path.relative(".", full));
        }
      }
    };
    walk(".");
    return { files, exact: false };
  }
}

function secretFilesIgnored(exact: boolean) {
  const present = [".env", ".env.local", ".env.neon", ".env.production"].filter((f) => {
    try {
      return statSync(f).isFile();
    } catch {
      return false;
    }
  });
  if (!exact) return [];
  return present.filter((f) => {
    try {
      execSync(`git check-ignore -q ${f}`, { stdio: "ignore" });
      return false;
    } catch {
      return true;
    }
  });
}

const { files, exact } = committable();
const findings: string[] = [];
for (const file of files) {
  if (path.normalize(file) === SELF) continue;
  let text: string;
  try {
    const buffer = readFileSync(file);
    if (buffer.includes(0)) continue;
    text = buffer.toString("utf8");
  } catch {
    continue;
  }
  const lines = text.split("\n");
  for (const rule of RULES) {
    lines.forEach((line, index) => {
      if (rule.pattern.test(line)) findings.push(`${file}:${index + 1}  ${rule.name}`);
    });
  }
}
const unignored = secretFilesIgnored(exact);
for (const file of unignored) findings.push(`${file}  holds secrets but is not ignored by git`);

console.log(`Scanned ${files.length} files${exact ? " that git would commit" : " (no git repository yet; .gitignore approximated)"}.`);
if (findings.length > 0) {
  console.error(`Possible secrets found:\n  ${findings.join("\n  ")}\nMove them to an ignored .env file or the hosting platform's secret settings.`);
  process.exit(1);
}
console.log("No secrets found.");
