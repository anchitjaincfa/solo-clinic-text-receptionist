# Welcome Desk build plan

Source: IdeaBrowser email, "A text receptionist for solo clinics (Shipmas Day 11)", 2026-12-24. Product interpretation: a consent-first SMS receptionist that confirms and reschedules appointments against the owner's existing Google Calendar. The first customer is a solo cash-pay massage or esthetics practice with one owner, one calendar and one texting number.

## Outcome and boundaries

A client receives a reminder about 24 hours before a visit, replies YES to confirm, or asks to move. The service proposes a small set of available times. Only an explicit selection moves the appointment. The owner sees exceptions and an audit trail. Clients do not need an app or portal.

The first deployed UI is a fictional-data demo. It stores nothing remotely, sends no texts, connects to no calendar, and asks visitors not to enter real client information. Production access will require owner login with MFA, server-side tenant authorization, and an isolated environment.

The assistant may confirm, offer times, and move an appointment after explicit choice. It must not answer medical questions, infer urgency, create clinical advice, or infer consent from a phone number. Ambiguous, sensitive, or urgent messages go to owner review with a neutral holding response.

## Architecture target

- Owner UI: responsive web dashboard for upcoming appointments, conversations, review queue, consent status, settings, and delivery state.
- Application API: authenticated owner actions; verified Twilio inbound and status webhooks; constrained intent parser; deterministic appointment workflow.
- Database: tenant, owner, contact, consent event, appointment, calendar reference, message, outbox job, slot proposal, suppression, audit event, and webhook idempotency key. Enforce tenant ownership and unique outbox keys.
- Calendar: Google OAuth with minimum calendar scope, encrypted refresh tokens, availability and buffer rules, timezone-aware slots, calendar event ETags, and reconciliation after partial failure.
- Messaging: one send gate checks consent, opt-out, quiet hours, and current appointment state immediately before every send. Handle STOP, START, HELP and plain-language revocation. Identify the practice and include opt-out instructions in the first text.
- Scheduling: a recurring job scans opted-in visits nearing 24 hours, writes a unique reminder job, then sends through the gate. Track accepted, delivered, failed, and unknown outcomes. Do not blindly retry a send with an unknown result.
- AI: optional constrained extraction of intent and date references. No health details or raw SMS are sent to a model without suitable vendor agreements. Business logic never delegates availability or calendar writes to a model.

## Stages and acceptance gates

### 1. Foundation

Create a private GitHub repository with this plan, source attribution, data/consent model, deployment notes and a documented synthetic-data boundary. Claude reviews this stage. Gate: the repo is private and the plan covers failure cases and live-data prerequisites.

### 2. Interactive demo

Deploy a responsive owner dashboard on Vercel. Include fictional appointments, an inbox, review queue, settings, and an interactive conversation in which YES confirms and a requested move leads to offered slots and an updated appointment. Keep all state in browser memory or session storage. Gate: complete both journeys on desktop and mobile; refreshing resets the demo; no network request sends client content.

### 3. Production foundation

Add owner authentication with MFA, tenant authorization, database migrations, field-level minimization, retention/deletion rules, encryption and audit events. Gate: cross-tenant access fails and no unauthenticated action changes state.

### 4. Google Calendar

Add OAuth connection, availability calculation with time zones, DST, duration and buffers, event-change detection, and recheck before patch. Reserve a proposed slot with a database constraint and reconcile Google failures. Gate: two simultaneous choices cannot double book; manual calendar edits and outages are handled safely.

### 5. Twilio and consent

Add verified webhooks, idempotency for inbound and outbound events, suppression, consent evidence, delivery statuses, and a durable outbox. Gate: duplicate/out-of-order replies do not duplicate sends or moves; STOP before queued send prevents that send; unclear replies enter owner review.

### 6. Reminders and pilot

Schedule 24-hour reminders with deduplication, cancellation on appointment change, observability and failure alerts. Pilot with one consented practice after A2P registration, vendor agreements and environment security review. Gate: one real confirmation and one real reschedule pass end-to-end, plus STOP, duplicate webhook, simultaneous booking, calendar outage and unanswered review tests.

### 7. Pricing

Interview ten local owners. Measure appointments saved, volume, and willingness to pay. Decide monthly subscription and SMS overage pricing from those interviews.

## Consent and data handling

Record consent source, timestamp, language shown, phone number, and practice. Recheck at send time. Store revocation and suppress all nonessential outbound texts. Do not put treatment, diagnosis or health details in message copy, calendar titles, prompts, logs, analytics, or demo examples. Limit retention and offer deletion/export before live use.

The live product may involve protected health information even if a text is minimal. Determine whether each pilot practice is HIPAA-covered and which state laws apply. Map every vendor that handles data and obtain required agreements for the exact services used. Vercel Hobby is for the fictional demo only. Do not enable live clinic data or texting until hosting, database, Twilio, Google, logging, and any AI provider are approved for the intended data flow.

## External prerequisites

The owner supplies a Google Workspace/Calendar connection, a Twilio account and registered US messaging campaign, a texting number, booking-time consent language, and a real pilot contact list. Provider credentials are never committed to GitHub. The current deployment does not require them.

## References

- IdeaBrowser source email: https://mail.google.com/mail/u/?authuser=anchit.jain%40berkeley.edu#all/1a2a85979e4689f1
- HHS appointment reminders: https://www.hhs.gov/hipaa/for-professionals/faq/are-appointment-reminders-allowed-under-hipaa-without-authorization/index.html
- HHS business associates: https://www.hhs.gov/hipaa/for-professionals/privacy/guidance/business-associates/index.html
- Twilio A2P registration: https://www.twilio.com/docs/messaging/compliance/a2p-10dlc
- Twilio messaging policy: https://www.twilio.com/en-us/legal/messaging-policy

## Decisions required before live integration

- Appointment intake: the owner explicitly links or enters an appointment, contact and consent record. Unmatched or personal calendar events block availability but never trigger a text. Do not ingest calendar titles or descriptions into messages, prompts, logs or analytics.
- Opt-out: STOP suppresses every outbound text except the allowed opt-out confirmation. A later YES confirms a visit only when the number is not suppressed; it never silently resubscribes. Configure Twilio keyword handling and test STOP followed by YES.
- Reply correlation: match an inbound reply to one unexpired prompt and one appointment. Multiple possible matches, late YES, and expired slot choices go to review. A slot proposal has an explicit expiry; release holds on expiry or appointment change.
- Rescheduling policy: the owner sets a minimum-notice cutoff, business hours, booking horizon, service duration and buffers. Requests outside policy go to review without moving the appointment.
- Owner review: alert the owner, provide a reply and resolution path, and define a timeout for unanswered items. A holding reply says the inbox is not monitored in real time and directs emergencies to emergency services. No medical triage is automated.
