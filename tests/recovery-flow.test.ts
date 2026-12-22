import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { POST as webhook } from "@/app/api/webhooks/stripe/route";
import { getDb, schema } from "@/lib/db";
import { runDue } from "@/lib/recovery/engine";
import { completeCardUpdate, createSetupIntent, findUpdateTarget } from "@/lib/recovery/card-update";
import { getDashboard } from "@/lib/stats";
import type { FakeStripe } from "./fake-stripe";
import { stripeEvent, emails, freshWorld, makeBusiness, postWebhook, recoveryFor } from "./helpers";

const SECRET = "whsec_test";
let stripe: FakeStripe;

beforeEach(async () => {
  ({ stripe } = await freshWorld());
});

function failedEvent(invoiceId: string, at: Date) {
  const inv = stripe.invoicesStore.get(invoiceId)!;
  return stripeEvent("invoice.payment_failed", { ...inv }, at);
}

describe("webhooks", () => {
  it("rejects a bad signature", async () => {
    const req = new Request("http://localhost/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=bad" },
      body: "{}",
    });
    const res = await webhook(req);
    expect(res.status).toBe(400);
  });

  it("ignores events about Connect accounts and events before anyone has signed up", async () => {
    stripe.addInvoice({ id: "in_x", customer: "cus_x" });
    const early = await postWebhook(webhook, stripe, failedEvent("in_x", new Date()), SECRET);
    expect(early.body.result).toBe("ignored: no account set up yet");
    await makeBusiness();
    const ev = { ...failedEvent("in_x", new Date()), account: "acct_someone_else" };
    const res = await postWebhook(webhook, stripe, ev, SECRET);
    expect(res.status).toBe(200);
    expect(res.body.result).toBe("ignored: connected account");
    expect(await recoveryFor("in_x")).toBeUndefined();
  });

  it("processes each event only once", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_dup", customer: "cus_1" });
    const ev = failedEvent("in_dup", new Date());
    await postWebhook(webhook, stripe, ev, SECRET);
    const second = await postWebhook(webhook, stripe, ev, SECRET);
    expect(second.body.result).toBe("duplicate");
    expect((await emails()).length).toBe(1);
  });
});

describe("recovering a soft decline by retry", () => {
  it("starts a recovery, emails the customer, takes over retries and recovers on retry", async () => {
    const { business } = await makeBusiness();
    stripe.addInvoice({ id: "in_soft", customer: "cus_1", declineCode: "do_not_honor", amount_due: 4900, amount_remaining: 4900 });
    const t0 = new Date("2026-12-09T08:30:00Z");

    const res = await postWebhook(webhook, stripe, failedEvent("in_soft", t0), SECRET);
    expect(res.body.result).toBe("recovery started");

    let r = await recoveryFor("in_soft");
    expect(r.status).toBe("active");
    expect(r.declineCode).toBe("do_not_honor");
    expect(r.declineCategory).toBe("soft");
    expect(r.amountDue).toBe(4900);
    expect(r.nextRetryAt!.toISOString()).toBe("2026-12-10T14:00:00.000Z");
    expect(r.nextEmailStep).toBe(1); // day-0 email went out straight away
    expect(stripe.invoicesStore.get("in_soft")!.auto_advance).toBe(false); // Stripe's own retries paused

    const sent = await emails();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("jamie@customer.test");
    expect(sent[0].subject).toBe("Your Acme Analytics payment didn't go through");
    expect(sent[0].html).toContain(`/u/${r.updateToken}`);
    expect(sent[0].replyTo).toBe(business.replyToEmail);
    expect(sent[0].from).toContain("The Acme Analytics team");

    // Nothing is due before the retry slot.
    expect((await runDue(new Date("2026-12-10T10:00:00Z"))).due).toBe(0);

    // First retry fails again, second one lands.
    stripe.queuePay("in_soft", { ok: false, decline_code: "do_not_honor" }, { ok: true });
    await runDue(new Date("2026-12-10T14:05:00Z"));
    r = await recoveryFor("in_soft");
    expect(r.attempts).toBe(1);
    expect(r.status).toBe("active");
    expect(r.nextRetryAt!.toISOString()).toBe("2026-12-14T14:00:00.000Z");

    // Day 3 reminder email.
    await runDue(new Date("2026-12-12T09:00:00Z"));
    expect((await emails()).map((e) => e.kind)).toEqual(["dunning_0", "dunning_1"]);

    await runDue(new Date("2026-12-14T14:01:00Z"));
    r = await recoveryFor("in_soft");
    expect(r.status).toBe("recovered");
    expect(r.recoveredBy).toBe("retry");
    expect(r.recoveredAmount).toBe(4900);
    expect(r.nextEmailAt).toBeNull();

    // Paid webhook afterwards changes nothing; no more emails go out.
    const paid = stripeEvent("invoice.paid", { ...stripe.invoicesStore.get("in_soft")! }, new Date("2026-12-14T14:01:05Z"));
    await postWebhook(webhook, stripe, paid, SECRET);
    await runDue(new Date("2026-12-20T09:00:00Z"));
    expect((await emails()).length).toBe(2);

    const retryCalls = stripe.calls.filter((c) => c.method === "invoices.pay");
    expect(retryCalls).toHaveLength(2);
    expect((retryCalls[0].args[2] as { stripeAccount?: string }).stripeAccount).toBeUndefined(); // your own account
    expect((retryCalls[0].args[2] as { idempotencyKey: string }).idempotencyKey).toContain("retry-1");
  });
});

describe("recovering an expired card through the card-update page", () => {
  it("lets the customer add a card with no login and pays the invoice", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_exp", customer: "cus_2", declineCode: "expired_card", amount_due: 19900, amount_remaining: 19900 });
    stripe.subscriptionsStore.set("sub_1", { id: "sub_1", customer: "cus_2", status: "past_due" } as never);
    await postWebhook(webhook, stripe, failedEvent("in_exp", new Date("2026-12-09T08:30:00Z")), SECRET);

    let r = await recoveryFor("in_exp");
    expect(r.declineCategory).toBe("card_update");

    const target = (await findUpdateTarget(r.updateToken))!;
    expect(target.kind).toBe("recovery");
    const si = await createSetupIntent(target);
    expect(si.clientSecret).toBeTruthy();
    const seti = [...stripe.setupIntentsStore.keys()][0];

    // The page can't complete before the browser has confirmed the card.
    await expect(completeCardUpdate(target, seti)).rejects.toThrow(/requires_payment_method/);

    stripe.confirmSetupIntent(seti, "pm_fresh");
    stripe.queuePay("in_exp", { ok: true });
    const done = await completeCardUpdate(target, seti);
    expect(done.status).toBe("paid");

    r = await recoveryFor("in_exp");
    expect(r.status).toBe("recovered");
    expect(r.recoveredBy).toBe("card_update");
    expect(stripe.customersStore.get("cus_2")!.default_pm).toBe("pm_fresh");
    expect(stripe.calls.some((c) => c.method === "subscriptions.update" && c.args[0] === "sub_1")).toBe(true);

    // The link stops working once paid.
    const again = (await findUpdateTarget(r.updateToken))!;
    await expect(createSetupIntent(again)).rejects.toThrow(/paid/);
  });

  it("refuses a setup intent that belongs to someone else", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_o", customer: "cus_3", declineCode: "expired_card" });
    await postWebhook(webhook, stripe, failedEvent("in_o", new Date()), SECRET);
    const r = await recoveryFor("in_o");
    stripe.setupIntentsStore.set("seti_other", { id: "seti_other", customer: "cus_other", status: "succeeded", payment_method: "pm_x", client_secret: "x" });
    const target = (await findUpdateTarget(r.updateToken))!;
    await expect(completeCardUpdate(target, "seti_other")).rejects.toThrow(/does not match/);
  });

  it("asks the customer to authenticate when the bank requires it", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_3ds", customer: "cus_4", declineCode: "authentication_required" });
    await postWebhook(webhook, stripe, failedEvent("in_3ds", new Date()), SECRET);
    const r = await recoveryFor("in_3ds");
    expect(r.declineCategory).toBe("customer_action");
    expect(r.nextRetryAt).toBeNull();
    const target = (await findUpdateTarget(r.updateToken))!;
    await createSetupIntent(target);
    const seti = [...stripe.setupIntentsStore.keys()][0];
    stripe.confirmSetupIntent(seti);
    stripe.queuePay("in_3ds", { ok: false, code: "invoice_payment_intent_requires_action" });
    const res = await completeCardUpdate(target, seti);
    expect(res.status).toBe("requires_action");
    if (res.status === "requires_action") expect(res.clientSecret).toContain("secret");
  });
});

describe("hard declines, lost recoveries and paused accounts", () => {
  it("never retries a stolen card but keeps emailing, then hands back to Stripe at the window end", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_hard", customer: "cus_5", declineCode: "stolen_card" });
    const t0 = new Date("2026-12-01T10:00:00Z");
    await postWebhook(webhook, stripe, failedEvent("in_hard", t0), SECRET);
    let r = await recoveryFor("in_hard");
    expect(r.declineCategory).toBe("hard");
    expect(r.nextRetryAt).toBeNull();

    for (const day of [3, 7, 12]) await runDue(new Date(t0.getTime() + day * 86400000 + 3600000));
    expect((await emails()).map((e) => e.kind)).toEqual(["dunning_0", "dunning_1", "dunning_2", "dunning_3"]);

    await runDue(new Date(t0.getTime() + 22 * 86400000));
    r = await recoveryFor("in_hard");
    expect(r.status).toBe("lost");
    expect(stripe.invoicesStore.get("in_hard")!.auto_advance).toBe(true);
    expect(stripe.calls.filter((c) => c.method === "invoices.pay")).toHaveLength(0);
  });

  it("marks the recovery lost when the subscription is cancelled", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_c", customer: "cus_6" });
    await postWebhook(webhook, stripe, failedEvent("in_c", new Date()), SECRET);
    await postWebhook(webhook, stripe, stripeEvent("customer.subscription.deleted", { id: "sub_1", object: "subscription" }, new Date()), SECRET);
    expect((await recoveryFor("in_c")).status).toBe("lost");
  });

  it("counts a payment the customer made themselves as recovered", async () => {
    await makeBusiness();
    stripe.addInvoice({ id: "in_self", customer: "cus_7" });
    await postWebhook(webhook, stripe, failedEvent("in_self", new Date()), SECRET);
    const inv = stripe.invoicesStore.get("in_self")!;
    inv.status = "paid";
    inv.amount_paid = inv.amount_due;
    await postWebhook(webhook, stripe, stripeEvent("invoice.paid", { ...inv }, new Date()), SECRET);
    const r = await recoveryFor("in_self");
    expect(r.status).toBe("recovered");
    expect(r.recoveredBy).toBe("customer");
  });

  it("records failures but doesn't act until the Stripe key has been checked", async () => {
    const { business } = await makeBusiness({ checked: false });
    stripe.addInvoice({ id: "in_np", customer: "cus_8" });
    await postWebhook(webhook, stripe, failedEvent("in_np", new Date()), SECRET);
    const r = await recoveryFor("in_np");
    expect(r.status).toBe("active");
    expect(r.nextRetryAt).toBeNull();
    expect(r.nextEmailAt).toBeNull();
    expect(await emails()).toHaveLength(0);
    expect(stripe.invoicesStore.get("in_np")!.auto_advance).toBe(true); // Stripe keeps its own retries

    // Checking the key resumes it.
    const { resumeBusiness } = await import("@/lib/recovery/engine");
    const db = await getDb();
    await db.update(schema.businesses).set({ stripeCheckedAt: new Date() }).where(eq(schema.businesses.id, business.id));
    await resumeBusiness(business.id);
    await runDue(new Date(Date.now() + 1000));
    expect(await emails()).toHaveLength(1);
  });

  it("stops acting while Paymend is paused", async () => {
    const { business } = await makeBusiness();
    stripe.addInvoice({ id: "in_p", customer: "cus_9", declineCode: "do_not_honor" });
    await postWebhook(webhook, stripe, failedEvent("in_p", new Date("2026-12-09T08:30:00Z")), SECRET);
    expect(await emails()).toHaveLength(1);
    const db = await getDb();
    await db.update(schema.businesses).set({ stripeCheckedAt: null }).where(eq(schema.businesses.id, business.id));
    await runDue(new Date("2026-12-12T15:00:00Z"));
    expect(stripe.calls.filter((c) => c.method === "invoices.pay")).toHaveLength(0);
    expect(await emails()).toHaveLength(1);
  });
});

describe("dashboard", () => {
  it("adds up recovered, at-risk and lost revenue", async () => {
    const { business } = await makeBusiness();
    stripe.addInvoice({ id: "in_a", customer: "c_a", amount_due: 10000, amount_remaining: 10000 });
    stripe.addInvoice({ id: "in_b", customer: "c_b", amount_due: 5000, amount_remaining: 5000 });
    stripe.addInvoice({ id: "in_c2", customer: "c_c", amount_due: 2500, amount_remaining: 2500, declineCode: "stolen_card" });
    const now = new Date();
    for (const id of ["in_a", "in_b", "in_c2"]) await postWebhook(webhook, stripe, failedEvent(id, now), SECRET);
    const a = stripe.invoicesStore.get("in_a")!;
    a.status = "paid";
    a.amount_paid = 10000;
    await postWebhook(webhook, stripe, stripeEvent("invoice.paid", { ...a }, now), SECRET);
    await postWebhook(webhook, stripe, stripeEvent("invoice.marked_uncollectible", { ...stripe.invoicesStore.get("in_c2")! }, now), SECRET);

    const { stats } = await getDashboard(business.id);
    expect(stats.recoveredAllTime).toBe(10000);
    expect(stats.recoveredThisMonth).toBe(10000);
    expect(stats.atRisk).toBe(5000);
    expect(stats.lost).toBe(2500);
    expect(stats.recoveryRate).toBeCloseTo(10000 / 12500);
    expect(stats.months[0].failedCount).toBe(3);
  });
});
