import Stripe from "stripe";
import { env } from "./env";

/**
 * One Stripe client, using your own Stripe account's secret key (or a restricted key).
 * Tests swap in a fake with setStripeForTests().
 */
let client: Stripe | undefined;

export function getStripe(): Stripe {
  if (!client) {
    client = new Stripe(env.stripeSecretKey, {
      appInfo: { name: "Paymend", version: "1.0.0", url: "https://github.com/amancollective/paymend" },
      maxNetworkRetries: 2,
    });
  }
  return client;
}

export function setStripeForTests(fake: unknown) {
  client = fake as Stripe;
}

export function idOf(x: string | { id: string } | null | undefined): string | null {
  if (!x) return null;
  return typeof x === "string" ? x : x.id;
}

/** "live" for sk_live_/rk_live_ keys, "test" for test-mode keys. */
export function keyMode(key: string): "live" | "test" | "unknown" {
  if (/^(sk|rk)_live_/.test(key)) return "live";
  if (/^(sk|rk)_test_/.test(key)) return "test";
  return "unknown";
}

export type { Stripe };
