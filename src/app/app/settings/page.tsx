import { eq } from "drizzle-orm";
import { pauseStripe, saveBehaviour, saveBranding, saveTemplate, sendTestEmail } from "@/app/actions/settings";
import { currentAccount } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { DEFAULT_TEMPLATES, TEMPLATE_KEYS, TEMPLATE_LABELS } from "@/lib/email/templates";

export const dynamic = "force-dynamic";

const SAVED: Record<string, string> = {
  branding: "Branding saved.",
  behaviour: "Recovery settings saved.",
  test: "Test email sent to your address.",
  paused: "Paymend is paused. It won't retry or email anyone until you check your Stripe key again.",
};

export default async function Settings({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const { business, user } = (await currentAccount())!;
  const db = await getDb();
  const custom = await db.select().from(schema.emailTemplates).where(eq(schema.emailTemplates.businessId, business.id));
  const tpl = (key: (typeof TEMPLATE_KEYS)[number]) => custom.find((c) => c.key === key) ?? { ...DEFAULT_TEMPLATES[key], id: null };

  return (
    <>
      <h1>Settings</h1>
      {saved && <p className="notice">{SAVED[saved] ?? "Saved."}</p>}
      {error && <p className="warn">{error}</p>}

      <div className="panel">
        <h3>Your brand</h3>
        <p className="muted small">Shown on recovery emails and the card-update page your customers see.</p>
        <form action={saveBranding} className="stack">
          <label className="field">
            <span>Business name</span>
            <input className="input" name="name" defaultValue={business.name} required />
          </label>
          <label className="field">
            <span>Sender name (the &quot;From&quot; name on emails)</span>
            <input className="input" name="senderName" defaultValue={business.senderName ?? ""} placeholder={`The ${business.name} team`} />
          </label>
          <label className="field">
            <span>Reply-to email (where customer replies go)</span>
            <input className="input" name="replyToEmail" type="email" defaultValue={business.replyToEmail ?? ""} />
          </label>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>Brand colour</span>
              <input className="input" name="brandColor" defaultValue={business.brandColor} pattern="#[0-9a-fA-F]{6}" />
            </label>
            <div className="swatch" style={{ background: business.brandColor, marginTop: 26 }} />
          </div>
          <label className="field">
            <span>Logo URL (https, PNG or JPG works best in email)</span>
            <input className="input" name="logoUrl" defaultValue={business.logoUrl ?? ""} placeholder="https://" />
          </label>
          <label className="field">
            <span>Support page URL (optional)</span>
            <input className="input" name="supportUrl" defaultValue={business.supportUrl ?? ""} placeholder="https://" />
          </label>
          <div>
            <button className="btn" type="submit">Save brand</button>
          </div>
        </form>
      </div>

      <div className="panel">
        <h3>Recovery</h3>
        <form action={saveBehaviour} className="stack">
          <label className="check">
            <input type="checkbox" name="recoveryEnabled" defaultChecked={business.recoveryEnabled} />
            <span>Recover failed payments (retries and reminder emails)</span>
          </label>
          <label className="check">
            <input type="checkbox" name="takeOverRetries" defaultChecked={business.takeOverRetries} />
            <span>Let Paymend time the retries (pauses Stripe&apos;s own retries on each failed invoice). Untick to keep Stripe&apos;s retries and use Paymend for emails only.</span>
          </label>
          <label className="check">
            <input type="checkbox" name="expiryWarningsEnabled" defaultChecked={business.expiryWarningsEnabled} />
            <span>Email customers before their card expires</span>
          </label>
          <div>
            <button className="btn" type="submit">Save</button>
          </div>
        </form>
      </div>

      <div className="panel" id="templates">
        <div className="row">
          <h3 style={{ margin: 0 }}>Emails</h3>
          <span className="spacer" />
          <form action={sendTestEmail}>
            <button className="btn btn-ghost btn-small" type="submit">Send me a test ({user.email})</button>
          </form>
        </div>
        <p className="muted small">
          Variables: {"{{first_name}} {{business_name}} {{amount}} {{reason}} {{sender_name}} {{card_last4}} {{expiry}}"}. The
          &quot;Update my card&quot; button is added under every email.
        </p>
        {TEMPLATE_KEYS.map((key) => {
          const t = tpl(key);
          return (
            <details key={key} style={{ borderTop: "1px solid var(--line)", padding: "14px 0" }}>
              <summary style={{ cursor: "pointer" }}>
                {TEMPLATE_LABELS[key]} {t.id ? <span className="pill recovered">edited</span> : null}
              </summary>
              <form action={saveTemplate} className="stack" style={{ marginTop: 12 }}>
                <input type="hidden" name="key" value={key} />
                <label className="field">
                  <span>Subject</span>
                  <input className="input" name="subject" defaultValue={t.subject} required />
                </label>
                <label className="field">
                  <span>Body</span>
                  <textarea className="input" name="body" defaultValue={t.body} rows={10} required />
                </label>
                <div className="row">
                  <button className="btn btn-small" type="submit">Save email</button>
                  {t.id && (
                    <button className="btn btn-ghost btn-small" type="submit" name="reset" value="1">
                      Reset to default
                    </button>
                  )}
                </div>
              </form>
            </details>
          );
        })}
      </div>

      {business.stripeCheckedAt && (
        <div className="panel">
          <h3>Stripe</h3>
          <p className="muted small">
            Using the key in STRIPE_SECRET_KEY{business.stripeLivemode === false ? " (test mode)" : business.stripeLivemode ? " (live mode)" : ""}, checked{" "}
            {business.stripeCheckedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. Pausing stops all
            retries and emails until you check the key again on the Setup page.
          </p>
          <form action={pauseStripe}>
            <button className="btn btn-danger btn-small" type="submit">Pause Paymend</button>
          </form>
        </div>
      )}
    </>
  );
}
