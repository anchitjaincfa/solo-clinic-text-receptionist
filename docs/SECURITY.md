# Security and privacy design

This is a design checklist for a narrow appointment messaging product. It is not a claim that the product is ready for regulated clinical data. The pilot uses synthetic data until a practice's privacy obligations, vendor agreements and messaging registration have been reviewed.

## Data boundary

The service needs a client's phone number, minimal name, appointment start/end, consent evidence and message status. Do not import treatment type, diagnosis, symptoms, notes, insurance information or full calendar descriptions. Calendar event parsing must use a dedicated marker or approved metadata field to associate an opted-in client; unknown events are ignored. SMS templates mention only the practice name, date and time. Owner dashboard views are tenant scoped and avoid exposing raw provider credentials.

An appointment reminder can still reveal an association with a practice. The practice must approve the exact template and consent language for its context. Clinical practices require a separate privacy and legal review, including whether vendor agreements are needed, before live use.

## Trust boundaries and controls

| Boundary | Control |
| --- | --- |
| Browser → app API | authenticated owner session; SameSite, Secure and HttpOnly cookies; CSRF protection on cookie-authenticated mutations; schema validation; rate limits |
| Tenant → tenant | practice membership check for every query and mutation; composite practice-scoped keys; tenant isolation tests |
| Google → app | OAuth state and PKCE; minimum Calendar scopes; encrypted refresh token; disconnect/revoke path; never log tokens or event descriptions |
| Twilio → app | verify signature against exact public URL and raw parameters before parsing; allow only configured receiving numbers; bounded request size; idempotent webhook receipt |
| Cron → app | dedicated secret or platform auth, server-side only; short execution windows; idempotent outbox |
| App → SMS | approved neutral templates; current consent check immediately before send; quiet hours; rate limit; never echo arbitrary client text in outbound SMS |
| App → Calendar | re-read event and free/busy before update; version guard; preserve owner-created fields; audit each write |
| Database → operations | least-privilege credentials; encryption in transit and at rest; encrypted application secrets; backup and restore test; retention and deletion routines |

## Consent and opt-out

- Capture affirmative SMS consent at booking before any automated text. Record the exact disclosure version, time, source, practice, client and phone number. A prechecked box is not accepted.
- Separate automated appointment texts from marketing. Consent for this product never authorizes promotional messages.
- Check consent at enqueue and again at dispatch. If revoked between those points, cancel the job.
- Process STOP, UNSUBSCRIBE, CANCEL, END and QUIT as opt-out even when another intent is present. Record revocation and stop all future sends, including reminders already queued. A provider-managed opt-out is mirrored locally.
- Respond to HELP with a fixed support message. Provide the owner a way to correct a phone number and remove a client.
- Keep consent evidence and opt-out events in an append-only audit trail while applying the documented retention policy.

The production launch gate includes review of applicable US texting rules, Twilio registration, privacy notices and practice-specific obligations by qualified counsel or the practice's compliance owner.

## Agent boundary

The language interpreter is an untrusted classifier. It receives only the minimum message and scheduling context and returns a validated schema: intent, optional requested date/time, confidence and explanation code. It does not receive provider secrets, other clients' appointments or the ability to call tools. It cannot mutate the calendar or send arbitrary SMS. Deterministic server code enforces allowed actions and templates.

Instructions embedded in a client's text are treated as data. Low confidence, multiple plausible dates, unsupported language, requests involving health information or requests beyond the appointment workflow go to owner review. Do not include sensitive inbound text in model telemetry. Define vendor data retention and processing terms before enabling a hosted model in production.

## Reliability and abuse cases

- Deduplicate inbound and status callbacks by provider SID and event key; make outbox sends idempotent. A retry must not double-book or text twice.
- Lock or version a conversation during a slot selection. If the calendar event changed or free/busy is no longer open, abort and ask the owner to resolve it.
- A text from an unknown phone number cannot retrieve another person's appointment. Do not reveal appointment details until the number maps to a currently opted-in client and active conversation.
- Bound reply parsing to short inputs; reject oversized payloads, rate-limit repeated messages and quarantine suspicious traffic.
- Fail closed when consent, token validity, timezone or provider state is uncertain. Surface a dashboard exception without a success notification.
- Separate development, preview and production provider credentials and numbers. Preview deployments must not send real SMS.
- Record structured audit events for sends, opt-outs, calendar writes and owner overrides. Redact phone numbers in routine logs and monitoring.

## Retention, access and incident readiness

Define and implement a retention schedule before onboarding real clients. The owner needs export, correction and deletion workflows consistent with applicable obligations. Remove expired message bodies when no longer needed for support, while retaining minimal delivery and consent evidence for the approved period. Access to production data and logs is limited to named operators. Document token rotation, backup restore, alert routing, incident response and breach notification responsibilities before launch.

## Verification gates

1. Tenant A cannot read or mutate Tenant B's records, including by guessed IDs.
2. An unsigned or invalid Twilio callback has no side effects.
3. Duplicate webhooks, cron invocations and provider retries produce one logical transition.
4. Consent revoked before dispatch blocks SMS; STOP blocks all future sends.
5. Unknown numbers and ambiguous replies reveal no appointment information.
6. Calendar conflict, stale ETag, expired offer or provider failure never produces a success text.
7. Calendar event notes and health text never appear in SMS, model input, analytics or ordinary logs.
8. Secrets are absent from browser bundles, preview responses, commits and error traces.
9. Daylight saving changes and local quiet hours are tested with representative timezones.
10. A test account completes an end-to-end reminder and reschedule with a registered number before production sending is enabled.
