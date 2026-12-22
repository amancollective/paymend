import { getDb, schema } from "../db";
import { env } from "../env";
import { newId } from "../ids";

export interface OutgoingEmail {
  kind: string;
  to: string;
  fromName?: string;
  replyTo?: string | null;
  subject: string;
  html: string;
  text: string;
  businessId?: string | null;
  recoveryId?: string | null;
}

export interface SendResult {
  ok: boolean;
  id: string;
  status: "sent" | "logged" | "failed";
  error?: string;
}

function sanitizeName(name: string) {
  return name.replace(/[<>"\r\n]/g, "").trim().slice(0, 80) || env.emailFromName;
}

/**
 * Sends an email through the configured provider and records it in email_log.
 * EMAIL_PROVIDER=log (default) only records it: handy for local runs, where /dev/outbox shows it.
 */
export async function sendEmail(msg: OutgoingEmail): Promise<SendResult> {
  const db = await getDb();
  const id = newId("em");
  const from = `${sanitizeName(msg.fromName ?? env.emailFromName)} <${env.emailFromAddress}>`;
  let status: SendResult["status"] = "logged";
  let providerId: string | null = null;
  let error: string | undefined;

  if (env.emailProvider === "resend") {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.resendApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": id,
        },
        body: JSON.stringify({
          from,
          to: [msg.to],
          reply_to: msg.replyTo || undefined,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          tags: [{ name: "kind", value: msg.kind.replace(/[^a-zA-Z0-9_-]/g, "_") }],
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (res.ok) {
        status = "sent";
        providerId = body.id ?? null;
      } else {
        status = "failed";
        error = body.message ?? `HTTP ${res.status}`;
      }
    } catch (e) {
      status = "failed";
      error = e instanceof Error ? e.message : String(e);
    }
  } else if (!env.isProduction && process.env.VITEST !== "true") {
    console.log(`[email:log] to=${msg.to} subject="${msg.subject}" (see /dev/outbox)`);
  }

  await db.insert(schema.emailLog).values({
    id,
    businessId: msg.businessId ?? null,
    recoveryId: msg.recoveryId ?? null,
    kind: msg.kind,
    to: msg.to,
    from,
    replyTo: msg.replyTo ?? null,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    provider: env.emailProvider,
    providerId,
    status,
    error: error ?? null,
  });

  return { ok: status !== "failed", id, status, error };
}
