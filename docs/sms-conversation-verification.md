# Conversation-first SMS verification

## Implemented

The existing carrier and broker dialog now shows chronological incoming/outgoing
bubbles with sender/recipient identity, timestamps, recorded delivery statuses and
semantic failure indicators. History covers all profile contacts; the selected
recipient explicitly controls the composer rather than silently filtering history.

The anchored composer retains templates, SMS segment counts, completed-payout
selection and the server-issued final confirmation. “Send Message” prepares;
“Confirm and send” queues. Configuration, consent, suppression and server
authorization continue to gate delivery. Consent evidence and restricted inbound
association remain available behind compact expandable controls.

Older pages load only on demand. Already loaded records survive shifted pagination
boundaries, duplicate IDs collapse, and newly observed statuses update overlapping
pages. Refresh preserves reading position; new/opened conversations follow latest.
Company/open-session changes remount the dialog before paint to prevent stale
history or confirmations appearing in another record.

Styling is local, token-based and supports all four accents without changing
semantic statuses. No new polling, provider calls on profile access, backdrop blur,
decorative animation, dependencies, database changes or shared auth/notification
changes were introduced. Keyboard viewport geometry does not inherit the shared
modal's all-property transition.

## Verification

- **828 tests passed**, 157 test files, two fresh isolated database runs:
  `sms-conversation-final1` (470), `sms-conversation-final2` (358).
  No failures, cancellations or skips.
- `npm run check -- --pretty false` passed.
- `npm run build` passed, including the production shell/theme guard.
- Compiled frontend: six carrier/broker desktop/tablet/mobile flows passed,
  including primary recipient selection, history pagination and final confirmation.
- Four accent themes rendered distinct outgoing colors with unchanged semantic
  error styling; no backdrop filters inside the dialog.
- Older-history anchor drift: **0.69px**. Refresh preserved older reading position.
- Revoked consent, suppressed contacts, empty/error histories, evidence saving,
  restricted inbound association and draft reset passed.
- 500px keyboard-like viewport and a simulated 440px visual viewport kept the
  composer visible (bottom 372px in the latter).
- All browser data and mutations were fictional intercepted responses; there
  were no actual SMS, customer updates or provider requests.

## Production-build frame comparison

Before and final after used the same Chromium harness, machine, compiled static
frontend, routes, viewports and 100-frame scrolling samples, with no competing
regression run or browser benchmark during measurements.

| View | Median frame ms before → after | P95 frame ms before → after | Open + settle ms before → after |
| --- | --- | --- | --- |
| Carrier desktop | 16.7 → 16.7 | 16.7 → 16.8 | 1038 → 822 |
| Broker desktop | 16.7 → 16.7 | 16.8 → 16.7 | 534 → 513 |
| Carrier tablet | 16.7 → 16.7 | 16.8 → 16.7 | 1038 → 721 |
| Broker tablet | 16.7 → 16.7 | 16.8 → 16.8 | 558 → 561 |
| Carrier mobile | 16.7 → 16.7 | 16.7 → 16.7 | 901 → 666 |
| Broker mobile | 16.7 → 16.7 | 16.7 → 16.8 | 514 → 535 |

Frame cadence remained approximately 60 FPS. These are harness/rAF observations,
not GPU cost measurements or real-device performance guarantees. Opening includes
automation and settling time. Raw profile navigation/fixture waits varied,
including carrier mobile at 2898ms before versus 5096ms after, before SMS opened.
The small sample does not establish a navigation speedup or rule out a route-load
regression; no SMS API requests occurred before opening. Full raw measurements and
comparison images are in the self-contained generated HTML report.

## Boundaries and remaining gates

Runtime readiness labels intentionally show environment configuration and staff
attestations as reported/unverified. They do not pretend to be fresh Twilio
connectivity or campaign-approval checks. Previously identified campaign,
production inbound routing, Advanced Opt-Out and financial-use clearance gates
remain separate. Sending remains disabled; no provider settings were changed.

Unified incoming-SMS push remains with the existing notification initiative;
existing durable desktop alerts were not changed. Physical iOS/Android keyboards,
assistive technology and actual authorized carrier delivery remain pre-release
checks. No real signed-in staff/customer session was exercised.

## Reproducible evidence

- `scripts/verify-sms-ui.mjs`
- `scripts/verify-sms-conversation.mjs`
- `scripts/report-sms-conversation.mjs`
- `generated-artifacts/sms/conversation-before/`
- `generated-artifacts/sms/conversation-after/`
- `generated-artifacts/sms/conversation-checks/`
- `generated-artifacts/sms/conversation-verification.html`

Compiled-fixture tests use the existing presence-browser helper against an
HTTP workspace origin on port 8419. Start a one-off static fixture server for
`dist/public` before running them; it is intentionally not a permanent workflow.
Generated screenshots/reports remain ignored rather than entering Git history.

No deployment, live sending, provider charges, production data changes or
authentication/notification initiative changes were performed.
