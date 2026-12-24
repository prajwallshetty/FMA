import "server-only";
import { DomainError } from "@/lib/errors";
import { env, sandboxAllowed, hasEnv, requireEnv } from "@/lib/env";
import { isoDate } from "@/lib/format";
import { fetchWithRetry, ProviderError } from "./http";
import { sandboxRecord } from "./sandbox";

export type AccountingInvoice = { number: string; contact: string; description: string; amount: number; currency: string; issueDate: Date; dueDate: Date };
export type AccountingPayment = { receiptNumber: string; invoiceNumber: string; amount: number; currency: string; paidAt: Date };

export interface AccountingProvider {
  key: "xero" | "datev" | "sandbox";
  // True when this provider pushes records to a remote system. DATEV is file based.
  pushes: boolean;
  sync(invoices: AccountingInvoice[], payments: AccountingPayment[]): Promise<void>;
}

async function xeroToken() {
  const basic = Buffer.from(`${requireEnv("XERO_CLIENT_ID")}:${requireEnv("XERO_CLIENT_SECRET")}`).toString("base64");
  const response = await fetchWithRetry("xero", "https://identity.xero.com/connect/token", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}` },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "accounting.transactions accounting.contacts" }),
  });
  const { access_token } = (await response.json()) as { access_token?: string };
  if (!access_token) throw new ProviderError("xero", "no access token returned");
  return access_token;
}

const decimal = (minor: number) => (minor / 100).toFixed(2);

const xero: AccountingProvider = {
  key: "xero",
  pushes: true,
  async sync(invoices, payments) {
    const headers = { Authorization: `Bearer ${await xeroToken()}`, "Content-Type": "application/json", Accept: "application/json" };
    if (invoices.length > 0) {
      await fetchWithRetry("xero", "https://api.xero.com/api.xro/2.0/Invoices", {
        method: "POST",
        headers,
        body: JSON.stringify({
          Invoices: invoices.map((i) => ({
            Type: "ACCREC",
            InvoiceNumber: i.number,
            Contact: { Name: i.contact },
            Date: isoDate(i.issueDate),
            DueDate: isoDate(i.dueDate),
            CurrencyCode: i.currency,
            Status: "AUTHORISED",
            LineItems: [{ Description: i.description, Quantity: 1, UnitAmount: decimal(i.amount), AccountCode: env("XERO_REVENUE_ACCOUNT") ?? "200" }],
          })),
        }),
      });
    }
    if (payments.length > 0) {
      await fetchWithRetry("xero", "https://api.xero.com/api.xro/2.0/Payments", {
        method: "POST",
        headers,
        body: JSON.stringify({
          Payments: payments.map((p) => ({
            Invoice: { InvoiceNumber: p.invoiceNumber },
            Account: { Code: env("XERO_BANK_ACCOUNT") ?? "090" },
            Date: isoDate(p.paidAt),
            Amount: decimal(p.amount),
            Reference: p.receiptNumber,
          })),
        }),
      });
    }
  },
};

const datev: AccountingProvider = { key: "datev", pushes: false, async sync() {} };

const sandbox: AccountingProvider = {
  key: "sandbox",
  pushes: true,
  async sync(invoices, payments) {
    // Records marked as synced are never sent again, so production must not simulate it.
    if (!sandboxAllowed()) throw new DomainError("No accounting system is connected, so nothing was synced.");
    await sandboxRecord("accounting", { invoices: invoices.length, payments: payments.length });
  },
};

export function getAccounting(): AccountingProvider {
  const provider = env("ACCOUNTING_PROVIDER");
  if (provider === "xero" && hasEnv("XERO_CLIENT_ID", "XERO_CLIENT_SECRET")) return xero;
  if (provider === "datev") return datev;
  return sandbox;
}

// Simplified bookings CSV for an accountant. This is not the certified
// DATEV EXTF header format; see docs/INTEGRATIONS.md.
export function datevCsv(payments: (AccountingPayment & { contact: string })[]) {
  const rows = payments.map((p) =>
    [decimal(p.amount).replace(".", ","), "H", p.currency, isoDate(p.paidAt), p.receiptNumber, p.invoiceNumber, p.contact]
      .map((c) => `"${String(c).replace(/"/g, '""')}"`)
      .join(";"),
  );
  return ["Umsatz;Soll/Haben;Waehrung;Belegdatum;Belegfeld1;Belegfeld2;Buchungstext", ...rows].join("\r\n");
}
