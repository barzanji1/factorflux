# FactorFlux login logo transition — verification

Date: December 4, 2026.

## Scope and recovery

- Replaced the authentication-specific glass ripple/rim and diagonal two-panel split with a 360-degree Y-axis rotation of the existing diamond and an intact-card dissolve.
- Resting login design, building photograph, shared glass interaction effects, form behavior, authentication, permissions and financial functionality were preserved.
- Recovery tag created before edits: `checkpoints/pre-logo-login-20261204T180158Z`.
- **Not deployed.** These checks used locally built production assets, not the published production site. They do not close the production performance incident.

## Implementation boundaries

- Pending authentication starts logo feedback immediately. Only the diamond rotates, not the title or subtitle.
- The repeating 900ms rotation uses CSS perspective, transforms and a masked teal/metallic reflection. There is no wait for a complete revolution before authentication or navigation.
- Success uses one inert, pointer-transparent optical copy. Credentials and live controls are removed, and SVG IDs/references are remapped.
- The dissolve begins after the authorized dashboard shell/navigation has painted, not after analytics. Its CSS duration is 240ms.
- The original login scene remains until readiness, including reduced-motion handoffs. Reduced motion disables both rotation and dissolve.
- Escape or a changed motion preference can skip/cancel motion without removing the continuity scene prematurely. Failed authentication never creates a success transition.
- No server authentication, permission, financial, or production database code was changed.

## Checks performed

- `npm run check`: passed.
- `npm run build`: passed, including permanent-shell/navigation build checks.
- 22 targeted tests passed: gateway, authenticated entry, staff entry, and existing glass interaction tests.
- Compared decoded 1280×720 before/after login screenshots: **pixel-identical**, zero mean and maximum channel difference.
- Real authenticated Chromium checks against production-built assets and the existing development API: cold, warm, failed, reduced motion, mobile, repeated submission, blocked analytics, changed motion preference, Escape, expired session, and remembered-session restore.
- No authentication bypass, production deployment, schema changes or financial mutations were introduced. Verification used the existing development backend and exercised normal login/session and presence activity. The finite local verification proxy blocks unrelated mutating API endpoints.
- Recorded animation frames showed 3D logo transforms on normal paths and none under reduced motion; no diagonal panels, credential-bearing copies, animation pointer blockers, blank sampled frames, document reloads, or dashboard-shell remounts.
- Remembered-session check: one verification request, no redundant login/permission requests. Expired-session check: returned to login without requesting protected dashboard data.
- Blocked-analytics check: dashboard entry completed while financial data remained pending.
- Inspected a cropped production-build screenshot of the rotating logo; no entered credentials were captured.

## Measured samples

These are local-browser samples with a real development backend, not production latency benchmarks. Exit elapsed time includes browser/main-thread scheduling and cleanup, not just the CSS duration.

| Scenario | First feedback | Click to verified authentication | First usable dashboard shell frame | Exit elapsed |
| --- | ---: | ---: | ---: | ---: |
| Cold | 49ms | 1490ms | 2427ms | 266ms |
| Warm | 59ms | 1191ms | 1904ms | 291ms |
| Mobile | 62ms | 1793ms | 2615ms | 286ms |
| Reduced motion | 36ms | 855ms | 2226ms | No animated exit |

The final-build cold/reduced-motion smoke checks also passed. The cold run included a logo-only screenshot capture, which affects timing; its exit completed in 305ms.

## Separate existing refresh behavior

An initial run of the older, stricter authentication-performance benchmark flagged two follow-up-data requests in one mobile entry. Its single-request assertion was retained, not weakened. Source inspection shows that the existing generic dashboard invalidation wrapper also handles successful presence heartbeats; those background writes can invalidate prefetched dashboard data.

This presentation-only change did not alter that wrapper, presence, query freshness, or authentication logic. Animation checks separately enforced one login request and no redundant verification/permission requests. The extra background data refresh is not a resolved performance claim.

Raw test logs, frame diagnostics, screenshots and timing results are retained under `generated-artifacts/gateway/`, outside Git/deployment output.
