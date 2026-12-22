import { notFound } from "next/navigation";
import { env } from "@/lib/env";
import { formatMoney } from "@/lib/money";
import { findUpdateTarget, targetUsable } from "@/lib/recovery/card-update";
import { CardUpdateForm } from "./CardUpdateForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Update your card", robots: { index: false, follow: false } };

function textOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#11132E" : "#FFFFFF";
}

/** The no-login card-update page your customers' customers see. Branded as the merchant, not Paymend. */
export default async function UpdateCard({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await findUpdateTarget(token);
  if (!t) notFound();
  const b = t.business;
  const color = /^#[0-9a-f]{6}$/i.test(b.brandColor) ? b.brandColor : "#5EF2B5";
  const usable = targetUsable(t);

  return (
    <>
      {/* Light page in the merchant's colours */}
      <style>{`body{background:#f5f6fa;color:#111827}`}</style>
      <main className="pay-wrap" style={{ ["--brand" as string]: color, ["--brand-text" as string]: textOn(color) }}>
        <div className="pay-card">
          {b.logoUrl && /^https:\/\//.test(b.logoUrl) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={b.logoUrl} alt={b.name} style={{ maxHeight: 40, maxWidth: 200, marginBottom: 18 }} />
          ) : (
            <div style={{ fontWeight: 700, fontSize: "1.1rem", marginBottom: 18 }}>{b.name}</div>
          )}
          {!usable.ok ? (
            <>
              <h1>{usable.reason === "paid" ? "You're all set" : "This link has expired"}</h1>
              <p className="amount">
                {usable.reason === "paid"
                  ? `Your payment to ${b.name} went through. Thank you!`
                  : `Please contact ${b.name} if you still need to update your card.`}
              </p>
            </>
          ) : (
            <>
              <h1>Update your card for {b.name}</h1>
              <p className="amount">
                {t.recovery
                  ? `Your payment of ${formatMoney(t.recovery.amountDue, t.recovery.currency)} didn't go through. Add a card below and we'll take the payment right away.`
                  : "Your card on file expires soon. Add your new card below to keep everything running."}
              </p>
              <CardUpdateForm token={token} publishableKey={env.stripePublishableKey} payLabel={t.recovery ? `Save card and pay ${formatMoney(t.recovery.amountDue, t.recovery.currency)}` : "Save card"} />
            </>
          )}
          <p className="fine">
            Secure card entry by Stripe. {b.name} never sees your full card number.
            {b.supportUrl && /^https:\/\//.test(b.supportUrl) ? (
              <>
                {" "}
                Questions? <a href={b.supportUrl}>Contact {b.name}</a>.
              </>
            ) : null}
          </p>
        </div>
      </main>
    </>
  );
}
