import Stripe from "stripe";

type Opts = { stripeAccount?: string; idempotencyKey?: string } | undefined;

export interface FakeInvoice {
  id: string;
  object: "invoice";
  customer: string;
  customer_email: string | null;
  customer_name: string | null;
  amount_due: number;
  amount_remaining: number;
  amount_paid: number;
  currency: string;
  status: "open" | "paid" | "void" | "uncollectible" | "draft";
  attempt_count: number;
  auto_advance: boolean;
  hosted_invoice_url: string | null;
  parent: { type: "subscription_details"; subscription_details: { subscription: string; metadata: null } } | null;
  last_finalization_error: null;
  declineCode: string; // decline code of the latest failed attempt (fake-only)
}

/** Programmable outcome for the next invoices.pay() calls on an invoice. */
export type PayOutcome = { ok: true } | { ok: false; code?: string; decline_code?: string };

function cardError(decline_code?: string, code = "card_declined") {
  const raw = { type: "card_error", code, decline_code, message: `Your card was declined (${decline_code ?? code}).` };
  return Object.assign(new Error(raw.message), raw, { raw });
}

/**
 * In-memory stand-in for the parts of the Stripe API Paymend uses. Webhook signing uses the
 * real Stripe library so signature checks are exercised for real.
 */
export function createFakeStripe() {
  const real = new Stripe("sk_test_fake");
  const calls: { method: string; args: unknown[] }[] = [];
  const invoices = new Map<string, FakeInvoice>();
  const payQueue = new Map<string, PayOutcome[]>();
  const customers = new Map<string, { id: string; email: string; name: string; default_pm: string | null }>();
  const subscriptions = new Map<string, Stripe.Subscription>();
  const setupIntents = new Map<string, { id: string; customer: string; status: string; payment_method: string | null; client_secret: string }>();
  let n = 0;
  const log = (method: string, ...args: unknown[]) => calls.push({ method, args });

  const fake = {
    calls,
    invoicesStore: invoices,
    subscriptionsStore: subscriptions,
    setupIntentsStore: setupIntents,
    customersStore: customers,
    queuePay(invoiceId: string, ...outcomes: PayOutcome[]) {
      payQueue.set(invoiceId, [...(payQueue.get(invoiceId) ?? []), ...outcomes]);
    },
    addInvoice(partial: Partial<FakeInvoice> & { id: string; customer: string }) {
      const inv: FakeInvoice = {
        object: "invoice",
        customer_email: "jamie@customer.test",
        customer_name: "Jamie Rivera",
        amount_due: 4900,
        amount_remaining: 4900,
        amount_paid: 0,
        currency: "usd",
        status: "open",
        attempt_count: 1,
        auto_advance: true,
        hosted_invoice_url: "https://invoice.stripe.test/i/123",
        parent: { type: "subscription_details", subscription_details: { subscription: "sub_1", metadata: null } },
        last_finalization_error: null,
        declineCode: "generic_decline",
        ...partial,
      };
      invoices.set(inv.id, inv);
      return inv;
    },

    webhooks: real.webhooks,

    invoices: {
      retrieve: async (id: string, params?: { expand?: string[] }, opts?: Opts) => {
        log("invoices.retrieve", id, params, opts);
        const inv = invoices.get(id);
        if (!inv) throw Object.assign(new Error("No such invoice"), { code: "resource_missing" });
        const out: Record<string, unknown> = { ...inv };
        if (params?.expand?.some((e) => e.startsWith("payments"))) {
          out.payments = {
            data: [
              {
                created: 1,
                payment: {
                  type: "payment_intent",
                  payment_intent: {
                    id: `pi_${id}`,
                    status: inv.declineCode === "authentication_required" ? "requires_action" : "requires_payment_method",
                    client_secret: `pi_${id}_secret_x`,
                    last_payment_error: { code: "card_declined", decline_code: inv.declineCode },
                  },
                },
              },
            ],
          };
        }
        return out;
      },
      update: async (id: string, params: { auto_advance?: boolean }, opts?: Opts) => {
        log("invoices.update", id, params, opts);
        const inv = invoices.get(id)!;
        if (params.auto_advance !== undefined) inv.auto_advance = params.auto_advance;
        return { ...inv };
      },
      pay: async (id: string, params: unknown, opts?: Opts) => {
        log("invoices.pay", id, params, opts);
        const inv = invoices.get(id)!;
        const outcome = payQueue.get(id)?.shift() ?? { ok: false, decline_code: inv.declineCode };
        inv.attempt_count++;
        if (outcome.ok) {
          inv.status = "paid";
          inv.amount_paid = inv.amount_due;
          inv.amount_remaining = 0;
          return { ...inv };
        }
        if (outcome.decline_code) inv.declineCode = outcome.decline_code;
        throw cardError(outcome.decline_code, outcome.code);
      },
    },

    customers: {
      update: async (id: string, params: { invoice_settings?: { default_payment_method?: string } }, opts?: Opts) => {
        log("customers.update", id, params, opts);
        const c = customers.get(id) ?? { id, email: "", name: "", default_pm: null };
        c.default_pm = params.invoice_settings?.default_payment_method ?? c.default_pm;
        customers.set(id, c);
        return c;
      },
    },

    subscriptions: {
      list: async (params: Record<string, unknown>, opts?: Opts) => {
        log("subscriptions.list", params, opts);
        let data = [...subscriptions.values()];
        if (params.customer) data = data.filter((s) => s.customer === params.customer || (s.customer as { id?: string })?.id === params.customer);
        if (params.status && params.status !== "all") data = data.filter((s) => s.status === params.status);
        return { object: "list", data, has_more: false };
      },
      update: async (id: string, params: unknown, opts?: Opts) => {
        log("subscriptions.update", id, params, opts);
        return { ...subscriptions.get(id), id };
      },
      retrieve: async (id: string) => {
        log("subscriptions.retrieve", id);
        const s = subscriptions.get(id);
        if (!s) throw new Error("No such subscription");
        return s;
      },
    },

    setupIntents: {
      create: async (params: { customer: string }, opts?: Opts) => {
        log("setupIntents.create", params, opts);
        const id = `seti_${++n}`;
        const si = { id, customer: params.customer, status: "requires_payment_method", payment_method: null, client_secret: `${id}_secret_y` };
        setupIntents.set(id, si);
        return si;
      },
      retrieve: async (id: string, _p: unknown, opts?: Opts) => {
        log("setupIntents.retrieve", id, opts);
        const si = setupIntents.get(id);
        if (!si) throw new Error("No such setup intent");
        return si;
      },
    },


    /** Simulates the browser confirming a SetupIntent with a new card. */
    confirmSetupIntent(id: string, pm = "pm_new_card") {
      const si = setupIntents.get(id)!;
      si.status = "succeeded";
      si.payment_method = pm;
    },

    signedPayload(event: object, secret: string) {
      const payload = JSON.stringify(event);
      const header = real.webhooks.generateTestHeaderString({ payload, secret });
      return { payload, header };
    },
  };
  return fake;
}

export type FakeStripe = ReturnType<typeof createFakeStripe>;
