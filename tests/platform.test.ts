import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { POST as webhook } from "@/app/api/webhooks/stripe/route";
import { GET as cronTick } from "@/app/api/cron/tick/route";
import { getDb, schema } from "@/lib/db";
import { authenticate, businessForUser, createPasswordReset, createSession, createUserWithBusiness, hasAnyUser, resetPassword, userForSessionToken } from "@/lib/auth";
import { keyMode } from "@/lib/stripe";
import { runExpiryWarningsForBusiness, shouldWarn } from "@/lib/recovery/expiry";
import { findUpdateTarget } from "@/lib/recovery/card-update";
import type { FakeStripe } from "./fake-stripe";
import { emails, freshWorld, makeBusiness, postWebhook } from "./helpers";

let stripe: FakeStripe;
beforeEach(async () => {
  ({ stripe } = await freshWorld());
});

describe("one business per install", () => {
  it("creates the business on the first sign-up and adds teammates to it", async () => {
    expect(await hasAnyUser()).toBe(false);
    const first = await createUserWithBusiness({ email: "owner@saas.test", password: "correct horse battery", name: "Sam", businessName: "Acme" });
    expect(await hasAnyUser()).toBe(true);
    const mate = await createUserWithBusiness({ email: "mate@saas.test", password: "correct horse battery", name: "Kim" });
    expect(mate.businessId).toBe(first.businessId);
    expect((await businessForUser(mate.userId))?.id).toBe(first.businessId);
    const db = await getDb();
    expect(await db.select().from(schema.businesses)).toHaveLength(1);
    await expect(
      createUserWithBusiness({ email: "OWNER@saas.test", password: "correct horse battery", name: "Again" }),
    ).rejects.toThrow(/already exists/);
  });

  it("needs a business name from the first person", async () => {
    await expect(createUserWithBusiness({ email: "a@saas.test", password: "correct horse battery", name: "A" })).rejects.toThrow(/business name/);
  });

  it("tells test keys from live keys", () => {
    expect(keyMode("sk_test_abc")).toBe("test");
    expect(keyMode("rk_live_abc")).toBe("live");
    expect(keyMode("nonsense")).toBe("unknown");
  });
});

describe("webhook endpoint", () => {
  it("rejects events signed with another secret", async () => {
    await makeBusiness();
    const ev = { id: "evt_x", object: "event", type: "invoice.payment_failed", created: 1, data: { object: {} } };
    const res = await postWebhook(webhook, stripe, ev, "whsec_someone_else");
    expect(res.status).toBe(400);
  });
});

describe("scheduler endpoint", () => {
  it("requires the cron secret", async () => {
    expect((await cronTick(new Request("http://localhost/api/cron/tick"))).status).toBe(401);
    const ok = await cronTick(new Request("http://localhost/api/cron/tick?expiry=1", { headers: { authorization: "Bearer test-cron-secret" } }));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.ok).toBe(true);
    expect(body.expiry).not.toBeNull();
  });
});

describe("card-expiry warnings", () => {
  it("warns within 30 days of expiry, once per card", async () => {
    expect(shouldWarn(12, 2026, new Date("2026-12-12T00:00:00Z"))).toBe(true);
    expect(shouldWarn(3, 2027, new Date("2026-12-12T00:00:00Z"))).toBe(false);
    expect(shouldWarn(11, 2026, new Date("2026-12-12T00:00:00Z"))).toBe(false); // already expired

    const { business } = await makeBusiness();
    stripe.subscriptionsStore.set("sub_e", {
      id: "sub_e",
      status: "active",
      customer: { id: "cus_e", email: "pat@customer.test", name: "Pat Lee", invoice_settings: { default_payment_method: null } },
      default_payment_method: { id: "pm_old", card: { exp_month: 12, exp_year: 2026, last4: "4242" } },
    } as never);
    const now = new Date("2026-12-12T09:00:00Z");
    expect((await runExpiryWarningsForBusiness(business, now)).sent).toBe(1);
    expect((await runExpiryWarningsForBusiness(business, now)).sent).toBe(0);
    const [mail] = await emails();
    expect(mail.subject).toBe("Your card for Acme Analytics expires soon");
    expect(mail.text).toContain("ending in 4242");
    expect(mail.text).toContain("December 2026");

    const token = mail.text.match(/\/u\/([A-Za-z0-9_-]+)/)![1];
    const target = await findUpdateTarget(token);
    expect(target?.kind).toBe("expiry");
    expect(target?.customerId).toBe("cus_e");
  });
});

describe("accounts", () => {
  it("logs in, keeps a session, and resets a password", async () => {
    const { userId } = await makeBusiness();
    const db = await getDb();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(await authenticate(u.email, "wrong password")).toBeNull();
    expect((await authenticate(u.email.toUpperCase(), "correct horse battery"))?.id).toBe(userId);

    const s = await createSession(userId);
    expect((await userForSessionToken(s.token))?.id).toBe(userId);
    expect(await userForSessionToken("nope")).toBeNull();

    const reset = (await createPasswordReset(u.email))!;
    expect(await resetPassword(reset.token, "a brand new password")).toBe(userId);
    expect(await resetPassword(reset.token, "again again again")).toBeNull(); // single use
    expect(await userForSessionToken(s.token)).toBeNull(); // signed out everywhere
    expect(await authenticate(u.email, "a brand new password")).not.toBeNull();
    expect(await createPasswordReset("nobody@x.test")).toBeNull();
  });
});
