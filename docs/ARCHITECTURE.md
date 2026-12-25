# Welcome Desk architecture

## Goal and boundary

Build an SMS receptionist for a solo cash-pay massage studio. The owner uses Google Calendar as the live schedule. Clients who opted in at booking receive a reminder about 24 hours before an appointment and can confirm or request another time by text. The owner uses a small dashboard to inspect exceptions and configuration. All demo data is synthetic.

Welcome Desk is the owner-facing product name; client texts identify only the practice. The first release handles one owner, one calendar, one timezone and one Twilio number per practice. Appointment creation and payment remain in the owner's existing booking flow. The service does not send clinical or treatment details.

## Components

- **Web app:** responsive owner dashboard, onboarding, consent and message status, manual exception queue.
- **API:** authenticated dashboard endpoints, Google OAuth callback, Twilio inbound and delivery webhooks, and a cron protected reminder endpoint.
- **Worker logic:** idempotent scan for upcoming events, outbound SMS queue, constrained reply interpreter, slot search and calendar update.
- **Persistence:** managed Postgres with tenant scoped records, unique keys, encrypted provider credentials and an outbox.
- **Providers:** Google Calendar API for event reads, free/busy and updates; Twilio Messaging API for outbound and webhooks. External services stay disabled until the owner supplies credentials and finishes provider setup.

Vercel hosts the app and scheduled jobs. GitHub Actions can run type checks and tests against each change. Jobs use leases and bounded retries. A provider timeout with an unknown outcome enters reconciliation rather than a blind retry; it is never treated as delivered or completed.

## Data model

Every tenant owned row includes `practice_id`; every dashboard query checks membership. Timestamps are UTC, with an IANA timezone saved on the practice.

| Entity | Essential fields and constraints |
| --- | --- |
| `practices` | `id`, display name, timezone, reminder lead time, quiet hours, active status |
| `users` and `memberships` | authenticated user ID; unique `(practice_id, user_id)`, owner role |
| `calendar_connections` | practice ID, Google account ID, calendar ID, encrypted refresh token, token status, last sync cursor |
| `messaging_connections` | practice ID, Twilio account/number identifiers, encrypted credential reference, registration and send status |
| `clients` | practice ID, minimal display name, normalized phone stored encrypted, phone lookup HMAC; a phone shared by multiple clients is not eligible for automated replies until the owner resolves the ambiguity |
| `consent_events` | immutable grant/revoke event, client ID, practice ID, phone lookup HMAC, channel/scope, disclosure version, source and timestamp; changing a number requires a new grant |
| `suppressed_numbers` | practice ID, phone lookup HMAC, suppression reason and timestamp; retained independently of client deletion under the approved policy |
| `appointments` | practice ID, client ID, calendar ID, Google event ID, start/end UTC, Google event ETag, status; unique `(practice_id, calendar_id, google_event_id)` |
| `conversations` | appointment ID, phone lookup HMAC, state, reply deadline, last message time, current offer ID, version for optimistic locking; at most one active conversation per practice/phone |
| `messages` | direction, client/appointment IDs, provider SID, minimal body, intent, send/delivery state; unique provider SID when present |
| `reschedule_offers` | appointment ID, offered slots in UTC, expiration, selection, status; one active offer per appointment |
| `outbox_jobs` | kind, idempotency key, payload reference, lease expiry, attempt count, send-by deadline, next attempt and state including `send_unknown`; unique idempotency key |
| `webhook_receipts` | provider, inbound MessageSid or status key `(MessageSid, MessageStatus)`, durable work ID and processed time; unique provider/event key |
| `audit_events` | actor, practice ID, action, resource reference, time and outcome; no message or health text |

The owner explicitly links a selected Google event to one client in the dashboard. The link action writes a private extended property to that event and records its exact event ID/instance ID; copied events and unmatched recurring instances are never assumed to inherit the link. Unknown or mismatched events are never messaged; the dashboard lists them as unlinked for owner action. The dashboard includes client creation, phone correction and a link/unlink action. Store only data needed to deliver the appointment workflow. Retention windows and export/deletion operations are set before production onboarding. Consent event client references are nullable or restrict deletion; client deletion must not cascade into immutable consent or suppression evidence. Provider secrets are never returned to the browser.

## State machine

An appointment conversation moves through `scheduled` → `reminder_queued` → `awaiting_reply`. A valid “yes” moves to `confirmed`; a clear change request from either `awaiting_reply` or `confirmed` moves to `checking_slots`, then `offer_pending` or `owner_review`. A valid slot choice moves through `reschedule_committing` to `rescheduled`. A later change request after a completed reschedule goes to owner review in v1. For the new start time, the scanner automatically opens a fresh conversation about 24 hours before the visit if consent remains valid. An expired offer, provider uncertainty, calendar conflict or unsupported request moves to `owner_review`; owner action resolves it to `confirmed`, `rescheduled`, `closed` or a fresh offer. Cancellation requests create an urgent owner exception; only the owner or existing booking flow cancels the event.

Opt-out is a client/phone-level suppression state, not an appointment state. It blocks all subsequent appointment sends, except a fixed HELP reply and the provider's opt-out confirmation. A new conversation can start only when consent for the current phone is valid. An inbound reply is automated only when one unexpired active conversation matches the practice and phone; multiple or late matches go to owner review without revealing an appointment. If a second appointment for the same phone reaches reminder time while another conversation is active, the owner receives an exception and no ambiguous reminder is sent.

At the reply deadline or appointment start, a sweeper closes `awaiting_reply`, `confirmed` and `rescheduled` conversations. Unresolved `owner_review` stays visible as an overdue exception until the owner explicitly closes it, with an escalation notification at the deadline. All transitions require a matching practice, appointment and current state/version. At most one active offer exists per appointment. Duplicate inbound callbacks return success without repeating side effects.

## Message and scheduling flow

1. The owner links a calendar event to one client and captures explicit SMS opt-in for that exact phone number, recording disclosure text/version, source and time. Shared phone numbers require owner handling rather than automated replies.
2. The reminder scanner finds events around 24 hours before start, establishes an unexpired conversation match before dispatch, and creates an outbox record keyed by appointment ID, start time and reminder kind. A reply from `reminder_queued` is accepted only after a send attempt; it helps reconcile `send_unknown` but does not prove which message the client answered. Bookings under 24 hours, quiet-hour deferrals and send-by deadlines follow practice policy; a missed deadline creates an owner exception.
3. At dispatch, recheck current consent and suppression, the live calendar event, appointment start, local quiet hours and send-by deadline. Render an absolute local date/time then. Send a neutral template such as “You have an appointment with [Practice name] on Friday, Dec 25 at 2:00 PM. Reply YES to confirm, or text us to change the time. Reply STOP to opt out.” Never send a stale reminder.
4. The inbound Twilio endpoint selects a candidate account using untrusted `To`/`AccountSid`, then validates the signature with that account's Auth Token and exact public request URL before any side effect. In one database transaction, store the webhook receipt with durable work, or apply STOP suppression directly. Status callbacks are keyed by SID plus status and tolerate out-of-order arrival. Return promptly and interpret other text asynchronously.
5. Keyword and explicit natural-language opt-outs suspend sends immediately. CANCEL also opts out under provider rules and raises an urgent appointment exception; “I can't make it” creates a cancellation request for owner review. HELP uses a fixed reply, including for suppressed numbers, and Twilio-managed automatic keyword responses are configured so the app does not send a duplicate STOP or HELP response. The reply interpreter emits only `confirm`, `reschedule`, `slot_choice`, `cancel_request`, `stop`, `help` or `unknown`, plus structured date/time and confidence. It cannot call providers. Ambiguous replies enter owner review with a neutral “not changed yet” text when consent allows it, and notify the owner before a deadline tied to appointment time.
6. A reschedule proposal uses Google free/busy, practice hours, duration and buffer rules. Offers expire. For a selection, serialize commits per practice/calendar using a database advisory lock or equivalent; re-read event and free/busy; require the event ETag with `If-Match` on update; then recheck the destination for overlaps. Detect and escalate any conflict with external edits. Only after a verified update send confirmation. If the process crashes after an update, a sweeper compares the intended change with the live event and finishes or escalates the transition.
7. A periodic calendar sync invalidates pending offers when outside edits occur. A reconciliation job checks expired leases, `send_unknown` jobs, stalled calendar writes and missed reminders. An uncertain Twilio send is investigated by provider SID/status or owner action and never automatically resent.

## API outline

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/auth/session` | GET/POST | owner sign-in/session via chosen auth provider, distinct from Calendar OAuth |
| `/api/auth/google/start`, `/api/auth/google/callback` | GET | Calendar OAuth with state and PKCE; store scoped, encrypted token |
| `/api/practices/current` | GET/PATCH | owner settings and quiet hours |
| `/api/clients` | GET/POST | create client, inspect consent and correct phone with new consent requirement |
| `/api/appointments` | GET | tenant scoped schedule and conversation status |
| `/api/appointments/:id/link` | POST/DELETE | owner links or unlinks exact Google event instance to one client |
| `/api/conversations/:id` | GET | message history and current offer |
| `/api/conversations/:id/resolve` | POST | owner review action with version check |
| `/api/consents` | POST/GET | capture evidence and inspect status |
| `/api/consents/:id/revoke` | POST | revoke and block future sends |
| `/api/webhooks/twilio/inbound` | POST | signature verified inbound SMS |
| `/api/webhooks/twilio/status` | POST | signature verified delivery update |
| `/api/jobs/reminders` | GET | Vercel cron secret protected scan and dispatch |
| `/api/jobs/calendar-sync`, `/api/jobs/reconcile` | GET | protected sync and recovery jobs |

All dashboard mutations require authentication, practice membership, CSRF protection where relevant, server validation and rate limits. Webhooks are unauthenticated only in the HTTP sense; provider signatures are mandatory.

## Delivery stages and gates

1. **Plan and UI:** synthetic dashboard with appointment list, inbox, opt-in and reschedule walkthrough. Gate: responsive layout, keyboard access, no real patient data or external sends.
2. **Core persistence:** schema/migrations, tenant authorization, consent and outbox. Gate: isolation, duplicate job and revoke tests.
3. **Google integration:** OAuth, explicit event linking, sync, free/busy, event update and conflict handling. Gate: revoked token, stale event, recurring instance, daylight saving and concurrent change tests. Complete Google OAuth app verification or approved pilot configuration before live use.
4. **Twilio integration:** registration/setup status, outbound, inbound and status webhooks. Gate: bad signature rejection, duplicate/out-of-order webhook, STOP/HELP, unknown send outcome and retry tests.
5. **Reply agent:** constrained intent extraction with deterministic actions. Gate: ambiguous language escalates; no health details in generated text; no false success on conflict.
6. **Launch:** monitoring, retention, incident process, billing and real pilot. Gate: test number and calendar end-to-end, production secrets configured, legal/privacy review and owner approval.

Choose a Vercel plan or external scheduler that supports the required scan frequency; do not assume a daily cron meets the 24-hour window. The first public demo is a functional simulation. Production sending stays disabled until provider accounts, consent process and operational gates are complete.
