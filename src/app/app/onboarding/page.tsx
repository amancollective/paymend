import Link from "next/link";
import { checkStripe, tickChecklist } from "@/app/actions/settings";
import { currentAccount } from "@/lib/auth";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const WEBHOOK_EVENTS = [
  "invoice.payment_failed",
  "invoice.paid",
  "invoice.voided",
  "invoice.marked_uncollectible",
  "customer.subscription.deleted",
];

function Tick({ done }: { done: boolean }) {
  return <span className={`tick ${done ? "done" : ""}`}>{done ? "✓" : ""}</span>;
}

function ManualTick({ item, done }: { item: string; done: boolean }) {
  return (
    <form action={tickChecklist}>
      <input type="hidden" name="item" value={item} />
      <input type="hidden" name="done" value={done ? "0" : "1"} />
      <button className="btn btn-ghost btn-small" type="submit">
        {done ? "Mark as not done" : "I've done this"}
      </button>
    </form>
  );
}

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ stripe?: string; reason?: string }> }) {
  const { stripe, reason } = await searchParams;
  const { business } = (await currentAccount())!;
  const c = business.onboardingChecklist;
  const checked = Boolean(business.stripeCheckedAt);
  const webhookUrl = `${env.appUrl}/api/webhooks/stripe`;

  return (
    <>
      <h1>Set up Paymend</h1>
      <p className="muted">Five steps. Most people finish in one sitting.</p>
      {stripe === "ok" && <p className="notice">Your Stripe key works. Paymend will act on failed payments from now on.</p>}
      {stripe === "failed" && <p className="warn">Stripe didn&apos;t accept the key: {reason ?? "unknown error"}</p>}

      <div className="panel">
        <ul className="checklist">
          <li>
            <Tick done={checked} />
            <div className="stack" style={{ flex: 1 }}>
              <h3>Check your Stripe key</h3>
              <p className="muted small">
                Paymend uses the secret key you put in <code>STRIPE_SECRET_KEY</code>. It needs to read and update invoices,
                customers and subscriptions, and to save cards with SetupIntents. Start with a test-mode key. Paymend never sees
                card numbers.
              </p>
              {checked ? (
                <p className="small">
                  Checked{business.stripeLivemode === false ? " (test mode)" : business.stripeLivemode ? " (live mode)" : ""}.
                </p>
              ) : null}
              <form action={checkStripe}>
                <button className="btn" type="submit">{checked ? "Check again" : "Check my Stripe key"}</button>
              </form>
            </div>
          </li>
          <li>
            <Tick done={Boolean(c.webhook)} />
            <div className="stack" style={{ flex: 1 }}>
              <h3>Send Stripe&apos;s events to Paymend</h3>
              <p className="muted small">
                In Stripe: Developers → Webhooks → Add destination. Use this address, pick the events below, then put the signing
                secret (it starts with whsec_) in <code>STRIPE_WEBHOOK_SECRET</code>.
              </p>
              <p className="small">
                <code>{webhookUrl}</code>
              </p>
              <p className="small muted">{WEBHOOK_EVENTS.join(", ")}</p>
              <ManualTick item="webhook" done={Boolean(c.webhook)} />
            </div>
          </li>
          <li>
            <Tick done={Boolean(c.branding)} />
            <div className="stack" style={{ flex: 1 }}>
              <h3>Add your logo, colour and sender name</h3>
              <p className="muted small">Your customers see your brand on every email and on the card-update page.</p>
              <div>
                <Link className="btn btn-ghost" href="/app/settings">Open settings</Link>
              </div>
            </div>
          </li>
          <li>
            <Tick done={Boolean(c.stripe_emails_off)} />
            <div className="stack" style={{ flex: 1 }}>
              <h3>Turn off Stripe&apos;s own failed-payment emails</h3>
              <p className="muted small">
                So your customers get one clear message instead of two. In Stripe: Settings → Billing → Subscriptions and emails →
                Manage failed payments, then switch off the emails about failed card payments.
              </p>
              <ManualTick item="stripe_emails_off" done={Boolean(c.stripe_emails_off)} />
            </div>
          </li>
          <li>
            <Tick done={Boolean(c.stripe_final_action)} />
            <div className="stack" style={{ flex: 1 }}>
              <h3>Give Paymend three weeks before Stripe cancels</h3>
              <p className="muted small">
                Paymend pauses Stripe&apos;s retries on each failed invoice and works it for 21 days, then hands it back. In the same
                Stripe settings, set what happens after all retries fail to &quot;leave the subscription past due&quot; (or cancel only
                after 3 weeks or more).
              </p>
              <ManualTick item="stripe_final_action" done={Boolean(c.stripe_final_action)} />
            </div>
          </li>
        </ul>
      </div>
    </>
  );
}
