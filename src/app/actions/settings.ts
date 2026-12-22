"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { currentAccount } from "@/lib/auth";
import { getStripe, keyMode } from "@/lib/stripe";
import { env } from "@/lib/env";
import { getDb, schema } from "@/lib/db";
import { DEFAULT_TEMPLATES, TEMPLATE_KEYS, type TemplateKey } from "@/lib/email/templates";
import { resumeBusiness, sendDunningEmail } from "@/lib/recovery/engine";
import { newId, newToken } from "@/lib/ids";
import type { Recovery } from "@/lib/db/schema";

async function requireAccount() {
  const acct = await currentAccount();
  if (!acct) redirect("/login");
  return acct;
}

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || /^https:\/\/\S+$/.test(v), "Links must start with https://");

const brandingSchema = z.object({
  name: z.string().trim().min(1).max(100),
  senderName: z.string().trim().max(80),
  replyToEmail: z.union([z.literal(""), z.string().trim().email("Reply-to must be an email address.")]),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Brand colour must look like #3366FF."),
  logoUrl: optionalUrl,
  supportUrl: optionalUrl,
});

export async function saveBranding(form: FormData) {
  const { business } = await requireAccount();
  const parsed = brandingSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect(`/app/settings?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const d = parsed.data;
  const db = await getDb();
  await db
    .update(schema.businesses)
    .set({
      name: d.name,
      senderName: d.senderName || null,
      replyToEmail: d.replyToEmail || null,
      brandColor: d.brandColor.toUpperCase(),
      logoUrl: d.logoUrl || null,
      supportUrl: d.supportUrl || null,
      onboardingChecklist: { ...business.onboardingChecklist, branding: true },
    })
    .where(eq(schema.businesses.id, business.id));
  revalidatePath("/app", "layout");
  redirect("/app/settings?saved=branding");
}

export async function saveBehaviour(form: FormData) {
  const { business } = await requireAccount();
  const db = await getDb();
  await db
    .update(schema.businesses)
    .set({
      recoveryEnabled: form.get("recoveryEnabled") === "on",
      takeOverRetries: form.get("takeOverRetries") === "on",
      expiryWarningsEnabled: form.get("expiryWarningsEnabled") === "on",
    })
    .where(eq(schema.businesses.id, business.id));
  await resumeBusiness(business.id);
  revalidatePath("/app", "layout");
  redirect("/app/settings?saved=behaviour");
}

const templateSchema = z.object({
  key: z.enum(TEMPLATE_KEYS as [TemplateKey, ...TemplateKey[]]),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  reset: z.string().optional(),
});

export async function saveTemplate(form: FormData) {
  const { business } = await requireAccount();
  const parsed = templateSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect(`/app/settings?error=${encodeURIComponent(parsed.error.issues[0].message)}#templates`);
  const { key, subject, body, reset } = parsed.data;
  const db = await getDb();
  await db.delete(schema.emailTemplates).where(and(eq(schema.emailTemplates.businessId, business.id), eq(schema.emailTemplates.key, key)));
  if (!reset) {
    const d = DEFAULT_TEMPLATES[key];
    if (subject !== d.subject || body !== d.body) {
      await db.insert(schema.emailTemplates).values({ id: newId("tpl"), businessId: business.id, key, subject, body });
    }
  }
  redirect(`/app/settings?saved=${key}#templates`);
}

export async function sendTestEmail() {
  const { user, business } = await requireAccount();
  // A pretend recovery, only used to render the email; nothing is saved or charged.
  const preview = {
    id: null,
    customerEmail: user.email,
    customerName: user.name || "Jamie Rivera",
    amountDue: 4900,
    currency: "usd",
    declineCategory: "card_update",
    updateToken: newToken(),
  } as unknown as Recovery;
  await sendDunningEmail(business, preview, 0);
  redirect("/app/settings?saved=test#templates");
}

export async function tickChecklist(form: FormData) {
  const { business } = await requireAccount();
  const item = String(form.get("item") ?? "");
  if (!["webhook", "stripe_emails_off", "stripe_final_action"].includes(item)) redirect("/app/onboarding");
  const db = await getDb();
  await db
    .update(schema.businesses)
    .set({ onboardingChecklist: { ...business.onboardingChecklist, [item]: form.get("done") === "1" } })
    .where(eq(schema.businesses.id, business.id));
  redirect("/app/onboarding");
}

/**
 * Checks the key in STRIPE_SECRET_KEY with one harmless read (the newest invoice).
 * Recovery only starts after this works, so a wrong key can't half-run.
 */
export async function checkStripe() {
  const { business } = await requireAccount();
  let mode: "live" | "test" | "unknown";
  try {
    mode = keyMode(env.stripeSecretKey);
    await getStripe().invoices.list({ limit: 1 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    redirect(`/app/onboarding?stripe=failed&reason=${encodeURIComponent(msg.slice(0, 200))}`);
  }
  const db = await getDb();
  await db
    .update(schema.businesses)
    .set({ stripeCheckedAt: new Date(), stripeLivemode: mode === "unknown" ? null : mode === "live" })
    .where(eq(schema.businesses.id, business.id));
  await resumeBusiness(business.id);
  revalidatePath("/app", "layout");
  redirect("/app/onboarding?stripe=ok");
}

/** Stops all retries and emails until the key is checked again. */
export async function pauseStripe() {
  const { business } = await requireAccount();
  const db = await getDb();
  await db.update(schema.businesses).set({ stripeCheckedAt: null }).where(eq(schema.businesses.id, business.id));
  revalidatePath("/app", "layout");
  redirect("/app/settings?saved=paused");
}
