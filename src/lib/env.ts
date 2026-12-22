/**
 * Central place for configuration. Everything is read lazily so that
 * `next build` works without secrets and tests can override process.env.
 */
function opt(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : undefined;
}

function req(name: string): string {
  const v = opt(name);
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  get appUrl() {
    return (opt("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "");
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
  get databaseUrl() {
    return opt("DATABASE_URL"); // unset => local PGlite in ./.data/pglite
  },

  // Stripe: your own account. A test-mode key while you try it out.
  get stripeSecretKey() {
    return req("STRIPE_SECRET_KEY");
  },
  get stripePublishableKey() {
    return req("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY");
  },
  get stripeWebhookSecret() {
    return req("STRIPE_WEBHOOK_SECRET");
  },

  // Email
  get emailProvider(): "resend" | "log" {
    return opt("EMAIL_PROVIDER") === "resend" ? "resend" : "log";
  },
  get resendApiKey() {
    return req("RESEND_API_KEY");
  },
  get emailFromAddress() {
    return opt("EMAIL_FROM_ADDRESS") ?? "billing@example.com";
  },
  get emailFromName() {
    return opt("EMAIL_FROM_NAME") ?? "Billing";
  },

  // Access: the first person to sign up creates the account. After that, sign-up
  // needs ?invite=INVITE_CODE, so teammates can join and nobody else can.
  get inviteCode() {
    return opt("INVITE_CODE");
  },
  get cronSecret() {
    return req("CRON_SECRET");
  },
};
