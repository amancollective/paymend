<p align="center"><img src="assets/brand/paymend-logo-on-bg.png" alt="Paymend" width="420"></p>

# Paymend

**Win back failed subscription payments on Stripe, from your own server.**

When a customer's subscription payment fails, Paymend works out why, retries at a better time,
and emails the customer in your brand with a link to update their card in one step. A dashboard
shows what came back, what's still at risk and what was lost.

It's for SaaS businesses that bill with Stripe Billing. You run your own copy with your own
Stripe key, so payments stay in your Stripe account and card numbers stay with Stripe.

[**Try the demo**](https://amancollective.github.io/paymend/demo/) ·
[See what customers see](https://amancollective.github.io/paymend/demo/card.html) ·
[Install it](#install-it)

![Paymend's dashboard for a made-up analytics company, with the card-update page a customer sees beside it](site/example.png)

## What it does

- **Sorts every decline.** A bank hiccup, not enough money, an expired or blocked card, or a
  bank that wants the customer to confirm the payment. Each gets its own plan.
- **Retries at better times.** It pauses Stripe's own retries on the invoice and runs its own
  schedule (below). It never retries stolen, lost or blocked cards.
- **Emails in your brand.** Up to four reminders, from your name, with your logo and colour.
  You can rewrite each one in Settings, and send yourself a test.
- **One-step card update.** Each email links to a page with no login. The customer adds a card in
  Stripe's own form, it becomes their default, and the unpaid invoice is paid there and then.
  If the bank asks for 3-D Secure, the page shows it.
- **Card-expiry warnings.** Customers whose card on file expires in the next 30 days get one
  email to update it before anything fails.
- **What came back.** Money recovered this month and all time, still at risk, lost, the recovery
  rate, how each payment came back, and a monthly report.

### The schedule

| Why it failed | Retries | Emails |
| --- | --- | --- |
| Bank hiccup (`do_not_honor`, `generic_decline`, ...) | Days 1, 3, 5 and 8 | Days 0, 3, 7 and 12 |
| Not enough money (`insufficient_funds`, ...) | Up to 4, each on the next Friday or the 1st or 15th | Same |
| Card expired or wrong | Once, after 4 days | Same |
| Bank wants the customer to confirm | None, the card page handles it | Same |
| Card stolen, lost or blocked | None | Same |

Retries happen on a weekday at 14:00 UTC. Emails stop as soon as the invoice is paid, voided or
the subscription is cancelled. After 21 days Paymend gives up on the invoice and hands it back to
your Stripe settings, which then do whatever you've set for unpaid invoices. The schedule is in
[`src/lib/recovery/schedule.ts`](src/lib/recovery/schedule.ts).

## Install it

You need:

- **Node 20 or newer** to run it on your computer.
- **A Stripe account** that bills subscriptions. Start in test mode.
- **Postgres** in production. The free tier of [Neon](https://neon.tech) or Supabase is enough.
  On your computer Paymend uses an embedded Postgres in `./.data`, so there's nothing to install.
- **A host for a Next.js app.** Netlify's free plan works and runs the scheduler for you
  (see [Deploying](#deploying)). Any Node host works if something calls the scheduler.
- **[Resend](https://resend.com)** to send the emails, with a domain you've verified there.
  Until then, emails are only stored, and you can read them at `/dev/outbox` on your computer.

### Try it on your computer

```bash
git clone https://github.com/amancollective/paymend
cd paymend
npm ci
cp .env.example .env.local      # placeholders are fine for a first look
npm run seed:demo               # optional: a demo login with sample recoveries
npm run dev                     # http://localhost:3000
```

With the demo data, sign in as `demo@paymend.local` with the password `demo-password-123`.

Without it, the first person to open the app creates the account and names the business. After
that, sign-up is closed. Teammates join with `/signup?invite=` followed by your `INVITE_CODE`.

### Connect your Stripe account

1. In Stripe (test mode), go to **Developers → API keys**. Put the secret key in
   `STRIPE_SECRET_KEY` and the publishable key in `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`.
2. Restart the app, open **Setup** and press **Check my Stripe key**. Paymend reads your newest
   invoice to make sure the key works. Nothing happens to failed payments until this passes.
3. Add a webhook in **Developers → Webhooks** pointing at `{APP_URL}/api/webhooks/stripe`, with
   these events: `invoice.payment_failed`, `invoice.paid`, `invoice.voided`,
   `invoice.marked_uncollectible` and `customer.subscription.deleted`. Put its signing secret in
   `STRIPE_WEBHOOK_SECRET`.
4. Follow the rest of the Setup page: your brand, and two changes in Stripe's own failed-payment
   settings so customers don't get two sets of emails or two retry schedules.

You can use a restricted key instead of the secret key. Paymend calls these parts of Stripe's
API, so the key needs them: Invoices (write: to read, retry, pause and hand back), Customers
(write: to set the new default card), Subscriptions (write), Setup Intents (write), Payment
Intents (read: to see why a charge failed) and Payment Methods (read: card expiry dates).

To try it from your computer, the [Stripe CLI](https://docs.stripe.com/stripe-cli) can forward
events:

```bash
stripe listen --forward-to localhost:3000/api/webhooks/stripe
```

It prints a `whsec_...` secret to use as `STRIPE_WEBHOOK_SECRET` while you test. Then, in test
mode:

1. Create a customer with the test card `4000 0000 0000 0341` (it attaches, then every charge
   fails) and give them a monthly subscription.
2. The first invoice fails. A recovery appears on the dashboard, and the first email is at
   `/dev/outbox`.
3. Open the card-update link from the email and enter `4242 4242 4242 4242`. The invoice is paid
   and the recovery shows as recovered.
4. To see a retry sooner, call the scheduler (below) after moving a recovery's `next_retry_at`
   into the past in the database.

### Settings

Every setting is an environment variable. [`.env.example`](.env.example) lists them all.

| Variable | What it's for |
| --- | --- |
| `APP_URL` | The public address of the app, used in emails and card-update links. |
| `DATABASE_URL` | Postgres. Leave empty on your computer for the embedded one. |
| `STRIPE_SECRET_KEY` | Your Stripe secret key (or restricted key). |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Your Stripe publishable key, for the card form. Fixed at build time, so rebuild after changing it. |
| `STRIPE_WEBHOOK_SECRET` | The signing secret of your Stripe webhook. |
| `EMAIL_PROVIDER` | `resend` to send emails, `log` to only store them. |
| `RESEND_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME` | Sending through Resend. Emails go from this address, with your sender name from Settings, and replies go to the reply-to address you set there. |
| `INVITE_CODE` | Lets teammates sign up. Leave empty to allow nobody else. |
| `CRON_SECRET` | A long random string the scheduler sends. |

### The scheduler

Retries, reminder emails and hand-backs happen when something calls `/api/cron/tick` with
`Authorization: Bearer $CRON_SECRET`, every 15 to 60 minutes. Add `?expiry=1` once a day to also
send card-expiry warnings. Each call stops starting new work after 20 seconds and leaves the rest
for the next one.

On Netlify, the two scheduled functions in `netlify/functions` do this for you: every 30 minutes,
and once a day at 15:00 UTC with the expiry warnings. Elsewhere, use your host's cron or any
scheduler:

```bash
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://billing.example.com/api/cron/tick
```

## Deploying

On Netlify:

1. Make a Postgres database (for example on Neon) and copy its **pooled** connection string into
   `DATABASE_URL`, because each Netlify function opens its own connections.
2. In Netlify, add a new project from your copy of this repository. `netlify.toml` already sets
   the build (database migrations, then the Next.js build) and Node 22.
3. Set every variable from `.env.example` in the project's environment variables, with `APP_URL`
   set to the final address.
4. Point your Stripe webhook at the new address, open the app, create your account and follow
   the Setup page.
5. For email, verify a sending domain in Resend (for example `mail.yourdomain.com`), then set
   `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `EMAIL_FROM_ADDRESS`.

Netlify only runs scheduled functions on the published production deploy. To try one, open
**Logs → Functions**, pick it and press **Run now**.

On any other host: run `npm run db:migrate`, then `npm run build` and `npm start`, and call the
scheduler as above.

## Good to know

- **It's for Stripe Billing subscriptions.** Paymend acts on failed subscription invoices. One-off
  payments and other billing systems aren't covered.
- **Your account, your rules.** If your Stripe account is also a Connect platform, Paymend ignores
  events about your connected accounts and only works on your own invoices.
- **Emails need your words checked.** The default emails are plain and polite. Read them in
  Settings and change anything that doesn't sound like you before you go live.
- **One business per copy.** Paymend runs for one Stripe account. Run another copy for another
  business.
- **The sign-in rate limiter is in memory,** so it counts per server instance.
- **Card-expiry warnings** look through all your active subscriptions in one daily run. With a
  very large number of subscriptions, that run may need splitting up to fit your host's time
  limit.

## For developers

```bash
npm run dev          # the app at http://localhost:3000
npm run seed:demo    # a demo login with sample recoveries
npm test             # decline sorting, schedules, webhooks, retries, the card page, emails
npm run typecheck
```

The tests use Vitest with a pretend Stripe for API calls and Stripe's real webhook signature
checks, and an in-memory Postgres.

| Where | What |
| --- | --- |
| `src/lib/recovery/schedule.ts` | Sorting declines and working out when to retry and when to email. |
| `src/lib/recovery/engine.ts` | Starting, moving forward and closing recoveries; retries and reminder emails. |
| `src/lib/recovery/card-update.ts` | The no-login card-update page: saving the new card and paying the invoice. |
| `src/lib/recovery/expiry.ts` | Warning customers before their card expires. |
| `src/lib/webhooks.ts` | Checking and handling Stripe's webhook events. |
| `src/lib/email/` | Email templates and sending. |
| `src/lib/db/` | The database tables (Drizzle) and the connection. |
| `src/app/` | The pages and API routes (Next.js App Router). |
| `netlify/functions/` | Scheduled functions for Netlify. |
| `tests/` | The tests. |
| `site/` | The documentation page and demo on GitHub Pages. `scripts/capture-demo.mjs` saves the demo from a running copy. |

See [CONTRIBUTING.md](CONTRIBUTING.md) to help, [SECURITY.md](SECURITY.md) to report a security
problem, and [docs/brand.md](docs/brand.md) for the logo and colours.

## Want help?

Paymend is made by Aman Dudeja. To get it set up on your Stripe account, get in touch at
[amandudeja.com](https://amandudeja.com).

## Licence

Paymend is free software under the [GNU Affero General Public Licence, version 3](LICENSE). If
you change it and let other people use it over a network, you have to offer them your changed
source code too.

Stripe is a trademark of Stripe, Inc. Paymend isn't made by or connected with Stripe.
