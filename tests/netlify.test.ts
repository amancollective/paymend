import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as webhook } from "@/app/api/webhooks/stripe/route";
import { runDue } from "@/lib/recovery/engine";
import retryTick, { config as retryConfig } from "../netlify/functions/retry-tick.mjs";
import expiryTick, { config as expiryConfig } from "../netlify/functions/expiry-tick.mjs";
import type { FakeStripe } from "./fake-stripe";
import { stripeEvent, freshWorld, makeBusiness, postWebhook, recoveryFor } from "./helpers";

describe("Netlify scheduled functions", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
  });

  it("run on the right schedules", () => {
    expect(retryConfig.schedule).toBe("*/30 * * * *");
    expect(expiryConfig.schedule).toBe("0 15 * * *");
  });

  it("call the app's tick endpoint with the cron secret", async () => {
    process.env.APP_URL = "https://app.example.test/";
    process.env.CRON_SECRET = "s3cret";
    const calls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get("authorization") });
      return new Response('{"ok":true}', { status: 200 });
    });
    expect((await retryTick()).status).toBe(200);
    expect((await expiryTick()).status).toBe(200);
    expect(calls).toEqual([
      { url: "https://app.example.test/api/cron/tick", auth: "Bearer s3cret" },
      { url: "https://app.example.test/api/cron/tick?expiry=1", auth: "Bearer s3cret" },
    ]);
  });

  it("do nothing when not configured", async () => {
    delete process.env.APP_URL;
    delete process.env.URL;
    delete process.env.CRON_SECRET;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect((await retryTick()).status).toBe(500);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("time budget for a run", () => {
  let stripe: FakeStripe;
  beforeEach(async () => {
    ({ stripe } = await freshWorld());
  });

  it("leaves work for the next run once the budget is spent", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_budget", customer: "cus_1", declineCode: "do_not_honor", amount_due: 4900, amount_remaining: 4900 });
    const t0 = new Date("2026-12-09T08:30:00Z");
    const inv = stripe.invoicesStore.get("in_budget")!;
    await postWebhook(webhook, stripe, stripeEvent("invoice.payment_failed", { ...inv }, t0), "whsec_test");

    const later = new Date("2026-12-10T14:05:00Z");
    const skipped = await runDue(later, 200, -1);
    expect(skipped).toMatchObject({ due: 1, processed: 0, deferred: 1 });
    expect((await recoveryFor("in_budget")).attempts).toBe(0);

    stripe.queuePay("in_budget", { ok: true });
    const done = await runDue(later);
    expect(done).toMatchObject({ due: 1, processed: 1, deferred: 0 });
    expect((await recoveryFor("in_budget")).status).toBe("recovered");
  });
});
