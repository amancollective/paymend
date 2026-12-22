/**
 * Paymend's retry and reminder schedule.
 *
 * Stripe's default dunning retries on a fixed timer. Paymend instead looks at
 * *why* the charge failed and picks a schedule that fits:
 *
 *  - soft         Temporary issuer trouble (generic_decline, do_not_honor, processing_error...).
 *                 Retry quickly, then back off: day 1, 3, 5, 8.
 *  - funds        Insufficient funds / limits. Retrying tomorrow rarely helps, so retries
 *                 are aimed at likely paydays: the next Friday or the 1st/15th of the month,
 *                 whichever comes first and is at least 2 days after the previous attempt.
 *  - card_update  The card itself is wrong or expired. One retry after 4 days (card networks'
 *                 account updaters often refresh expired cards); otherwise the customer must
 *                 update the card, so the emails do the work.
 *  - customer_action  The bank wants the cardholder to authenticate (3-D Secure). Retrying
 *                 off-session would fail again, so no retries; the card-update page handles it.
 *  - hard         Lost/stolen/fraud and other "do not try again" codes. Card network rules
 *                 penalise retrying these, so Paymend never retries; it only asks for a new card.
 *
 * All retries land on a weekday at 14:00 UTC (morning in the Americas, afternoon in Europe)
 * and only inside the recovery window (21 days from the first failure). Reminder emails go
 * out on day 0, 3, 7 and 12 regardless of category, and stop as soon as the invoice is paid.
 */

export type DeclineCategory = "soft" | "funds" | "card_update" | "customer_action" | "hard";

export const RECOVERY_WINDOW_DAYS = 21;
export const RETRY_HOUR_UTC = 14;
export const EMAIL_STEP_OFFSETS_DAYS = [0, 3, 7, 12] as const;
export const MAX_RETRIES: Record<DeclineCategory, number> = {
  soft: 4,
  funds: 4,
  card_update: 1,
  customer_action: 0,
  hard: 0,
};
const SOFT_OFFSETS_DAYS = [1, 3, 5, 8];
const CARD_UPDATE_OFFSET_DAYS = 4;
const FUNDS_MIN_GAP_DAYS = 2;

const HARD = new Set([
  "lost_card",
  "stolen_card",
  "pickup_card",
  "fraudulent",
  "merchant_blacklist",
  "restricted_card",
  "security_violation",
  "revocation_of_all_authorizations",
  "revocation_of_authorization",
  "stop_payment_order",
  "do_not_try_again",
  "transaction_not_allowed",
  "invalid_account",
  "new_account_information_available",
]);
const CARD_UPDATE = new Set([
  "expired_card",
  "incorrect_number",
  "invalid_number",
  "invalid_expiry_month",
  "invalid_expiry_year",
  "incorrect_cvc",
  "invalid_cvc",
  "incorrect_zip",
  "incorrect_postal_code",
  "card_not_supported",
  "currency_not_supported",
  "invalid_card_type",
  "expired_payment_method",
]);
const FUNDS = new Set([
  "insufficient_funds",
  "card_velocity_exceeded",
  "withdrawal_count_limit_exceeded",
  "balance_insufficient",
]);
const CUSTOMER_ACTION = new Set([
  "authentication_required",
  "invoice_payment_intent_requires_action",
  "payment_intent_authentication_failure",
  "approve_with_id",
  "online_or_offline_pin_required",
  "offline_pin_required",
  "online_pin_required",
]);

export function classifyDecline(code: string | null | undefined): DeclineCategory {
  const c = (code ?? "").toLowerCase();
  if (HARD.has(c)) return "hard";
  if (CARD_UPDATE.has(c)) return "card_update";
  if (FUNDS.has(c)) return "funds";
  if (CUSTOMER_ACTION.has(c)) return "customer_action";
  return "soft"; // generic_decline, do_not_honor, processing_error, try_again_later, unknown...
}

const DAY = 24 * 60 * 60 * 1000;

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY);
}

/** Same calendar day at RETRY_HOUR_UTC, moved forward to Monday if it falls on a weekend. */
export function atRetrySlot(d: Date): Date {
  const out = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RETRY_HOUR_UTC));
  const dow = out.getUTCDay();
  if (dow === 6) return addDays(out, 2);
  if (dow === 0) return addDays(out, 1);
  return out;
}

export function windowEnd(failedAt: Date): Date {
  return addDays(failedAt, RECOVERY_WINDOW_DAYS);
}

/** Next likely payday on/after `from`: next Friday, the 1st, or the 15th (moved to a weekday). */
export function nextPaydaySlot(from: Date): Date {
  const candidates: Date[] = [];
  // next Friday (or today if Friday)
  const daysToFriday = (5 - from.getUTCDay() + 7) % 7;
  candidates.push(addDays(from, daysToFriday));
  for (let m = 0; m <= 1; m++) {
    for (const dom of [1, 15]) {
      candidates.push(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + m, dom, RETRY_HOUR_UTC)));
    }
  }
  const slots = candidates.map(atRetrySlot).filter((c) => c.getTime() >= from.getTime());
  slots.sort((a, b) => a.getTime() - b.getTime());
  return slots[0];
}

export interface RetryInput {
  category: DeclineCategory;
  failedAt: Date;
  /** Paymend-initiated retries already made for this invoice. */
  attemptsSoFar: number;
  /** When the last attempt (Stripe's or Paymend's) happened; defaults to failedAt. */
  lastAttemptAt?: Date;
}

/** When Paymend should retry next, or null if it shouldn't retry again. */
export function nextRetryAt(input: RetryInput): Date | null {
  const { category, failedAt, attemptsSoFar } = input;
  const last = input.lastAttemptAt ?? failedAt;
  if (attemptsSoFar >= MAX_RETRIES[category]) return null;

  let at: Date | null = null;
  switch (category) {
    case "soft":
      at = atRetrySlot(addDays(failedAt, SOFT_OFFSETS_DAYS[attemptsSoFar]));
      break;
    case "funds":
      at = nextPaydaySlot(addDays(last, FUNDS_MIN_GAP_DAYS));
      break;
    case "card_update":
      at = atRetrySlot(addDays(failedAt, CARD_UPDATE_OFFSET_DAYS));
      break;
    default:
      return null;
  }
  // Never schedule into the past relative to the last attempt, never past the window.
  if (at.getTime() <= last.getTime()) at = atRetrySlot(addDays(last, 1));
  if (at.getTime() > windowEnd(failedAt).getTime()) return null;
  return at;
}

/** When reminder email number `step` (0-based) should go out, or null if the sequence is done. */
export function emailAt(step: number, failedAt: Date): Date | null {
  if (step < 0 || step >= EMAIL_STEP_OFFSETS_DAYS.length) return null;
  return addDays(failedAt, EMAIL_STEP_OFFSETS_DAYS[step]);
}

/** Every retry Paymend would make for a failure, assuming each one fails (for previews/docs). */
export function previewSchedule(category: DeclineCategory, failedAt: Date): Date[] {
  const out: Date[] = [];
  let last = failedAt;
  for (let i = 0; i < 10; i++) {
    const at = nextRetryAt({ category, failedAt, attemptsSoFar: i, lastAttemptAt: last });
    if (!at) break;
    out.push(at);
    last = at;
  }
  return out;
}
