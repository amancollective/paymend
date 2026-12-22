import { eq } from "drizzle-orm";
import { getDb, resetDbForTests, schema } from "@/lib/db";
import { setStripeForTests } from "@/lib/stripe";
import { createUserWithBusiness } from "@/lib/auth";
import { createFakeStripe, type FakeStripe } from "./fake-stripe";

export async function freshWorld() {
  await resetDbForTests();
  const db = await getDb();
  const stripe = createFakeStripe();
  setStripeForTests(stripe);
  return { db, stripe };
}

/** The business, with its Stripe key checked unless `checked: false`. */
export async function makeBusiness(opts: { checked?: boolean } = {}) {
  const { userId, businessId } = await createUserWithBusiness({
    email: `owner${Math.random().toString(36).slice(2, 7)}@saas.test`,
    password: "correct horse battery",
    name: "Sam Owner",
    businessName: "Acme Analytics",
  });
  const db = await getDb();
  await db
    .update(schema.businesses)
    .set({
      stripeCheckedAt: opts.checked === false ? null : new Date(),
      stripeLivemode: false,
      brandColor: "#3366FF",
    })
    .where(eq(schema.businesses.id, businessId));
  const [business] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, businessId));
  return { userId, business };
}

/** An event from your own Stripe account (no `account` field). */
export function stripeEvent(type: string, object: object, created: Date, id = `evt_${Math.random().toString(36).slice(2)}`) {
  return {
    id,
    object: "event",
    type,
    api_version: "2026-11-18.endive",
    created: Math.floor(created.getTime() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: { object },
  };
}

export async function postWebhook(
  handler: (req: Request) => Promise<Response>,
  stripe: FakeStripe,
  event: object,
  secret: string,
) {
  const { payload, header } = stripe.signedPayload(event, secret);
  const req = new Request("http://localhost:3000/api/webhooks/x", {
    method: "POST",
    headers: { "stripe-signature": header, "content-type": "application/json" },
    body: payload,
  });
  const res = await handler(req);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

export async function recoveryFor(invoiceId: string) {
  const db = await getDb();
  const [r] = await db.select().from(schema.recoveries).where(eq(schema.recoveries.stripeInvoiceId, invoiceId));
  return r;
}

export async function emails() {
  const db = await getDb();
  return db.select().from(schema.emailLog).orderBy(schema.emailLog.createdAt);
}
