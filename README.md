# Outreach Command Center

Build "OutreachPro", a cold-email outreach app for ONE owner (me). Use Lovable Cloud for auth, database, edge functions and scheduled jobs. Clean, modern dashboard UI (dark sidebar, light content), mobile-friendly because I use it on my phone.

AUTH: email + password login. Only the first registered user may use the app; disable further sign-ups after that. All tables have RLS scoped to auth.uid().

SIDEBAR PAGES: Dashboard, Inboxes, Lists, Campaigns, Replies, Settings.

1) INBOXES (most important – must work first)
- Add unlimited Gmail accounts using Gmail address + Google App Password (16 chars; strip spaces). Fields: sender name, email, app password, daily send limit (default 30), signature (optional), active toggle.
- Store app passwords in a separate table `inbox_secrets` with RLS enabled and NO client policies, so only edge functions using the service role can read them. Never return passwords to the browser.
- Edge function `test-inbox`: verify SMTP login to smtp.gmail.com port 465 with implicit TLS (secure: true). Do NOT use port 587, it is blocked in edge functions. Also verify IMAP login to imap.gmail.com port 993 (TLS). Use npm:nodemailer for SMTP and npm:imapflow for IMAP. Return a plain-English error (e.g. "Wrong app password – create a new one at myaccount.google.com/apppasswords", "2-Step Verification must be on").
- Inbox list shows: email, status (connected / error + message), sent today / daily limit, active toggle, Test button, Edit, Delete. A help box explains how to create a Gmail App Password.

2) LISTS
- Create contact lists. Add contacts manually or import CSV (map columns: email, first_name, last_name, company, website, plus any extra columns saved as JSON custom fields).
- De-duplicate by email per list, validate email format, show counts. Contact statuses: active, replied, bounced, unsubscribed.

3) CAMPAIGNS
- Create a campaign: pick one or more lists, pick one or more sending inboxes (rotate between them), set sending window (days of week, start/end hour, timezone default Africa/Lagos), and min/max random gap between sends (default 3–8 minutes).
- Sequence builder: Step 1 email + any number of follow-up steps, each with "wait X days" and subject/body. Follow-ups are sent as replies in the same Gmail thread (same subject with "Re:", In-Reply-To/References headers).
- Personalization variables like {{first_name}}, {{company}}, {{website}}, any custom field, with fallback syntax {{first_name|there}}, and spintax {Hi|Hello}. Live preview with a real contact.
- Plain-text style emails (no tracking pixels, no link tracking).
- Campaign states: draft, active, paused, completed. Stats: sent, replied, reply rate, bounced, per step.

4) SENDING ENGINE
- Edge function `send-scheduler` run every 5 minutes by pg_cron + pg_net. For each active campaign inside its sending window, pick due contacts, choose an active inbox under its daily limit, send via SMTP 465, store message-id and thread info in `sent_emails`, schedule the next step. Respect the random gap per inbox. Stop a contact's sequence when they reply, bounce or unsubscribe.

5) REPLY DETECTION + REPLIES INBOX
- Edge function `check-replies` run every 5 minutes: connect to each inbox via IMAP, read new INBOX messages since last check, match them to sent emails via In-Reply-To/References or sender email. Ignore auto-replies/out-of-office (Auto-Submitted header, common subjects) and detect bounces (mailer-daemon) → mark contact bounced.
- Real replies are saved to `replies`, mark the contact "replied" and stop their follow-ups.
- Replies page: unified inbox of all real replies across all Gmail accounts, unread badge, open the full thread, and reply from the app (sent from the same Gmail inbox, in the same thread). Labels: interested, not interested, follow up later.

6) DASHBOARD: totals for today/7 days (sent, replies, reply rate), inbox health, active campaigns, latest replies.

Build everything with real working backend logic, not mock data. Prioritize in this order if needed: Inboxes + test-inbox, Lists, Campaigns, send-scheduler, check-replies, Replies page, Dashboard.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/3fc43e8e-1983-4852-a8a9-f98f2f705397).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
