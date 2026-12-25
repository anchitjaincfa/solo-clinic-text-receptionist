# Welcome Desk - text receptionist for solo practices

A consent-first appointment confirmation and rescheduling assistant for solo massage and esthetics practices. The client interacts by SMS; the owner uses a small dashboard. Google Calendar remains the schedule of record.

[Try the interactive UI](https://solo-clinic-text-receptionist-anchit-jain-s-projects.vercel.app/).

**Current deployment:** an interactive product demo with fictional data. It has no SMS send path, Google connection, database, or live client data. Do not enter real client information.

## Product path

1. Define scope, consent model, security boundaries, and acceptance gates in [PLAN.md](PLAN.md).
2. Ship a responsive owner dashboard and browser-only SMS simulation with fictional appointments.
3. Add owner authentication, tenant isolation, consent records, and durable appointment/message state.
4. Add Google Calendar OAuth and safe availability and rescheduling logic.
5. Add Twilio inbound/outbound messaging, webhook verification, suppression, and delivery tracking.
6. Add deduplicated 24-hour reminders and a private one-practice pilot.
7. Interview 10 owners to set subscription and SMS overage pricing.

The production stages remain gated on provider credentials, appropriate vendor agreements, business texting registration, and consented pilot data. See [PLAN.md](PLAN.md) for testable requirements.

## Verification

GitHub Actions checks the demo JavaScript syntax and runs the deterministic appointment policy tests on each push. Vercel deploys directly from the private GitHub repository.
