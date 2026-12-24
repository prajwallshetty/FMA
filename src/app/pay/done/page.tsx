import type { Metadata } from "next";
import { Panel } from "@/components/layout/page";

export const metadata: Metadata = { title: "Payment" };

export default async function PaymentDonePage({ searchParams }: { searchParams: Promise<{ cancelled?: string }> }) {
  const { cancelled } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <Panel className="max-w-md text-center">
        <h1 className="font-heading text-xl font-extrabold text-primary">{cancelled ? "Payment cancelled" : "Thank you"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {cancelled ? "Nothing was charged." : "Your payment is being confirmed."} Open your personal link again to see your account.
        </p>
      </Panel>
    </main>
  );
}
