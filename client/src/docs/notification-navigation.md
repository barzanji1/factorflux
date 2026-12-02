# Instant notification navigation

## Checkpoint and scope

Checkpoint before this change: `6b9aba8`.

This change is limited to staff notification navigation, record-read caching,
and the removal of portfolio analytics from individual record views. No
deployment, database migration, financial calculation, backend authorization or
notification-delivery change was performed.

## Confirmed causes

- Most notification clicks did not close the controlled, persistent header menu.
- Stored links could lead to broad queues even when the invoice identity was
  available. Missing task links and administrative information requests opened a
  dialog instead of the associated record.
- Invoice, task, payout, load and fuel-advance detail pages mounted `PageInsights`.
  That imported portfolio chart code and issued stats requests on record entry.
- Hover/focus did not prepare destination record reads. Invoice detail also
  forcibly refetched on mount, preventing a fresh prefetched snapshot from
  eliminating the extra request.
- Every successful acknowledgement invalidated financial dashboard snapshots,
  even though reading a notification does not change financial totals.
- A forbidden acknowledgement could fall through the fetch interceptor's
  unmatched-endpoint cache-clearing path, discarding unrelated record data after
  navigation had already completed.

The old click handler did not explicitly await acknowledgement. The fix therefore
does not claim that removing an `await` solved the problem: it explicitly keeps
acknowledgement independent while correcting the measured menu, target, cache
and analytics failures.

## Implementation

- Centralized safe local destinations in `notification-target.ts`. Known entity
  identities override old broad links. Context query strings and chat anchors
  survive; malformed metadata and external/protocol-relative destinations cannot
  create an arbitrary record URL. Ambiguous chargeback/aging IDs are not assumed
  to be invoice IDs: those types require explicit invoice metadata.
- The panel is synchronously dismissed and its portal unmounted before routing.
  It no longer remains visible for Radix's closing animation. No navigation
  delay or fade was added.
- Primary actions navigate directly; a separate accessible “Read full
  notification” action preserves complete messages, including information
  requests. Notifications with no associated record/page retain their message
  dialog instead of inventing a destination.
- Pointer entry and focus share the route import and record query. Data-saver
  connections skip speculation. The same canonical cache key, authenticated
  request, abort signal and five-second freshness window are used on intent and
  page entry. A newer notification invalidates an older record snapshot.
- Explicit workflow invalidations and pending-document polling remain intact.
  Ending a session cancels record prefetches and clears their sensitive cache.
- A denied speculative read evicts unauthorized data without showing a denial
  screen over the unrelated current page. Normal destination/API authorization
  is unchanged.
- Read updates are optimistic, roll back locally on failure and display a local
  error. They never gate routing or invalidate unrelated financial analytics.
  A rejected acknowledgement cannot clear unrelated record caches. Notification
  list/count refreshes remain scoped to the acting account.
- Removed the five detail-page `PageInsights` imports and renderers. Actual
  record financial information, documents, notes and workflow controls remain.

## Production-build verification

`scripts/measure-notification-navigation.mjs` runs in a finite process through
`scripts/verify-production-performance.ts`. It uses the compiled assets, not HMR.

The normal development test account signs in through the real login screen.
Invoice details are real authorized development record reads. Notifications and
read acknowledgements are browser-only fixtures, with acknowledgements delayed
by 1.8 seconds and a chargeback acknowledgement returning 403. No notifications
are inserted or marked read in the database. There are no development task rows,
so the task detail response is also a clearly identified browser-only fixture;
this does not verify the production task dataset.

The harness covers invoice, funding, chargeback, aging, hold, task and information
request notifications; pointer intent and focused Enter activation; late failed
acknowledgement; a forbidden hover-prefetch that must not deny the dashboard;
and separate access to the full notification message. DOM identity probes keep
the authenticated shell, header and sidebar connected throughout every sample.

Baseline invoice first destination paint was **463.5ms**, with two portfolio
stats requests. Five of seven baseline actions left the panel open; funding,
aging and hold links went to broad queues, while task/information actions
opened a dialog.

| Notification | Baseline destination | Final first destination paint |
| --- | --- | ---: |
| Invoice | Record at 463.5ms | 161.4ms |
| Funding | Broad payout queue | 137.4ms |
| Chargeback | Record at 119.2ms | 113.3ms |
| Aging | Broad follow-up queue | 112.8ms |
| Hold | Broad held queue | 105.1ms |
| Task | Message dialog | 78.6ms |
| Information request | Message dialog | 106.5ms |

In the final run, menu DOM dismissal took **4.2–16.9ms** and the first captured
post-click animation frame showed the destination in **78.6–161.4ms**. The seven
baseline cases made six portfolio stats requests; the final cases made zero.
All sampled shell/header/sidebar identities remained connected; no route
fallback or legacy main-surface palette transition was observed. A failed
acknowledgement was observed after navigation without losing the record view.

The final comparison, screenshots, per-case paint/DOM-dismissal
times and exact diff are in the delivered audit report and
`generated-artifacts/notification-navigation/`.

These are controlled local compiled-build observations, not deployed-site
latencies, full API-settlement timings, percentile benchmarks or a promise that
every cold first mount on every device will remain below 200ms. The hover
opportunity and acknowledgement delay exist only in the test harness.

Checks:

- Typecheck and production build passed.
- 73 focused notification, prefetch, record-cache, navigation, permission,
  acknowledgement invalidation and access-denial tests passed.
- Browser assertions cover direct destinations, immediate DOM dismissal,
  warm first destination paint, no portfolio stats requests, no route fallback,
  no shell/header/sidebar removal, and no observed legacy main-surface colors.
  Each final recording extends beyond the delayed acknowledgement response,
  rather than stopping before the failure could affect the destination.

Reproduce:

```sh
npm run check
npm run build
NOTIFICATION_NAV_ASSERT=1 \
  NOTIFICATION_NAV_OUTPUT=generated-artifacts/notification-navigation/after \
  PRODUCTION_BROWSER_SCRIPT=scripts/measure-notification-navigation.mjs \
  npx tsx scripts/verify-production-performance.ts
```

The live published frontend is unchanged. This is a local production-output
verification, not a claim that the deployed site has received the changes.
