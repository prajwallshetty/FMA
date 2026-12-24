import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/forms/form";
import { Panel } from "@/components/layout/page";
import { formatMoney } from "@/lib/format";
import { completeSandboxCheckout } from "@/modules/rent/sandbox-actions";
import { sandboxCheckout } from "@/modules/rent/sandbox";

export const metadata: Metadata = { title: "Test payment" };

// Stands in for the provider's payment page on development and staging only.
export default async function SandboxCheckoutPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const checkout = await sandboxCheckout(ref);
  if (!checkout) notFound();
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <Panel className="max-w-md text-center">
        <p className="mb-3 rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning">Test mode. No money moves.</p>
        <h1 className="font-heading text-2xl font-extrabold text-primary">{formatMoney(checkout.amount, checkout.currency)}</h1>
        {checkout.status === "PENDING" ? (
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <ActionButton action={completeSandboxCheckout} fields={{ ref, outcome: "succeeded" }} size="lg">Pay (test)</ActionButton>
            <ActionButton action={completeSandboxCheckout} fields={{ ref, outcome: "failed" }} variant="outline" size="lg">Decline the card (test)</ActionButton>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">This payment page is closed.</p>
        )}
      </Panel>
    </main>
  );
}
