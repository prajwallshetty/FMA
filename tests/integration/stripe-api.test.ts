import { describe, expect, it, vi } from "vitest";
import { getPaymentGateway } from "@/lib/integrations/payments";

// Stripe's own API mock checks every request against Stripe's published API
// description, so a wrong field name or type fails here without an account.
// Run it with: docker run -p 12111:12111 stripe/stripe-mock, then STRIPE_MOCK_PORT=12111.
const port = process.env.STRIPE_MOCK_PORT;

vi.mock("stripe", async (original) => {
  const { default: Real } = await original<typeof import("stripe")>();
  return {
    default: class extends Real {
      constructor(key: string, config?: ConstructorParameters<typeof Real>[1]) {
        super(key, { ...config, host: "127.0.0.1", port: Number(process.env.STRIPE_MOCK_PORT), protocol: "http" });
      }
    },
  };
});

describe.skipIf(!port)("requests to the Stripe API", () => {
  it("are accepted by Stripe's API description", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_123");
    const gateway = getPaymentGateway();
    expect(gateway.key).toBe("STRIPE");
    const checkout = await gateway.createCheckout({ transactionId: "tx_1", description: "Invoice INV-1", amount: 25000, currency: "EUR", customerEmail: "student@test.local" });
    expect(checkout.providerRef).toMatch(/^cs_/);
    expect(checkout.url).toMatch(/^https:/);
    await expect(gateway.cancelCheckout(checkout.providerRef)).resolves.toMatch(/cancelled|completed/);
    await expect(gateway.listPaid(new Date(Date.now() - 86_400_000))).resolves.toBeInstanceOf(Array);
    await expect(gateway.refund(checkout.providerRef, 100, "key-1")).resolves.toBeUndefined();
  });
});
