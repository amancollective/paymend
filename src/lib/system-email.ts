import { env } from "./env";
import { sendEmail } from "./email/send";
import { renderBrandedEmail } from "./email/templates";

const PAYMEND_BRAND = { name: "Paymend", color: "#5EF2B5", logoUrl: null as string | null };

export async function sendPasswordReset(to: string, token: string) {
  const url = `${env.appUrl}/reset/${encodeURIComponent(token)}`;
  const r = renderBrandedEmail({
    template: {
      subject: "Reset your Paymend password",
      body: `Someone asked to reset the password for this Paymend account. The link below works for one hour.

If it wasn't you, you can ignore this email; your password won't change.`,
    },
    vars: {},
    brand: PAYMEND_BRAND,
    button: { label: "Choose a new password", url },
  });
  return sendEmail({ kind: "password_reset", to, subject: r.subject, html: r.html, text: r.text });
}
