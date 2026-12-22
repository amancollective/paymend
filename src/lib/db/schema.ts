import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

const id = () => text("id").primaryKey();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- People and sessions ----------

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    // sha256 of the cookie value; the raw token only lives in the browser.
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const passwordResets = pgTable("password_resets", {
  id: id(), // sha256 of the emailed token
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// ---------- The business this Paymend install works for (one row) ----------

export const businesses = pgTable("businesses", {
  id: id(),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),

  // Set when the Stripe key in STRIPE_SECRET_KEY has been checked from the Setup page
  stripeCheckedAt: timestamp("stripe_checked_at", { withTimezone: true }),
  stripeLivemode: boolean("stripe_livemode"),

  // Branding for recovery emails and the card-update page
  brandColor: text("brand_color").notNull().default("#5EF2B5"),
  logoUrl: text("logo_url"),
  senderName: text("sender_name"),
  replyToEmail: text("reply_to_email"),
  supportUrl: text("support_url"),

  // Recovery behaviour
  recoveryEnabled: boolean("recovery_enabled").notNull().default(true),
  takeOverRetries: boolean("take_over_retries").notNull().default(true),
  expiryWarningsEnabled: boolean("expiry_warnings_enabled").notNull().default(true),
  onboardingChecklist: jsonb("onboarding_checklist").$type<Record<string, boolean>>().notNull().default({}),

  createdAt: createdAt(),
});

export const emailTemplates = pgTable(
  "email_templates",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // dunning_0..dunning_3, expiry_warning, recovered
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_templates_business_key").on(t.businessId, t.key)],
);

// ---------- Recovery engine ----------

export const recoveries = pgTable(
  "recoveries",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    stripeInvoiceId: text("stripe_invoice_id").notNull(),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    stripeSubscriptionId: text("stripe_subscription_id"),
    customerEmail: text("customer_email"),
    customerName: text("customer_name"),
    amountDue: integer("amount_due").notNull(), // minor units (cents)
    currency: text("currency").notNull(),
    hostedInvoiceUrl: text("hosted_invoice_url"),

    declineCode: text("decline_code"),
    declineCategory: text("decline_category").notNull(),

    status: text("status").notNull().default("active"), // active|recovered|lost|canceled
    attempts: integer("attempts").notNull().default(0), // Paymend-initiated retries
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    nextEmailStep: integer("next_email_step").notNull().default(0),
    nextEmailAt: timestamp("next_email_at", { withTimezone: true }),
    updateToken: text("update_token").notNull().unique(),
    lastAction: text("last_action"), // retry|card_update|email
    lastError: text("last_error"),

    failedAt: timestamp("failed_at", { withTimezone: true }).notNull(),
    windowEndsAt: timestamp("window_ends_at", { withTimezone: true }).notNull(),
    recoveredAt: timestamp("recovered_at", { withTimezone: true }),
    recoveredBy: text("recovered_by"), // retry|card_update|customer
    recoveredAmount: integer("recovered_amount"),
    closedAt: timestamp("closed_at", { withTimezone: true }),

    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("recoveries_business_invoice").on(t.businessId, t.stripeInvoiceId),
    index("recoveries_status_idx").on(t.status),
    index("recoveries_business_idx").on(t.businessId),
  ],
);

export const recoveryEvents = pgTable(
  "recovery_events",
  {
    id: id(),
    recoveryId: text("recovery_id")
      .notNull()
      .references(() => recoveries.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("recovery_events_recovery_idx").on(t.recoveryId)],
);

export const expiryWarnings = pgTable(
  "expiry_warnings",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    paymentMethodId: text("payment_method_id").notNull(),
    expMonth: integer("exp_month").notNull(),
    expYear: integer("exp_year").notNull(),
    updateToken: text("update_token").notNull().unique(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("expiry_warnings_pm").on(t.businessId, t.paymentMethodId, t.expYear, t.expMonth)],
);

// ---------- Plumbing ----------

export const webhookEvents = pgTable("webhook_events", {
  id: id(), // Stripe event id
  source: text("source").notNull().default("stripe"),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

export const emailLog = pgTable(
  "email_log",
  {
    id: id(),
    businessId: text("business_id").references(() => businesses.id, { onDelete: "set null" }),
    recoveryId: text("recovery_id").references(() => recoveries.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    to: text("to").notNull(),
    from: text("from").notNull(),
    replyTo: text("reply_to"),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    text: text("text").notNull(),
    provider: text("provider").notNull(),
    providerId: text("provider_id"),
    status: text("status").notNull(), // sent|logged|failed
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("email_log_business_idx").on(t.businessId)],
);

export type User = typeof users.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type Recovery = typeof recoveries.$inferSelect;
