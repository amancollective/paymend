# Contributing to Paymend

Thanks for helping. Paymend charges people's cards and emails them on a business's behalf. Changes that keep charges predictable, never charge the same invoice twice, keep emails honest and easy to stop, and keep card details inside Stripe are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. Run `npm ci` once. Locally Paymend keeps its data in an embedded Postgres in `./.data`, so there is nothing else to install.

```bash
npm run dev        # the app at http://localhost:3000
npm run seed:demo  # optional: a demo login with sample recoveries
npm test           # decline sorting, schedules, webhooks, retries, the card page, emails
npm run typecheck
```

How it fits together:

| Path | What it does |
| --- | --- |
| `src/lib/recovery/schedule.ts` | Sorting declines and working out when to retry and when to email. |
| `src/lib/recovery/engine.ts` | Starting, moving forward and closing recoveries; retries and reminder emails. |
| `src/lib/recovery/card-update.ts` | The no-login card-update page: saving the new card and paying the invoice. |
| `src/lib/recovery/expiry.ts` | Warning customers before their card expires. |
| `src/lib/webhooks.ts` | Checking and handling Stripe's webhook events. |
| `src/lib/email/` | Email templates and sending (Resend, or stored only). |
| `src/lib/db/` | The database tables (Drizzle) and the connection. |
| `src/app/` | The pages and API routes (Next.js App Router). |
| `netlify/functions/` | Scheduled functions for Netlify. Any other host can call the scheduler itself. |
| `tests/` | Tests with Vitest and a pretend Stripe. |
| `site/` | The documentation page and demo for GitHub Pages. |

## Guidelines

- **Stripe keeps the cards.** Paymend never sees card numbers; customers type them into Stripe's own form.
- **One charge per attempt.** Every retry and card-page payment carries an idempotency key, so a repeated request can't charge twice.
- **No retries on hard declines.** Stolen, lost or blocked cards get a request for a new card, never another charge attempt.
- **Hands back after 21 days.** Paymend works each failed invoice for three weeks, then returns it to your own Stripe settings.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
