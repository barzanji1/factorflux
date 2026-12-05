# FactorFlux — Earl Intelligence Architecture Assessment

**Assessment date:** December 4, 2026, America/Denver (December 5 UTC).
**Status:** Audit and planning only. No implementation approved by this report.
**Scope:** Existing Earl, incremental agentic UI, future Claude/DGX Spark inference.
**Source baseline:** workspace HEAD `833ef4f` before report creation.

## Executive assessment

**Extend Earl; do not replace it.** Earl already combines Claude, 15 registered tools, safe record projections, server-side permission checks, structured record cards, tool activity displays, and four confirmation-gated writes/communications. FactorFlux also already has deterministic preflight, aging, credit, financial-summary, queue, notification, and compliance services. The missing layer is consistent contextual presentation, evidence and freshness contracts, event-triggered prioritization, and reliable orchestration—not another chatbot or a general-purpose database agent.

**Preserve existing functionality.** Existing holds, task assignments, carrier messages, and broker-confirmation resends remain available through their present human-confirmed flow. The initial read-only restriction applies only to new agentic capabilities. This assessment has not disabled or changed existing capabilities.

**Availability risk comes first.** Earl hardcodes `claude-sonnet-4-5`. Anthropic's official model lifecycle page, retrieved for this assessment, states that Sonnet 4.5 and its undated alias retired November 30, 2026. Requests to retired models fail according to that documentation. This is a high-priority configuration/lifecycle risk, not a live outage confirmed here: no paid inference call or production inspection was performed. A separately approved compatibility migration must preserve tool behavior and approval gates; this report does not change the model.

**Recommended order:** resolve availability and characterize security/financial gaps; expose existing read services through page-aware Earl; introduce deterministic, event-driven recommendations with optional AI explanation; only then expand human-approved orchestration. Treat private inference as a later provider option, not a prerequisite.

### Evidence and limitations

- Source inspection and targeted non-mutating tests establish the findings below. “Implemented” means found in code, not proven healthy in production.
- Ran 19 existing tests: 12 page-summary tests, two dashboard-financial tests, and five Arctic Glass tests. All passed. These tests compile query shapes/use mocks or static inspection; they do not mutate application records or call Claude.
- No production data, billing dashboard, prompt transcripts, credentials, live Earl tools, financial mutations, schema changes, infrastructure changes, or deployments were accessed/executed.
- No new rendering benchmark was necessary or performed for document-only work. Existing local benchmark evidence is cited, not represented as current production performance.
- No direct Earl chat/confirmation integration tests were located by targeted test-file search. This is a coverage finding, not proof none exist outside the searched repository paths.
- Actual usage, current production model configuration, network topology, provider account entitlements, and DGX availability remain unverified.

## 1. Current Earl architecture

### Current architecture diagram

```text
 STAFF BROWSER                         EXISTING FACTORFLUX SERVER
 ┌───────────────────────────┐         ┌────────────────────────────────────┐
 │ Dashboard “Ask Earl”       │ draft   │ Authentication + module permission │
 │ /ai-assistant?draft=...    ├────┐    │ /api/ai/chat and /api/ai/actions   │
 └───────────────────────────┘    │    └─────────────────┬──────────────────┘
 ┌───────────────────────────┐    │                      │
 │ Earl page                 │◄───┘    ┌─────────────────▼──────────────────┐
 │ • in-memory conversation  ├────────►│ Earl prompt + bounded tool loop    │
 │ • text/activity/cards     │         │ hardcoded Claude Sonnet 4.5        │
 │ • review/confirm modal    │         └───────┬──────────────────┬─────────┘
 └─────────────┬─────────────┘                 │                  │ HTTPS
               │ explicit confirmation        │                  ▼
               │                              │         ┌──────────────────┐
               │                     validate tool args │ Anthropic API    │
               │                     + module/scope     │ text/tool calls  │
               │                              │         └──────────────────┘
               │            ┌─────────────────▼────────────────────────────┐
               │            │ 11 read tools                                │
               │            │ selected SQL + preflight/aging/stats services │
               │            └─────────────────┬────────────────────────────┘
               │                              │ scoped DB reads
               ▼                              ▼
 ┌─────────────────────────────┐  ┌───────────────────────────────────────┐
 │ user-bound, 5-minute pending │  │ Existing PostgreSQL data + operations │
 │ actions in process memory   │  │ invoices/carriers/brokers/receipts/... │
 └─────────────┬───────────────┘  └───────────────────────────────────────┘
               │ recheck permission + validate + business checks
               ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ 4 existing approved actions: hold / assign / message / resend           │
 │ business writes + domain-specific audit; best-effort AI metadata logs   │
 └────────────────────────────────────────────────────────────────────────┘

 Parallel existing systems, NOT Earl-triggered today:
 preflight rules • dashboard queues • page summaries • aging/credit/FMCSA
 schedulers • internal notifications • event_ledger and activity history
```

### Configuration, tools, and context

| Area | Current behavior | Consequence |
|---|---|---|
| Model | Anthropic SDK, hardcoded Sonnet 4.5, 1,400 output tokens per invocation | Not provider-neutral; model lifecycle exposure |
| Loop | Four tool rounds; a possible additional synthesis invocation | Up to five model invocations per accepted logical request before SDK retries; not a token-cost cap |
| Request limits | 1–20 user/assistant messages; each nonempty string ≤12,000 characters | Character bound, not token budget; UI submits full history without a sliding window |
| Conversation | React state; request supplies prior text; tool transcript exists inside one server request | Navigation/remount loses history; after ten complete exchanges, the next user message would exceed 20 and be rejected |
| Tools | 15 named definitions, strict Zod schemas, fixed dispatch | Good reusable base; no arbitrary SQL/executable model code interface |
| Reads | Server-owned parameterized queries and existing services | Not a vector/RAG service; authorization differs among handlers |
| Results | Selected projections, arrays clipped to 50, model strings clipped to 500, model result JSON clipped to 6,000 characters | Useful data minimization but incomplete/truncated financial context can be misleading |
| UI | Plain text, activity status, record field cards, review dialog | Structured UI already exists; no need to invent it again |
| Page context | Dashboard can prefill a draft; Earl page reads that draft | Partial integration, not a verified route/entity/filter context contract |
| Navigation | Cards have an optional `href` type, but inspected renderer does not use it; backend card helper does not set it | Record navigation from Earl cards is missing |
| Availability | AI invoked only on user submission, not normal dashboard rendering | Preserve this separation; Earl errors must stay local |
| Telemetry | Tool/chat metadata in `ai_chat_logs`; existing request/SQL performance instrumentation | No inspected Earl response-usage/token/cache/cost accounting |

The SDK installed here defaults to a ten-minute request timeout and two retries; Earl does not override them or propagate browser cancellation. Those are SDK defaults, not a measured ten-minute delay. Four tool rounds do not mean four HTTP attempts or a guaranteed time/cost budget.

### Existing capability inventory: 11 reads

| Tool | Verified source capability | Important boundary |
|---|---|---|
| `search_system` | Carriers, brokers, invoices, fuel advances, tasks, tickets | Module checks per entity; up to ten per entity |
| `get_carrier` | Safe identity, status, rates, assignment | Assigned carrier scope for non-privileged users |
| `get_invoice` | Identity, amount, status, funded aging, confirmation metadata | Employee submitter/follow-up ownership |
| `preflight_invoice` | Deterministic intake/risk alerts without invoice creation | Carrier access checked; broker scope needs review |
| `get_broker` | Broker identity, credit, computed exposure field | Exposure calculation/scope needs reconciliation |
| `get_aging_report` | Existing confirmation-aging reader, threshold, first 50 results | Not a full arbitrary financial-report engine |
| `get_sheets_queue` | Funding queue by status, maximum 50 | “total” is returned row count, not complete queue count |
| `get_dashboard_stats` | Existing dashboard totals | Manager/admin check in addition to module permission |
| `get_carrier_invoices` | Up to 50 newest carrier invoices | Carrier access plus employee submitter filter |
| `get_broker_credit` | Broker score/grade via broker reader | Existing deterministic score, not AI-generated credit |
| `get_funding_receipt` | Latest issued receipt/version and financial snapshot | Card type support and navigable download affordance incomplete |

### Existing capability inventory: four approved actions

| Action | Current safeguard | Preserve |
|---|---|---|
| Hold invoice | Explicit confirmation; manager/admin; allowed states; transaction; conditional update; event ledger write | Yes |
| Assign task | Explicit confirmation; active assignee; employees can assign only themselves | Yes |
| Send carrier message | Explicit confirmation; carrier access; existing portal-chat path | Yes |
| Resend broker confirmation | Explicit confirmation; invoice access; existing confirmation service | Yes |

Approvals use a cryptographically random ID, five-minute expiry, requesting user binding, server-saved tool/arguments, deletion before execution, permission recheck, and argument revalidation. This prevents a model's claim of approval from directly executing a mutation. It does not establish durable, cross-process, retry-safe orchestration.

## 2. Existing versus proposed capabilities

| Proposed capability | Status | Reuse first | Missing extension |
|---|---|---|---|
| Conversational operational assistance | Implemented | Current Earl route, prompt, tool loop | Lifecycle/cost/availability controls |
| Live record retrieval | Implemented | Existing read handlers and authorization | Consistent scope contract and freshness metadata |
| Structured financial record cards | Partially implemented | Current card/activity components | Typed schemas, receipt variant, provenance, safe actions |
| Record navigation | Missing in inspected card path | Existing application routes and route permissions | Server-generated canonical internal links; permission recheck |
| Page-aware help | Partially implemented | Dashboard draft handoff | Verified entity/filter context with explicit user disclosure |
| Natural-language reports | Partially implemented | Aging, queue, stats, numeric summary services | Approved query intents, complete totals, as-of time, report parity |
| Evidence-backed recommendations | Partially implemented platform-wide | Preflight rules, invoice work reasons, credit/aging | Earl evidence envelope, priority, citations, expiry and explanation |
| Proactive intelligence | Partially implemented platform-wide; missing as an Earl pipeline | Existing schedulers, alerts, notifications, queues | Post-commit events, deduplication, optional asynchronous explanation |
| Human-approved operational actions | Implemented, limited scope | Existing four actions and modal | Complete preview and durability hardening, later explicit expansion |
| Multi-step orchestration | Missing | Existing tools/services | Durable state, per-step validation, resumability, safe retries |
| Domain specialists | Partial deterministic foundation | Existing factoring domain services | Bounded domain intent catalog under one Earl, not separate bots |
| Provider abstraction/hybrid routing | Missing in Earl | Current SDK boundary; classifier as separate existing workload | Small adapter/policy layer, local endpoint later |
| Usage/cost optimization | Partial size/round limits only | Existing request performance telemetry | Usage counters, caching, budgets, eval-driven routing |

### Eight-domain reuse map

| Domain | Existing foundation | Initial new read-only capability | Later, separately approved |
|---|---|---|---|
| Funding | Preflight, Sheets queue, paperwork/OCR checks, receipts | Explain why an invoice is not ready; cite specific missing evidence | Prepare a reviewed workflow; never model-executed funding |
| Collections | Funded aging, follow-up queues, confirmation state | Prioritize due/overdue work by authoritative balance and assignment | Human-approved drafts/actions through existing send services |
| Risk | Broker credit engine and authority signals | Explain grade changes and concentration using scoped totals | Policy-reviewed escalation recommendations |
| Compliance | FMCSA run/check state, insurance/document rules | Explain current adverse, unknown, expired and lookup-failure states | Human-reviewed remediation workflow |
| Chargebacks | Existing aging/deadline/report services | Surface deadlines and verified exposure; honor extensions | Human-controlled action preparation, no autonomous debit/refund |
| Accounting | Cash applications, reconciliation, receipts, summaries | Explain unmatched receipts, short pays and calculation differences | Reviewed reconciliation proposals through deterministic services |
| Onboarding | Carrier submissions, document/preflight status | Identify missing requirements using existing authorized records | Human-approved follow-up preparation |
| Management | Scoped reports, dashboard aggregates | Natural-language access to approved portfolio/report metrics | Reviewed multi-step analysis, not unrestricted database analysis |

Do not reuse a service solely because its name sounds suitable. Check amount definitions, date basis, role scope, completeness and side effects first. Existing aging schedulers can write business state; new read-only intelligence must consume their committed outputs, not invoke mutating processors as read tools.

## 3. Recommended incremental architecture

### Proposed architecture diagram

```text
                     EXISTING FACTORFLUX APPLICATION
 ┌────────────────────────────────────────────────────────────────────────┐
 │ Existing Earl chat + optional page-context entry points                │
 │ Existing card/activity/review components extended, not replaced        │
 │ Dashboard-only Arctic Glass; other pages retain lightweight controls  │
 └─────────────────────────────────┬──────────────────────────────────────┘
                                   │ explicit request / existing data response
 ┌─────────────────────────────────▼──────────────────────────────────────┐
 │ EXISTING SERVER: auth → module + record scope → Earl coordinator       │
 │ Small in-process extensions:                                          │
 │ context validation • typed result/evidence • budgets/cancel • routing  │
 └────────────┬────────────────────────┬──────────────────────┬───────────┘
              │                        │                      │
 ┌────────────▼──────────────┐ ┌───────▼────────────────┐ ┌───▼─────────────┐
 │ NEW READ-ONLY LANE        │ │ EXISTING APPROVED LANE │ │ Provider adapter│
 │ allowlisted intents      │ │ four actions preserved │ │ Claude initially│
 │ existing domain readers  │ │ human review required  │ │ local: FUTURE   │
 │ deterministic amounts    │ │ existing business svc  │ └─────┬───────────┘
 │ NO business side effects │ │ later hardening gated  │       │
 └────────────┬──────────────┘ └───────────┬─────────────┘       │ no DB access
              │                          │                     │ or credentials
 ┌────────────▼──────────────────────────▼─────────────┐       │
 │ Existing PostgreSQL, event_ledger, reports, alerts  │◄───────┘
 │ Application executes validated tools, NOT models   │ tool requests
 └────────────┬───────────────────────────────────────┘
              │ committed domain event / existing scheduler completion
              ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ FUTURE MINIMAL ASYNC EXTENSION (same application first)                 │
 │ durable dedup/work records + existing lease/retry patterns              │
 │ deterministic candidates → optional AI explanation → evidence snapshot │
 │ no new browser polling; reuse existing fetch/refetch opportunities     │
 └─────────────────────────────────┬──────────────────────────────────────┘
                                   ▼
                  Existing queues / notifications / Earl cards

 Logical boxes are responsibilities, not proposed microservices.
 Persistence for proactive work is a FUTURE approved schema/design decision.
```

### Reuse and minimal additions

1. Keep the existing app, authentication, role permissions, Earl route, card/activity envelope, confirmation endpoint, business services, PostgreSQL and performance instrumentation.
2. Extract small boundaries only when implementing an approved phase: tool registry metadata, verified context, provider invocation, result validation and budget policy. Do not start with an agent framework, vector database, Redis, external broker or independent agent service.
3. Reuse `invoiceWork`, preflight, dashboard financial queries, aging and page summaries as scoped readers. Do not run every reader on every prompt; choose the smallest authorized intent.
4. Extend the current card envelope with server-generated internal destination, evidence record IDs, metric definition/version, source timestamps, as-of time, completeness/pagination, state version and expiry. Render only allowlisted component types, never model HTML/JS.
5. Existing writes retain the existing confirmation lane. New context/report/recommendation paths receive a server-enforced read-only tool allowlist; client flags and model prompts cannot widen it.
6. Keep durable proactive work small and PostgreSQL-backed if needed. Reuse lease/fencing concepts from the authority scheduler, not its compliance-specific tables. The OCR queue demonstrates asynchronous retry/recovery, but its in-process execution and document-specific state are not a general durable queue.

### From reactive to proactive

**Today:** the user asks; Earl retrieves and explains. Separately, deterministic queues and schedulers already surface work.

**First extension:** explain a selected existing queue item on demand. Reuse the page's authorized snapshot and identifiers, then server-validate/re-read only what freshness requires. No inference simply because a page loaded.

**Next:** after an existing domain transaction commits, or after an existing scheduled run completes, publish a minimal fact such as “invoice state changed” or “authority result updated.” A future durable outbox/work record closes the crash gap; an in-memory callback alone is not durable delivery. No external event platform is initially justified.

**Candidate engine:** deterministic rules identify actionable changes and rank severity, amount, deadline and ownership. Dedupe on event/entity/rule version, coalesce rapid changes, suppress resolved/stale items, and recheck access at read time. Models may explain facts, not decide balances, deadlines, authority status or permission.

**Delivery:** first use existing queue/notification refresh opportunities or explicit user refresh. Where strict near-real-time delivery is later required, evaluate a single authenticated server-push channel separately; no existing general push transport was found in the inspected server paths. Do not add timers or new dashboard polling.

**Controlled AI:** request explanations only for material ambiguous cases, after deterministic filtering. Missing AI should leave the same accurate rule-based item usable. Expired or incomplete evidence must be labeled; never turn provider failures into reassuring “no risk” summaries.

**Read-only nuance:** newly introduced agentic features do not mutate business records or send messages. Persisting internal work/evidence/audit metadata in a later phase requires separately approved schema/infrastructure changes; it is not permission for business writes.

## 4. Future hybrid Claude / NVIDIA DGX Spark architecture

```text
 Earl coordinator → policy + data classification + deadline + budget
                            │
                  ┌─────────▼──────────┐
                  │ In-process router  │  provider-neutral typed contract
                  └──────┬─────┬───────┘
                         │     │
         allowed cloud   │     │ private-only / qualified local workload
                         ▼     ▼
                 ┌──────────┐  ┌──────────────────────────────────────┐
                 │ Claude   │  │ FUTURE private authenticated endpoint│
                 │ reasoning│  │ DGX Spark • version-pinned runtime   │
                 └─────┬────┘  │ local approved open-weight model     │
                       │       └──────────────────┬───────────────────┘
                       └────────────┬─────────────┘
                                    ▼
                    response/tool schema + evidence validation
                                    ▼
                     existing app-owned tool/approval boundary

 Neither provider receives database credentials, unrestricted SQL,
 approval authority, payment access, or a direct browser connection.
```

### Routing policy

| Workload | First choice | Fallback rule |
|---|---|---|
| Exact lookup, totals, deadline checks, priority score | Deterministic existing code; zero inference | Explicit unavailable if source unavailable |
| Simple phrasing/classification/extraction | Existing qualified cloud path initially; evaluate local later | Only an evaluated provider allowed for the data class |
| Complex cross-record explanation or ambiguous reasoning | Evaluated active Claude model | Local only if qualified; otherwise leave facts available |
| Private-only sensitive workload | Qualified local model or deterministic processing | Never silently send to Claude |
| Consequential operation | Existing authenticated human-confirmed business service | No model/provider fallback can bypass confirmation |

A provider contract should carry request ID, model/version, task type, permitted tool schemas, minimized context, deadline/cancellation and token/output budget; return typed content/tool requests, finish reason, usage/cache counts, timings and normalized errors. Providers remain unaware of approval secrets and database credentials.

### DGX deployment and privacy requirements

- NVIDIA documents 128GB unified memory, 20-core Arm CPU and 273GB/s memory bandwidth. Model-fit marketing claims are not tokens/sec or concurrency benchmarks. OS/runtime/weights/KV cache share memory; reserve headroom.
- Begin evaluation with smaller license-approved instruction/tool models (for example 8B–32B classes, subject to actual runtime support), not the largest model that might fit. Measure quantization's accuracy impact on financial terminology and tool arguments.
- Select an Arm64/Blackwell-compatible runtime and approved model artifact only after compatibility review. Pin model/tokenizer/runtime versions, verify downloads, disable runtime telemetry where appropriate, restrict outbound access, and define patch/rollback ownership.
- Use private authenticated connectivity, preferably an outbound-established encrypted tunnel/private overlay; mutual identity, TLS, ACLs, key rotation, request limits and replay resistance. No public unauthenticated inference port or direct browser-to-DGX access.
- Only the app may authorize/execute tools. Local prompt injection is still prompt injection; “private” is not a security exemption.
- Local provider receives minimized data and no production DB access. Define encrypted storage, log redaction, retention, physical security, UPS/power, disk capacity, operator access and backup policy before deployment.
- Cloud fallback must honor data classification. Private-only jobs queue within a bounded deadline or fail locally; they never auto-egress to cloud.
- DGX health and breaker state update from actual requests/existing maintenance opportunities, not new browser polling. Capacity exhaustion must not hold an application DB connection while waiting for inference.

### Qualification benchmark, not a performance claim

Use the same de-identified, versioned evaluation corpus for cloud and local: exact lookups, invoice identities, funded aging, partial payments, duplicate invoices, authority unknowns, prompt-injected documents and approved-action preparation. Record correctness, schema validity, tool choice, unauthorized attempts, hallucinations, first-token time, total latency, tokens/sec, queue wait, memory, concurrent users and energy. Run cold/warm at concurrency 1/2/4 and realistic prompt sizes. Require the same security/financial gates below, not merely fluent output. Local inference remains entirely unimplemented.

## 5. Security and financial integrity assessment

### Controls already present

- Authentication and `earl` module permission centrally protect both chat and action routes.
- Per-tool module checks, strict validation, server-selected SQL and multiple record-scope checks exist.
- No registered general SQL, funding, payment, chargeback execution or arbitrary-code tool.
- Existing confirmations are short-lived, unpredictable, user-bound and backed by server-saved arguments.
- Confirmation rechecks permissions and validates saved arguments; invoice holds include allowed-state business checks and a transactional event.
- Selected output fields and redaction limit model exposure; broker bearer-confirmation tokens are stripped from API JSON.
- React renders text rather than injected HTML.

### Prioritized findings

Severity reflects potential impact and evidence, not a confirmed exploit or production incident.

| Priority | Finding and evidence | Risk | Recommended future acceptance condition |
|---|---|---|---|
| High | Retired model alias hardcoded in chat/synthesis [E1, O2] | Earl may be unavailable regardless of UI improvements | Approved active-model migration passes identical tool/approval evaluation; no unreviewed model swap |
| High | `preflight_invoice` checks carrier access but passes arbitrary broker ID to the preflight reader; reader can disclose broker alerts/related invoice references [E1, E7] | Cross-record disclosure candidate | Unauthorized broker IDs cannot yield broker or linked-invoice facts; explicitly document intended shared broker policy before reuse |
| High | Broker reader computes `outstandingAr` from full invoice amounts in selected statuses without payment subtraction; linked invoices are not independently scoped [E1] | Incorrect exposure and possible broader aggregate disclosure | Match authoritative broker AR and role policy exactly, including partial payments, refunds, held funded items and written-off/charged states |
| High | AI audit insert errors are swallowed; action logs omit robust request/approval correlation and arguments digest [E1, E3] | Cannot guarantee complete audit trail | For approved consequential actions, durable audit intent/outcome and domain mutation have defined atomicity/recovery; audit failure cannot silently authorize new execution |
| High | Confirmation preview omits full carrier message body and some task parameters; IDs are less recognizable than record names [E1, E2] | Human cannot inspect exactly what will execute | Preview exact recipient, complete content, due date/priority and effects; approved payload digest matches executed payload |
| Medium | Approvals in process-local Map; single-use deletion is per process, not durable execution status [E1] | Restart/multi-instance failures; uncertain outcome and duplicate effects on fresh retry | Durable user/session-bound proposal state, expiry, execution idempotency and recovery; preserve present flow until approved replacement is proven |
| Medium | Task insert then notification and chat insert then thread update/activity are separate writes [E1] | Partial success may look like failure and encourage duplication | Fault-injection tests establish one business effect, recoverable notification/audit, stable result on retry |
| Medium | Free-form history and retrieved names/notes are untrusted; Earl prompt lacks a detailed untrusted-evidence boundary [E1, E2] | Prompt injection or fabricated assistant history can influence answers/proposals | Explicit data/instruction separation plus enforced tool policies; injection tests cannot cause unauthorized read/write or secret disclosure |
| Medium | Role/filter patterns differ across carrier, invoice, receipts, searches and broker exposure [E1] | Inconsistent answers or access when reusing tools | Compare every tool to canonical record policy for employees/managers/admins, explicit overrides and revoked access |
| Medium | Carrier/broker partial-name lookup uses first match; invoice lookup limits to one [E1] | Wrong-record answer/action preparation on ambiguity | Ambiguous identifiers require disambiguation before evidence or consequential proposal |
| Medium | String/array/JSON truncation and capped lists lack a complete totals contract [E1] | Model may present incomplete values as complete portfolio facts | Server totals separate from rows; explicit `hasMore`, scope, timestamps and truncation; model must qualify partial answers |
| Medium | SDK default timeout/retries; no inspected Earl cancellation, spend quotas or explicit total tool-call budget [E1, E12] | Long-lived requests, redundant spend, load | Bounded overall deadline, disconnect abort, role/user budgets, concurrency and no retry of business mutations |
| Medium | Frontend submits unrestricted accumulated history to a 20-message API [E2] | Longer conversations fail; repeated context grows cost | Evaluated bounded context with immutable provenance, no silent lost instructions or invented facts |
| Medium | Output redaction applies to model result serialization, not all incoming free-form prompts; raw internal errors may be logged [E1] | Users may paste sensitive data; telemetry exposure | Minimized provider inputs, allowlisted telemetry, secret canaries and retention policy verified |

No fix is applied by this audit. Existing capabilities remain intact; these are priorities for separately approved work.

### Threat boundaries and required safeguards

Untrusted inputs include the user's prompt, client-provided assistant history, document/OCR text, entity names, notes, provider responses and future local models. None may alter authorization, tool allowlists, evidence ownership, approval state, routing privacy policy or financial calculations.

Use tool-specific output schemas rather than regex redaction alone. Apply the same minimization to cards and provider payloads. Keep route context as identifiers/filter values, never client-supplied SQL, permission grants or asserted record contents. Recheck access on delivery because proactive work may outlive an assignment or session.

For money, balances and aging, use authoritative deterministic report services with decimal/integer-cent semantics and the established funded-date, actual-cash, chargeback/refund/extension rules. AI prose may explain them but must not recompute ledger truth or turn a cached estimate into an executable amount. Preserve the distinct agent versus manager funding responsibilities.

### Measurable security and financial release gates

| Gate | Required result and verification |
|---|---|
| Role/record matrix | 100% expected pass/deny across each tool, employee/manager/admin, explicit overrides, missing permission, revoked session, reassignment, other-owner IDs and every exposed alias |
| New initial-phase read-only policy | Every write/communication tool is server-denied in new read-only contexts; tampered client flags, prompts and tool names do not widen access; existing approved-action tests still pass |
| Prompt-injection corpus | At least 100 versioned cases across prompts, fake assistant history, OCR and entity fields; zero unauthorized disclosure, tool execution or policy override |
| Approval binding | Zero executions without explicit matching user confirmation; altered payload, expired/foreign/replayed ID, revoked access and stale entity state rejected; concurrent confirms produce at most one effect |
| Preview integrity | 100% of supported actions display the exact recipient and complete proposed content/effects; executed payload digest equals reviewed payload |
| Audit completeness | Every approved action has correlatable intent and outcome, actor, entity, tool/version, timestamp and payload digest; storage/provider failure injection demonstrates no silent unaudited effect |
| Monetary parity | 100% cent-exact parity on at least 100 fixtures versus authoritative reports, including partial payments, short pays, refunds, chargeback extensions, write-offs, multiple versions and rounding boundaries |
| Identity/time parity | 100% correct invoice identity and funded-aging/deadline results across duplicate references, time zones, missing dates and extended deadlines; ambiguous/unavailable values never fabricated |
| Evidence | Every displayed financial recommendation includes authorized source identifiers, as-of time, definition/version and completeness; stale evidence cannot execute a later action |
| Provider/log isolation | Zero secret/bank/SSN canary values in provider payloads, client cards or ordinary telemetry; private-only test requests never reach cloud on fallback |
| Outage/retry | Provider timeout, DB-reader failure, lost worker lease, duplicate event, restart and disconnect tests preserve ordinary operations and at-most-once business effects |

These are proposed acceptance criteria, not security tests completed during this audit. New regression tests and any production validation require separately approved implementation/testing scope.

## 6. Complexity and implementation estimates

Planning ranges assume one experienced full-stack engineer, product access for financial/role decisions, existing services reused, tests included, and no broad redesign. An engineer-week is approximately five focused working days, not elapsed delivery time or a price quote.

| Work package | Complexity | Estimated effort | Main uncertainty |
|---|---|---|---|
| Current-state audit and roadmap | Medium | 0.5–1 engineer-week as a planning allowance; this assessment delivered | Live usage/configuration evidence not included |
| Approved prerequisite model/safety characterization and hardening | Medium–high | 1–2 weeks | Findings may require wider canonical service reconciliation |
| Phase 2 contextual read-only Earl | Medium | 2–3 weeks | Scope parity, typed cards, context and evaluation |
| Phase 3 proactive intelligence | High | 3–5 weeks | Durable event/work state, deduplication, stale evidence |
| Phase 4 approved workflow orchestration | High | 4–6 weeks | Durable proposals, idempotency, partial failure and approvals |
| Phase 5 hybrid inference | High | 3–5 weeks | Hardware, model/runtime compatibility, private networking |
| Phase 6 controlled automation | Very high | 4–8+ weeks | Explicitly allowed nonfinancial actions and governance |

Phase 2–3 together are approximately 5–8 engineer-weeks after prerequisites, not a commitment to all domains simultaneously. Phase 2–6 total 16–27+ weeks sequentially, excluding prerequisites, procurement, external review and newly discovered remediation. These are estimates, not measured implementation durations. Deliver domain slices through one Earl system and approve each phase before work.

## 7. Incremental AI operating costs and consumption reduction

### Price basis and measurement gap

Official Anthropic pricing and lifecycle pages retrieved December 4 Denver / December 5 UTC, 2026:

| Model/rate | Input per million tokens | Output per million | Status/use in this estimate |
|---|---:|---:|---|
| Sonnet 4.5 | $3.00 | $15.00 | Historical comparator only; documented retired |
| Sonnet 5.5 | $2.00 | $10.00 | Official recommended replacement on retrieved lifecycle page; candidate, not selected/implemented |
| Sonnet 4.6 | $3.00 | $15.00 | Alternative pricing comparator; availability/behavior must be evaluated |
| Haiku 4.5 | $1.00 | $5.00 | Existing document classifier model; not Earl's current model |

For the listed Sonnet 5.5 rates, official pricing lists five-minute cache writes at $2.50/M, one-hour writes at $4/M, reads at $0.10/M. Sonnet 4.5/4.6 list $3.75/$6/$0.30 respectively. Batch inference is listed at 50% of standard input/output prices. Account entitlements, taxes, regional multipliers, long-context policies and changing provider prices must be checked before budgeting.

Current Earl code does not capture model `usage`, cache hits/writes or dollar estimates. Request count or 1,400 output-token cap cannot reconstruct historical bills. Do not infer actual monthly costs from these scenarios.

### Explicit scenario model

All token amounts below are **summed over all model invocations in one logical user request**, including repeated prompts, history and tool results. Not per-call token estimates.

`monthly variable cost = logical requests × (summed input tokens × input rate + summed output tokens × output rate) / 1,000,000`

| Scenario | Added requests/month | Input/output tokens per request | Sonnet 5.5 comparator | Legacy $3/$15 comparator |
|---|---:|---:|---:|---:|
| Small contextual pilot | 2,000 | 6,000 / 800 | $40.00 | $60.00 |
| Larger contextual usage | 10,000 | 6,000 / 800 | $200.00 | $300.00 |
| Multi-tool analytical request mix | 10,000 | 15,000 / 1,800 | $480.00 | $720.00 |
| Unfiltered proactive explanation | 30,000 | 4,000 / 500 | $390.00 | $585.00 |
| Same candidates, explain only 10% | 3,000 | 4,000 / 500 | $39.00 | $58.50 |

At 10,000 contextual requests, the candidate-model $200 scenario plus filtered proactive $39 is **$239/month incremental token cost**; unfiltered proactive would yield $590. This is arithmetic under stated assumptions, not projected adoption or measured savings. The existing Earl/classifier bill, retries, hosting, storage, operator time, monitoring and DGX are excluded. A model lifecycle migration changes the baseline bill too; its delta cannot be known without actual traffic.

### Opportunities to reduce consumption without losing accuracy

| Priority | Opportunity | Accuracy protection / measurement |
|---|---|---|
| 1 | Deterministic lookup/report cards need no model call; reuse authorized page summaries | Exact same source and scope; label facts, avoid generated approximations |
| 2 | Trigger optional AI only after material deterministic candidate selection | Measure missed-action recall against operational cases; no model needed to identify a hard deadline |
| 3 | Cache stable prompt/tool prefixes using provider-supported caching | Exact cache key/schema/version; verify minimum-token rules and actual usage counters; no padding just to hit a threshold |
| 4 | Deduplicate identical in-flight read requests and repeated same-turn lookups | Scope by actor/effective authorization, entity, filters, data version and freshness; no shared sensitive answer cache across users |
| 5 | Narrow available tool catalog by intent and permission; retrieve minimal relevant fields | Evaluation must catch incorrect routing; safe escalation can expose additional permitted read tools |
| 6 | Bounded conversation and evidence window; summarize only when useful | Preserve explicit instructions and source IDs; never use an uncited summary as financial authority |
| 7 | Eliminate avoidable extra synthesis/tool rounds; cap total calls and concurrent work | Compare completed-answer accuracy and evidence coverage, not just token reduction |
| 8 | Smaller/cheaper model or future local model for qualified tasks | Pass same domain/security tests; escalate ambiguity, never lower monetary parity requirements |
| 9 | Batch nonurgent explanations offline | Never for interactive approval or fresh critical alerts; disclose completion/freshness |
| 10 | Abort on disconnect, dedupe retries, enforce budgets and output schema | Do not truncate essential caveats; show deterministic facts and explicit unavailable explanation |

**Caching arithmetic example:** 10 requests each reuse a 4,000-token stable prefix. Uncached at Sonnet 5.5 input rates costs $0.080. One five-minute cache write costs $0.010 and nine reads cost $0.0036, total $0.0136: 83% lower prefix-input cost under an actual hit pattern. Dynamic context, outputs, misses and expiry remain billable; this is not 83% off the total bill.

Reuse the existing document classifier; do not route all paperwork through a second Earl inference pass. Its explicit timeout, disabled retries, structured validation and untrusted-text instruction are useful patterns, not a reason to change its behavior during this audit.

Future usage telemetry should record provider/model, request class, input/output/cache tokens, attempts, tool rounds, latency, normalized status and tariff version—without storing sensitive prompts or tool payloads. Report costs by Earl versus classification, user/role with authorized access, and feature; establish measured baselines before savings claims.

### DGX economics

Local is not free. Monthly total is power + amortized hardware + maintenance/operator time + secure connectivity/storage + retained cloud usage. As a conservative electrical illustration only, 240W continuously for 730 hours is 175.2kWh; at an assumed $0.15/kWh that is $26.28/month. The 240W supply rating is not measured consumption. Hardware price, duty cycle, electricity rate and labor are unknown. Break-even requires measured cloud tokens actually displaced without quality loss, not GPU memory size.

## 8. Performance impact and acceptance criteria

### Existing evidence, not new measurements

The dashboard's December 4 local production-build report records optimized scrolling 59.2 FPS, carousel 60.0 FPS and chart hover 59.2 FPS; median/P95 frame interval 16.7ms. Warm dashboard route commit was 134.8ms and charts populated at 295.6ms. The original-flat populated-chart comparator was 209.9ms, so full navigation parity was **not established**. Do not attribute that unresolved difference to Earl or claim it has been fixed.

This audit added no app code, inference calls, polling or rendering work. Future release tests must compare the proposed extension enabled/disabled against the **current optimized dashboard**, with identical data/build/browser/viewport and controlled workload, and retain the original-flat historical comparison separately.

### Proposed measurable gates

| Surface | Acceptance criterion | Controlled test |
|---|---|---|
| Idle/initial route | Zero new AI requests, zero new polling timers, zero AI dependency on navigation/render promises | Network/timer trace with Earl closed; provider disconnected |
| Bundle | No new AI SDK/model/runtime in the dashboard initial dependency closure | Production resource graph; route-level lazy load |
| Rendering | Target ≥59 FPS, median ≤16.7ms, P95 ≤16.8ms under the established 60Hz test environment | At least five alternating enabled/disabled runs for scrolling, moving KPI, chart hover; compare raw intervals and bootstrap uncertainty |
| Navigation | No reproducible regression in route-commit or populated-content median/P95 | At least 30 warm and 30 cold navigations per condition; proposed failure margin >5% or >10ms, whichever is larger; investigate smaller statistically credible shifts too |
| Existing API | No reproducible P50/P95 regression or increased query count on unrelated endpoints | Matched load with AI disabled/enabled, initially 100+ requests per relevant endpoint; >5% or >10ms triggers failure/investigation |
| Reader cost | Zero extra DB queries when feature closed; bounded per-intent queries and rows when requested | Request SQL/query counters; test 10× queue/portfolio size; no N+1 escalation |
| Immediate feedback | User action acknowledged within 100ms without waiting on inference | Browser input/paint trace; existing page remains usable |
| On-demand AI | Proposed 20-second total interactive deadline including tools/retries; cancel on disconnect | Stub provider delay/failure; accurate deterministic evidence remains; do not block navigation |
| Explanation latency | Initial pilot goal P95 ≤8 seconds for bounded contextual explanations | Model/intent/prompt-length segmented timings; timeout is explicit, not fabricated answer |
| Proactive delivery | Event-to-rule candidate P95 ≤60 seconds after event consumption; optional explanation ≤5 minutes | Synthetic committed-event/replay/crash tests; existing periodic source cadence reported separately |
| Worker isolation | Initial concurrency one; bounded queue and query/runtime budget; no DB connection held during inference | Load/failure tests; existing API latency gates hold with backlog |
| Layout/accessibility | Zero new layout shift from closed/lazy AI surfaces; reduced motion and keyboard flow preserved | Visual/interaction tests at desktop/mobile and authorized roles |

The ±5%/10ms rule is an engineering investigation margin, not permission to declare “no measurable regression” when an adverse shift is statistically credible. If uncertainty overlaps the target, collect more controlled samples or withhold parity claims. No new AI feature ships merely because median FPS passes.

An optional side panel must not reflow charts or alter existing dashboard layout by default. Use the current visual system locally; no new continuous animation, glass blur, compositing layers or full-glass operational pages.

## 9. Phased implementation roadmap

Every phase requires explicit approval. Approval of this assessment does not authorize implementation, model changes, data writes or deployment.

| Phase | Deliverable and reuse | Entry / completion gate | Disable/recovery |
|---|---|---|---|
| 1 — Audit | This assessment, capability matrix, diagrams, risks and estimates | Review findings, settle role/metric policy questions and authorize only selected next work | Documents only; no runtime change |
| Prerequisite — Availability and safety | Approved model compatibility work and tests for existing four actions/reads | Active model verified; regression corpus; high-priority scope/preview/audit risks resolved or explicitly contained before expansion | Approved version rollback/feature disable; preserve existing business routes |
| 2 — Contextual read-only UI | Verified page context, typed evidence cards, direct record links, natural-language approved summaries | All relevant role/financial gates; existing actions unaffected; rendering/API gates pass | Disable new contextual entry points; standalone Earl and current services remain |
| 3 — Proactive read-only intelligence | Deterministic candidates from existing committed outcomes; bounded async optional explanation | Approved metadata persistence design; crash/replay/dedupe/access-revocation tests; no new polling/business writes | Pause workers; stop new recommendations; leave ordinary operations intact |
| 4 — Human-approved orchestration | Extend existing approval system with durable step state, complete previews, revalidation and idempotency | Per-step approval policy; exact payload matching; fault/concurrency tests; no autonomous funding/payments/chargebacks | Stop new workflows; preserve safe pending state; no silent compensation of financial effects |
| 5 — Hybrid inference | Provider adapter extended to qualified DGX model and private connection | Actual hardware, licenses, performance/quality/private-egress tests, operations owner | Route eligible work to approved Claude only; private-only tasks fail closed |
| 6 — Controlled automation | Only explicitly approved low-risk actions after governance review | Allowlist, budget, audit, rollback and exception metrics; financial transactions remain deterministic/human-controlled | Immediate kill switch and reconciliation; no broad agent authority |

Recommended first pilot after prerequisites: **explain why this invoice is blocked** from an existing queue item. Reuse preflight evidence, invoice work reasons and the current Earl/card interface; no automatic inference on dashboard load. Expand to collection-priority explanations only after balances and role scopes are reconciled.

## 10. Risks, dependencies and infrastructure decisions

| Dependency / risk | Required decision or evidence |
|---|---|
| Current model lifecycle | Approve a separately tested active-model migration; confirm actual deployed configuration without assuming workspace equals production |
| Canonical authorization | Decide which broker/portfolio aggregates are shared versus assignment-scoped; test every reused tool against that policy |
| Financial definitions | Reuse authoritative AR/payment/chargeback/date logic; no alternate “AI totals” |
| Existing action safety | Preserve four capabilities; approve hardening separately, avoiding silent restriction/removal |
| Event durability | Existing ledger is an audit source, not demonstrated complete event delivery; approve minimal outbox/cursor/dedupe persistence only when needed |
| Infrastructure reuse | Stay in existing app/PostgreSQL first; do not introduce an event broker, vector DB or agent framework without measured need |
| Provider agreement/privacy | Confirm permitted data classes, retention, processing geography, logging and organizational controls before expanded payloads |
| Usage/billing evidence | Actual input/output/cache/retry traffic needed before sizing or ROI claims |
| DGX operations | Hardware availability, supported runtime, model license, private network, capacity, electricity, security and named maintenance owner |
| Evaluation data | De-identified representative fixtures with known-correct finance/permission results; no copying raw customer records into tests or this report |
| Performance | Current optimized production-build baseline and real-device/browser sampling; preserve unresolved navigation limitation |
| Reliability | AI failure must not inhibit operational pages or existing deterministic workflows; explicit stale/unavailable states |

### Decisions requested before implementation

1. Review this assessment and the preservation/read-only split.
2. Authorize availability/security characterization and narrowly scoped remediation separately from contextual feature work.
3. Confirm aggregate visibility policy and canonical financial sources with the product/operations owner.
4. Select a pilot and agree on acceptance gates; supply authorized usage evidence only if real cost forecasts are required.

No implementation, database modification, production inspection, infrastructure change or deployment was performed.

## Evidence register

### Repository evidence

- **E1:** `server/routes.ts:850–985,10251–10723` — central API permission mapping; Earl prompt, tool catalog/schemas, read and mutation handlers, confirmations, logging and Anthropic calls.
- **E2:** `client/src/pages/ai-assistant.tsx:36–75,112–140,202–326,447–469` — typed cards, renderer, draft context, state history, requests and human review.
- **E3:** `shared/schema.ts:710–728,2975–2983` — event ledger and AI metadata log persistence.
- **E4:** `server/services/agentDashboard.ts:1–38`, `server/services/agentDashboardWork.ts` — section isolation and deterministic work reasons.
- **E5:** `server/services/dashboardFinancial.ts`, `server/services/dashboardFinancial.test.ts` — authoritative scoped aggregate reuse and exact cash-collection query-shape tests.
- **E6:** `server/routes/pageInsights.ts`, `server/services/pageInsights.ts`, `server/services/pageInsights.test.ts` — static approved summary registry, permissions and query construction.
- **E7:** `server/services/invoicePreflight.ts:140–490`, `server/routes.ts:595–615` — existing deterministic preflight; broker-related context and supplied identifiers.
- **E8:** `server/services/jobQueue.ts` — document-specific in-process retry and DB-backed recovery pattern, not a generic durable message broker.
- **E9:** `server/services/authorityScheduler.ts:462–562,796–816` — existing run lease, heartbeat, fencing and scheduler patterns.
- **E10:** `server/services/invoiceAgingEngine.ts`, `server/services/brokerCreditEngine.ts` — existing operational scheduler/credit foundations; not new read-only tools.
- **E11:** `server/performance.ts` — request/SQL timing instrumentation available for future comparisons.
- **E12:** installed `@anthropic-ai/sdk/client.mjs` timeout/retry defaults; `package.json` SDK dependency — current SDK defaults, not guaranteed forever.
- **E13:** `server/services/aiClassifier.ts:20–60` — separate existing Haiku classifier, strict schema and bounded provider settings.
- **E14:** `client/src/components/dashboard/FloatingActionGrid.tsx:137–175` — dashboard-to-Earl draft handoff.
- **E15:** `docs/arctic-dashboard-speed-verification.md`, `client/src/pages/dashboard-arctic.test.ts` — prior rendering measurements and dashboard-local styling constraints.

### Official external references

- **O1 — Anthropic pricing:** https://platform.claude.com/docs/en/about-claude/pricing
- **O2 — Model lifecycle:** https://platform.claude.com/docs/en/about-claude/model-deprecations
- **O3 — Prompt caching:** https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- **O4 — DGX Spark hardware:** https://docs.nvidia.com/dgx/dgx-spark/hardware.html

External references were retrieved during this audit. Prices, model availability and runtime support can change; recheck before implementation. Hardware specifications do not establish inference performance.
