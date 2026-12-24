# Architecture

## Goal and boundary

Build an SMS receptionist for a solo cash-pay massage studio. The owner uses Google Calendar as the live schedule. Clients who opted in at booking receive a reminder about 24 hours before an appointment and can confirm or request another time by text. The owner uses a small dashboard to inspect exceptions and configuration. All demo data is synthetic.

The first release handles one owner, one calendar, one timezone and one Twilio number per practice. Appointment creation and payment remain in the owner's existing booking flow. The service does not send clinical or treatment details.

## Components

- **Web app:** responsive owner dashboard, onboarding, consent and message status, manual exception queue.
- **API:** authenticated dashboard endpoints, Google OAuth callback, Twilio inbound and delivery webhooks, and a cron protected reminder endpoint.
- **Worker logic:** idempotent scan for upcoming events, outbound SMS queue, constrained reply interpreter, slot search and calendar update.
- **Persistence:** managed Postgres with tenant scoped records, unique keys, encrypted provider credentials and an outbox.
- **Providers:** Google Calendar API for event reads, free/busy and updates; Twilio Messaging API for outbound and webhooks. External services stay disabled until the owner supplies credentials and finishes provider setup.

Vercel hosts the app and scheduled jobs. GitHub Actions can run type checks and tests against each change. A failed provider call is retried from the outbox with bounded backoff; it is never treated as a delivered text or a completed reschedule.

## Data model

Every tenant owned row includes `practice_id`; every dashboard query checks membership. Timestamps are UTC, with an IANA timezone saved on the practice.

| Entity | Essential fields and constraints |
| --- | --- |
| `practices` | `id`, display name, timezone, reminder lead time, quiet hours, active status |
| `users` and `memberships` | authenticated user ID; unique `(practice_id, user_id)`, owner role |
| `calendar_connections` | practice ID, Google account ID, calendar ID, encrypted refresh token, token status, last sync cursor |
| `messaging_connections` | practice ID, Twilio account/number identifiers, encrypted credential reference, registration and send status |
| `clients` | practice ID, minimal display name, normalized phone stored encrypted, phone lookup HMAC; unique `(practice_id, phone_lookup)` |
| `consents` | client ID, channel, scope, exact disclosure version, source, captured time, revoked time; append-only evidence |
| `appointments` | practice ID, client ID, Google event ID, start/end UTC, Google event ETag, status; unique `(practice_id, calendar_id, google_event_id)` |
| `conversations` | appointment ID, state, last message time, current offer ID, version for optimistic locking |
| `messages` | direction, client/appointment IDs, provider SID, minimal body, intent, send/delivery state; unique provider SID when present |
| `reschedule_offers` | appointment ID, offered slots in UTC, expiration, selection, status; one active offer per appointment |
| `outbox_jobs` | kind, idempotency key, payload reference, attempt count, next attempt, state; unique idempotency key |
| `webhook_receipts` | provider, provider event ID or payload digest, processed time; unique provider/event key |
| `audit_events` | actor, practice ID, action, resource reference, time and outcome; no message or health text |

Store only data needed to deliver the appointment workflow. Retention windows and export/deletion operations are set before production onboarding. Provider secrets are never returned to the browser.

## State machine

`scheduled` → `reminder_queued` → `awaiting_reply`. A valid “yes” moves to `confirmed`. A clear reschedule request moves to `checking_slots`, then either `offer_pending` or `owner_review`. A valid slot choice moves through `reschedule_committing` to `rescheduled`. Unclear or conflicting replies, an expired offer, a provider error, and calendar changes move to `owner_review`. STOP moves the client to `opted_out` immediately and blocks all subsequent sends. A new appointment or owner action can start a fresh conversation only if consent is currently valid.

All transitions require a matching practice, appointment and current state/version. Duplicate inbound webhooks return success without repeating side effects. An appointment has at most one active offer.

## Message and scheduling flow

1. At booking, the owner records explicit SMS opt-in, the disclosure text/version, source and time. The client can revoke it at any time.
2. The reminder job scans a bounded time window around 24 hours before start. It checks current consent, local quiet hours, future appointment status, and whether an idempotency key already exists. It creates an outbox record keyed by appointment/event version and reminder kind.
3. The sender transmits a neutral SMS, such as “You have an appointment with Cedar Studio tomorrow at 2:00 PM. Reply YES to confirm, or text us to change the time. Reply STOP to opt out.” It stores the provider SID and delivery status.
4. The Twilio webhook verifies the signature against the public URL and raw request parameters, deduplicates by provider SID, and resolves the practice by the receiving number. STOP and HELP take precedence over other interpretation.
5. A reply interpreter emits only `confirm`, `reschedule`, `slot_choice`, `stop`, `help`, or `unknown` plus structured date/time fields and confidence. It cannot call provider APIs. Ambiguous input goes to owner review.
6. A reschedule proposal uses Google free/busy, practice hours, duration and buffer rules. Slot options expire. Before committing a chosen slot, the server re-reads the event and free/busy, checks its stored ETag and conversation version, updates the event, then confirms by text. A conflict re-enters owner review; no success message is sent.
7. Calendar changes from outside the app invalidate pending offers. The dashboard displays the current source-of-truth event and an exception trail.

Google Calendar may change between a free/busy check and an update. The final recheck and event version guard reduce this race; manual review handles the remaining conflict.

## API outline

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/auth/google/start`, `/api/auth/google/callback` | GET | OAuth with state and PKCE; store scoped, encrypted token |
| `/api/practices/current` | GET/PATCH | owner settings and quiet hours |
| `/api/appointments` | GET | tenant scoped schedule and conversation status |
| `/api/conversations/:id` | GET | message history and current offer |
| `/api/conversations/:id/resolve` | POST | owner review action with version check |
| `/api/consents` | POST/GET | capture evidence and inspect status |
| `/api/consents/:id/revoke` | POST | revoke and block future sends |
| `/api/webhooks/twilio/inbound` | POST | signature verified inbound SMS |
| `/api/webhooks/twilio/status` | POST | signature verified delivery update |
| `/api/jobs/reminders` | POST | cron secret protected scan and dispatch |

All dashboard mutations require authentication, practice membership, CSRF protection where relevant, server validation and rate limits. Webhooks are unauthenticated only in the HTTP sense; provider signatures are mandatory.

## Delivery stages and gates

1. **Plan and UI:** synthetic dashboard with appointment list, inbox, opt-in and reschedule walkthrough. Gate: responsive layout, keyboard access, no real patient data or external sends.
2. **Core persistence:** schema/migrations, tenant authorization, consent and outbox. Gate: isolation, duplicate job and revoke tests.
3. **Google integration:** OAuth, sync, free/busy, event update and conflict handling. Gate: revoked token, stale event, daylight saving and concurrent change tests.
4. **Twilio integration:** registration/setup status, outbound, inbound and status webhooks. Gate: bad signature rejection, duplicate webhook, STOP/HELP and retry tests.
5. **Reply agent:** constrained intent extraction with deterministic actions. Gate: ambiguous language escalates; no health details in generated text; no false success on conflict.
6. **Launch:** monitoring, retention, incident process, billing and real pilot. Gate: test number and calendar end-to-end, production secrets configured, legal/privacy review and owner approval.

The first public demo is a functional simulation. Production sending stays disabled until provider accounts, consent process and operational gates are complete.
