# Welcome Desk security and privacy design

This is a design checklist for a narrow appointment messaging product. It is not a claim that the product is ready for regulated clinical data. The pilot uses synthetic data until a practice's privacy obligations, vendor agreements and messaging registration have been reviewed.

## Data boundary

The service needs a client's phone number, minimal name, appointment start/end, consent evidence and message status. Do not import treatment type, diagnosis, symptoms, notes, insurance information or full calendar descriptions. The owner links a selected calendar event to an opted-in client through the dashboard; the app stores the exact event/instance ID and writes a private extended property. Unknown, copied, recurring or mismatched events are never messaged; the dashboard lists them as unlinked for owner action. SMS templates mention only the practice name, date and time. Owner dashboard views are tenant scoped and avoid exposing raw provider credentials.

An appointment reminder can still reveal an association with a practice. The practice must approve the exact template and consent language for its context. Clinical practices require a separate privacy and legal review, including whether vendor agreements are needed, before live use.

## Trust boundaries and controls

| Boundary | Control |
| --- | --- |
| Browser → app API | authenticated owner session; SameSite, Secure and HttpOnly cookies; CSRF protection on cookie-authenticated mutations; schema validation; rate limits |
| Tenant → tenant | practice membership check for every query and mutation; composite practice-scoped keys; tenant isolation tests |
| Google → app | Calendar OAuth distinct from owner sign-in; state and PKCE; minimum scopes; encrypted refresh token; disconnect/revoke path; never log tokens or event descriptions; verify app/pilot configuration before live use |
| Twilio → app | select candidate account from untrusted To/AccountSid, then verify signature against its Auth Token, exact public URL and raw parameters before any side effect; bounded request size; transactional webhook receipt and durable work |
| Cron → app | GET endpoint protected by CRON_SECRET or platform auth; short execution windows; leased, idempotent jobs and a scheduler with sufficient frequency |
| App → SMS | approved neutral templates; recheck consent, suppression and live event immediately before send; absolute date/time rendered at dispatch; quiet hours, send-by deadline and rate limit; never echo arbitrary client text |
| App → Calendar | serialize writes per practice/calendar; re-read event and free/busy; conditional update with ETag; verify no overlap after update; preserve owner-created fields and audit each write |
| Database → operations | least-privilege credentials; encryption in transit and at rest; encrypted application secrets; backup and restore test; retention and deletion routines |

## Consent and opt-out

- Capture affirmative SMS consent at booking before any automated text. Record immutable grant evidence with the exact phone fingerprint, disclosure version, time, source, practice and client. A prechecked box is not accepted. Changing a phone number invalidates the old grant for the new number and requires fresh consent.
- Separate automated appointment texts from marketing. Consent for this product never authorizes promotional messages.
- Check consent and the suppression list at enqueue and immediately before dispatch. If revoked between those points, cancel the job. Preserve suppression independently of client deletion under the approved retention policy.
- After trimming and normalizing case and punctuation, treat a message consisting only of a provider opt-out keyword (including STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, REVOKE and OPTOUT, subject to current Twilio defaults) as opt-out. CANCEL also raises an urgent appointment exception; it does not silently cancel the calendar event. Longer messages such as “end of the day works” are screened for explicit opt-out intent rather than matched by substring. Explicit natural-language opt-out such as “don't text me” suspends sends pending review. Define a verified START/UNSTOP path before re-enabling a suppressed number; do not treat a keyword alone as a new consent grant.
- Coordinate Twilio-managed automatic STOP/HELP responses with the app so each request gets at most one response. HELP may receive a fixed support response even when the number is suppressed; no appointment or marketing text may be sent. Provide the owner a way to correct a phone number and remove a client.
- Keep grant, revoke and suppression evidence as immutable events for the approved period.

The production launch gate includes review of applicable US texting rules, Twilio registration, privacy notices and practice-specific obligations by qualified counsel or the practice's compliance owner.

## Agent boundary

The language interpreter is an untrusted classifier. Deterministic code handles simple YES, HELP and opt-out keywords first. Other text is screened for suspected opt-out; uncertain cases suspend automation and go to the owner. The classifier receives only the minimum message and scheduling context and returns a validated schema: intent, optional requested date/time, confidence and explanation code. It does not receive provider secrets, other clients' appointments or the ability to call tools. It cannot mutate the calendar or send arbitrary SMS. Deterministic server code enforces allowed actions and templates.

Instructions embedded in a client's text are treated as data. Low confidence, multiple plausible dates, unsupported language, requests involving health information or requests beyond the appointment workflow go to owner review. Raw inbound text may contain health details; do not include it in model telemetry, logs or analytics. Define approved vendor processing and retention terms before enabling a hosted model in production.

## Reliability and abuse cases

- Commit each inbound webhook receipt with its durable work, or apply STOP suppression, in one transaction. Key status callbacks by SID plus status and tolerate out-of-order arrival. Return quickly and process interpretation asynchronously.
- Lease outbox jobs. A Twilio timeout after send may have an unknown outcome; mark `send_unknown` and reconcile through provider status or owner action rather than blind resend. A retry must not double-book or knowingly text twice.
- Allow automated reply matching only for one active unexpired conversation per practice/phone. Shared numbers, late replies or multiple appointments go to owner review without disclosing an appointment.
- Serialize slot commits per practice/calendar and version the conversation. If the event changed or destination is occupied, abort and ask the owner to resolve it. Reconcile crashes after calendar update before sending a success text.
- A text from an unknown phone number cannot retrieve another person's appointment. Do not reveal appointment details until the number maps to a currently opted-in client and active conversation.
- Bound reply parsing to short inputs; reject oversized payloads, rate-limit repeated messages and quarantine suspicious traffic.
- Fail closed when consent, token validity, timezone or provider state is uncertain. Surface a dashboard exception and notify the owner before the appointment. When consent allows, tell the client a requested change has not yet been made; never imply success.
- Separate development, preview and production provider credentials and numbers. Preview deployments must not send real SMS.
- Record structured audit events for sends, opt-outs, calendar writes and owner overrides. Redact phone numbers in routine logs and monitoring.

## Retention, access and incident readiness

Define and implement a retention schedule before onboarding real clients. The owner needs export, correction and deletion workflows consistent with applicable obligations. Remove expired message bodies when no longer needed for support, while retaining minimal delivery and consent evidence for the approved period. Access to production data and logs is limited to named operators. Document token rotation, backup restore, alert routing, incident response and breach notification responsibilities before launch.

## Verification gates

1. Tenant A cannot read or mutate Tenant B's records, including by guessed IDs.
2. An unsigned or invalid Twilio callback has no side effects.
3. Duplicate webhooks, cron invocations and provider retries produce one logical transition.
4. Consent revoked before dispatch blocks SMS; STOP blocks future appointment sends, except a fixed HELP reply and the provider's opt-out confirmation.
5. Unknown numbers, shared numbers, overlapping conversations and ambiguous replies reveal no appointment information.
6. Calendar conflict, stale ETag, expired offer or provider failure never produces a success text.
7. Calendar event notes and health text never appear in outbound SMS, analytics or ordinary logs. Raw client text may reach the approved interpreter; minimize it and prohibit model telemetry.
8. Secrets are absent from browser bundles, preview responses, commits and error traces.
9. Daylight saving changes and local quiet hours are tested with representative timezones.
10. A test account completes an end-to-end reminder and reschedule with a registered number before production sending is enabled.
11. A stale reminder is blocked at dispatch; unknown Twilio send outcomes and post-update crashes reconcile without duplicate messages.
12. Owner sign-in is distinct from Calendar OAuth, and production Google OAuth status and provider account credentials are verified before pilot.
