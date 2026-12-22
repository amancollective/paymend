import type { DeclineCategory } from "../recovery/schedule";

export type TemplateKey = "dunning_0" | "dunning_1" | "dunning_2" | "dunning_3" | "expiry_warning";

export const TEMPLATE_KEYS: TemplateKey[] = ["dunning_0", "dunning_1", "dunning_2", "dunning_3", "expiry_warning"];

export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  dunning_0: "Day 0: right after the payment fails",
  dunning_1: "Day 3: first reminder",
  dunning_2: "Day 7: second reminder",
  dunning_3: "Day 12: final reminder",
  expiry_warning: "Card expiring soon (sent before it fails)",
};

export interface Template {
  subject: string;
  body: string;
}

/**
 * Default copy. Customers can rewrite any of these in Settings.
 * Variables: {{first_name}} {{customer_name}} {{business_name}} {{sender_name}} {{amount}}
 * {{reason}} {{card_last4}} {{expiry}}. The card-update button is added under the body.
 */
export const DEFAULT_TEMPLATES: Record<TemplateKey, Template> = {
  dunning_0: {
    subject: "Your {{business_name}} payment didn't go through",
    body: `Hi {{first_name}},

We tried to charge {{amount}} for your {{business_name}} subscription, but the payment didn't go through. {{reason}}

You can update your card in one step with the button below. No login needed.

Thanks,
{{sender_name}}`,
  },
  dunning_1: {
    subject: "Reminder: your {{business_name}} payment is still due",
    body: `Hi {{first_name}},

Just a quick reminder that your {{business_name}} payment of {{amount}} is still due. {{reason}}

Updating your card takes about a minute and keeps everything running as it is.

Thanks,
{{sender_name}}`,
  },
  dunning_2: {
    subject: "Your {{business_name}} account needs a working card",
    body: `Hi {{first_name}},

We still haven't been able to collect {{amount}} for your {{business_name}} subscription. We'd hate for your account to be interrupted over a card problem.

Use the button below to add a new card. It only takes a moment.

Thanks,
{{sender_name}}`,
  },
  dunning_3: {
    subject: "Final reminder: your {{business_name}} subscription",
    body: `Hi {{first_name}},

This is our last reminder about the {{amount}} payment for {{business_name}}. If the card isn't updated soon, your subscription may be cancelled.

If you meant to keep it, the button below fixes it in one step. If you meant to leave, no action is needed, and thank you for being a customer.

{{sender_name}}`,
  },
  expiry_warning: {
    subject: "Your card for {{business_name}} expires soon",
    body: `Hi {{first_name}},

The card ending in {{card_last4}} that you use for {{business_name}} expires at the end of {{expiry}}. To avoid any interruption, you can add your new card now.

Thanks,
{{sender_name}}`,
  },
};

export const REASON_LINES: Record<DeclineCategory, string> = {
  soft: "This is often a temporary problem at the bank. We'll try again automatically, or you can update your card now.",
  funds: "The bank declined it, which can happen when a limit is reached. We'll try again in a few days, or you can use a different card now.",
  card_update: "It looks like the card on file has expired or one of its details has changed.",
  customer_action: "Your bank needs you to confirm this payment. It only takes a moment.",
  hard: "Your bank asked us not to use this card again, so we need a new one to keep your account active.",
};

export type Vars = Record<string, string | number | null | undefined>;

export function interpolate(text: string, vars: Vars): string {
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, k: string) => {
    const v = vars[k];
    return v === null || v === undefined ? "" : String(v);
  });
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const HEX = /^#[0-9a-f]{6}$/i;

function readableTextOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? "#11132E" : "#FFFFFF";
}

export interface BrandedEmailInput {
  template: Template;
  vars: Vars;
  brand: { name: string; color?: string | null; logoUrl?: string | null };
  button?: { label: string; url: string };
  footer?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Turns a plain-text template into a simple, client-safe HTML email plus a text version. */
export function renderBrandedEmail(input: BrandedEmailInput): RenderedEmail {
  const subject = interpolate(input.template.subject, input.vars).replace(/\s+/g, " ").trim();
  const bodyText = interpolate(input.template.body, input.vars).trim();
  const color = input.brand.color && HEX.test(input.brand.color) ? input.brand.color : "#5EF2B5";
  const btnText = readableTextOn(color);

  const paragraphs = bodyText
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;line-height:1.55">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");

  const header = input.brand.logoUrl && /^https:\/\//.test(input.brand.logoUrl)
    ? `<img src="${escapeHtml(input.brand.logoUrl)}" alt="${escapeHtml(input.brand.name)}" style="max-height:40px;max-width:200px">`
    : `<strong style="font-size:18px">${escapeHtml(input.brand.name)}</strong>`;

  const button = input.button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(input.button.url)}" style="display:inline-block;background:${color};color:${btnText};text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${escapeHtml(input.button.label)}</a></p>`
    : "";

  const footer = input.footer
    ? `<p style="margin:24px 0 0;font-size:12px;color:#6b7280;line-height:1.5">${escapeHtml(input.footer)}</p>`
    : "";

  const html = `<!doctype html>
<html><body style="margin:0;background:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6fa;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;border-top:4px solid ${color};padding:28px">
<tr><td style="padding-bottom:20px">${header}</td></tr>
<tr><td style="font-size:15px">
${paragraphs}
${button}
${footer}
</td></tr></table>
</td></tr></table>
</body></html>`;

  const text = [bodyText, input.button ? `${input.button.label}: ${input.button.url}` : "", input.footer ?? ""]
    .filter(Boolean)
    .join("\n\n");

  return { subject, html, text };
}
