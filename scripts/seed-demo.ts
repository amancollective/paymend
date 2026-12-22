// Fills the LOCAL database with a demo login and sample recoveries so you can look around
// the dashboard without Stripe. Refuses to run against a real DATABASE_URL.
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests, schema } from "../src/lib/db";
import { createUserWithBusiness } from "../src/lib/auth";
import { newId, newToken } from "../src/lib/ids";
import { windowEnd } from "../src/lib/recovery/schedule";

async function main() {
  if (process.env.DATABASE_URL && !process.env.DATABASE_URL.startsWith("pglite")) {
    throw new Error("seed-demo only runs against the local embedded database.");
  }
  const db = await getDb();
  const email = "demo@paymend.local";
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (existing) {
    console.log("Demo data already there. Log in as demo@paymend.local / demo-password-123");
    return;
  }
  const { businessId } = await createUserWithBusiness({ email, password: "demo-password-123", name: "Demo Owner", businessName: "Acme Analytics" });
  await db
    .update(schema.businesses)
    .set({ stripeCheckedAt: new Date(), stripeLivemode: false, brandColor: "#3366FF" })
    .where(eq(schema.businesses.id, businessId));

  const now = Date.now();
  const day = 86400000;
  const people = ["Jamie Rivera", "Priya Shah", "Tom Becker", "Ana Lima", "Chen Wei", "Sara Novak", "Luis Ortega", "Mia Brooks"];
  const rows = [
    { cat: "soft", code: "do_not_honor", amt: 4900, ago: 40, status: "recovered", by: "retry" },
    { cat: "card_update", code: "expired_card", amt: 19900, ago: 35, status: "recovered", by: "card_update" },
    { cat: "funds", code: "insufficient_funds", amt: 9900, ago: 33, status: "lost", by: null },
    { cat: "soft", code: "generic_decline", amt: 4900, ago: 9, status: "recovered", by: "retry" },
    { cat: "card_update", code: "expired_card", amt: 9900, ago: 6, status: "recovered", by: "card_update" },
    { cat: "funds", code: "insufficient_funds", amt: 4900, ago: 4, status: "active", by: null },
    { cat: "hard", code: "stolen_card", amt: 19900, ago: 2, status: "active", by: null },
    { cat: "soft", code: "processing_error", amt: 4900, ago: 1, status: "recovered", by: "customer" },
  ];
  for (const [i, r] of rows.entries()) {
    const failedAt = new Date(now - r.ago * day);
    const closed = r.status !== "active" ? new Date(failedAt.getTime() + 2 * day) : null;
    const id = newId("rec");
    await db.insert(schema.recoveries).values({
      id,
      businessId,
      stripeInvoiceId: `in_demo_${i}`,
      stripeCustomerId: `cus_demo_${i}`,
      customerName: people[i],
      customerEmail: `${people[i].split(" ")[0].toLowerCase()}@example.com`,
      amountDue: r.amt,
      currency: "usd",
      declineCode: r.code,
      declineCategory: r.cat,
      status: r.status,
      attempts: r.by === "retry" ? 2 : 0,
      nextRetryAt: r.status === "active" && r.cat === "funds" ? new Date(now + 2 * day) : null,
      nextEmailStep: 1,
      nextEmailAt: r.status === "active" ? new Date(now + day) : null,
      updateToken: newToken(),
      failedAt,
      windowEndsAt: windowEnd(failedAt),
      recoveredAt: r.status === "recovered" ? closed : null,
      recoveredBy: r.by,
      recoveredAmount: r.status === "recovered" ? r.amt : null,
      closedAt: closed,
    });
    await db.insert(schema.recoveryEvents).values({ id: newId("rev"), recoveryId: id, type: "payment_failed", detail: { declineCode: r.code }, createdAt: failedAt });
    await db.insert(schema.recoveryEvents).values({ id: newId("rev"), recoveryId: id, type: "email_sent", detail: { step: 0 }, createdAt: failedAt });
    if (closed) await db.insert(schema.recoveryEvents).values({ id: newId("rev"), recoveryId: id, type: r.status, detail: { by: r.by }, createdAt: closed });
  }
  console.log("Demo data added. Log in at /login as demo@paymend.local / demo-password-123");
  await resetDbForTests();
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
