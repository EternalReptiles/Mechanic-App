# Spannr

Job management for mobile mechanics and workshops: customers, vehicles, bookings, quotes, tax invoices and job photos. It runs as an installable web app (PWA) on a phone, tablet or computer, and keeps working offline.

## Features

- **For mobile mechanics, workshops, or both.** Each job is marked "at customer" or "in workshop". Workshop jobs have a check-in (key tag, drop-off, promised-by time, collected), a one-tap "Car's ready" text, and a **workshop board** showing every car by stage: Booked in, In progress, On hold, Ready for pickup.
- **Video walk-around.** Record the car in the app (or choose a video), list the recommended work with priorities and prices (flagged inspection items are filled in automatically), and text or email a link. The customer watches, taps Yes or No for each item, and signs, with no app or login. You get a dashboard alert, a one-tap "add approved work to job", and a printable approval record (time, IP address, device, signature, and a SHA-256 fingerprint of what was shown). The quote is locked once sent, and the response is locked once signed.
- **Remote sign-off.** From the Billing tab, send the quote (before work) or the finished job (after work) to the customer's phone. They see the itemised amount (and the payment due date for a sign-off), tick to agree to your terms & conditions, and sign. The signed record captures exactly what they agreed to.
- **Terms & conditions.** These are editable in Settings and shown on every sign-off and walk-around. The defaults cover payment due date, approved work only, customer-supplied parts, existing faults and declined work, parts warranty, and the Australian Consumer Law statement. Have a lawyer review them.
- **Automatic booking messages.** A confirmation is sent when a job is booked (and again if the time changes), plus a reminder 2, 24 or 48 hours before, by SMS (Mobile Message, with ClickSend as a fallback) and/or email (Resend). The server sends them, so they go out even when every phone is off. Nothing is sent 9pm–7:30am. Wording is editable, customers can be opted out, and each job shows what was sent.
- **Teams.** Owners invite staff by email as Admin or Technician. Jobs can be assigned to a technician, who can filter to "My jobs". Technicians don't see takings or business settings.
- **Cloud sync that works without signal.** Data is saved on the device first and synced when there's reception, with a status badge. Photos sync through private cloud storage.

- **Dashboard**: money owing, overdue invoices, paid this month, a count of jobs at each stage, and today's and tomorrow's bookings.
- **Jobs**: each job moves through Quote → Scheduled → In progress → Completed → Invoiced → Paid, with one tap per step. You can search by name, rego, job number or address.
- **Job screen with tabs** (Details, Inspection, Billing, Photos & sign) and one big "next step" button. Changes save automatically.
- **Find anything with one search box**: type a name, phone number or rego to pick the customer and the car. New customers and vehicles can be added without leaving the job.
- **Price list and service packages**: save common jobs (for example "Logbook service – 4 cyl" with labour, oil and filter) and add them to a job in one tap.
- **Vehicle inspection**: a checklist with OK / Soon / Urgent / N/A buttons and notes. Flagged items print on the invoice as recommended work, and there's a separate inspection report for the customer.
- **Customer signature**: the customer signs on screen with a finger. The signature appears on the quote and invoice.
- **Service and rego reminders**: track the next service date and km and the rego expiry for each vehicle. The reminders list has a pre-written text message and a one-tap "Book job" button.
- **Payment recording**: mark a job paid by cash, card or bank transfer. The invoice then shows it as paid.
- **On the road**: one tap to call the customer, text them "on my way", or get directions in Google Maps.
- **Quotes and tax invoices**: include your logo, ABN, GST breakdown, due date and bank details. Print them or save them as a PDF, or send them with the share button.
- **Schedule**: a week view of bookings, plus a list of jobs that are not booked yet.
- **Customers**: contact details, their vehicles and full job history.
- **Settings**: business details, logo, labour rate, GST on or off, payment terms, invoice numbering, and backup and restore.

## Running it

```bash
npm install
npm run dev       # development server
npm run build     # production build in dist/
```

**Live site:** https://mechanic-app.withered-bonus-405e.workers.dev, hosted on Cloudflare. Cloudflare builds and publishes automatically whenever `main` changes (`npm run build`, then `npx wrangler deploy`, configured in `wrangler.jsonc`). In the Cloudflare dashboard (Workers & Pages → mechanic-app → Settings → Build) the production branch must be `main`, the build command `npm run build` and the deploy command `npx wrangler deploy` – `npx wrangler preview` only makes previews and fails without a `previews` block. Open the site on your phone and choose **Add to Home Screen** to install it.

The old Netlify site (spannr.netlify.app, `scripts/deploy-netlify.sh`) is no longer used.

## Architecture

- **Front end:** React, TypeScript and Vite, installable as a PWA. Data lives in IndexedDB (Dexie) so the app works offline.
- **Back end:** Supabase (Postgres, Auth and Storage), Sydney region. The schema is in `supabase/migrations/`.
- **Sync** (`src/cloud/sync.ts`): every local write is stamped and marked dirty by Dexie middleware (`src/db.ts`). Pushes are upserts; the server keeps the newest `updated_at` (last write wins). Pulls fetch rows changed since the last cursor by server timestamp, with an overlap window. Deletions sync as tombstones.
- **Security:** row-level security on every table limits users to their own business. Signed-in users get the minimum table permissions; anonymous visitors get none. Job numbers are allocated by the server (`allocate_job_number`) so they stay unique across devices.
- **Config:** `.env` holds the public Supabase URL and publishable key. These are safe to commit because access is enforced by the database. Never commit the secret or service-role key. ## Roadmap

1. ✅ Mechanic workflow: price list, inspections, signatures, reminders, finding customers by rego.
2. ✅ Cloud accounts and sync: sign-up, separate data for each business, staff logins, sync between devices (Supabase).
3. ✅ Workshop mode: check-in, workshop board, technician assignment, "Car's ready" texts, On hold status.
4. ✅ Video walk-around: record a video, send it with a quote, and the customer approves or declines each item and signs online.
5. Customer messages and payments: automatic email and SMS, online quote approval, card payment links (Stripe), Xero export.
6. Selling it: monthly subscriptions (Stripe Billing), a marketing and sign-up site, and onboarding for new shops.

## Automatic messages: setup

These run inside Supabase (`supabase/migrations/0007_auto_messages.sql`). Every minute, `pg_cron` runs `run_notifications()`, which queues due confirmations and reminders and sends them with `pg_net`.

Provider keys are stored in **Supabase → Project Settings → Vault → Secrets**:

| Secret name | Value |
|---|---|
| `mobilemessage_username` | Mobile Message API username (Settings → API) |
| `mobilemessage_password` | Mobile Message API password |
| `mobilemessage_sender` | The Mobile Message dedicated number texts come from, e.g. `61491570006` (replies only work from a number) |
| `clicksend_username` | *(fallback)* ClickSend account username (email), used only while the Mobile Message secrets are missing |
| `clicksend_api_key` | *(fallback)* ClickSend API key |
| `sms_from` | *(optional, ClickSend only)* sender ID or dedicated number |
| `resend_api_key` | Resend API key |
| `email_from` | Sending address on a domain verified in Resend, e.g. `bookings@spannr.au` |

While a provider's keys are missing, its messages are recorded as "Not sent – not set up yet".

### Mobile Message webhooks (customer replies)

In Mobile Message → Settings → API, set both the **Inbound** and **Status** webhook URLs to:

```
https://<project-ref>.supabase.co/functions/v1/sms-inbound?token=<SMS_INBOUND_TOKEN>
```

Optionally create a **Webhook Signing Secret** there too, and save it as the `MOBILEMESSAGE_WEBHOOK_SECRET` Edge Function secret so signed webhooks are checked.

All businesses share Spannr's one number. Each text carries its notification id as `custom_ref`, which comes back on the reply, so replies are filed under the right business. Texts are sent with `ignore_unsubscribes`, because Spannr keeps its own STOP list for each business (`receive_sms`) and Mobile Message's list would block a customer from every business on the number.
