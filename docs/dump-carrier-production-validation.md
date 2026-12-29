# Controlled production validation: OTR, Dump and dual-category carriers

Status: **run and cleaned up on 2026-12-29**. Results are at the end.
Release under test: `7a6d3e9` on factorflux.io (Railway). No code change, no iOS build.

## Ground rules
- Run on `https://factorflux.io` only. factorflux.co stays paused throughout.
- Never Approve, Convert, Fund, Hold, Reject or otherwise action a test submission in the staff app.
  Those create invoices or email the carrier.
- Names start with `ZZ VALIDATION`. Every amount is $1.00. Documents are blank PDFs.
- No SMS consent, no iOS app sign-in (so no push registration), no real bank details.
- Stop on any abort condition below.

## Who does what
| Step | Owner |
|---|---|
| Confirm mailbox, warn staff, approve applications | TPF admin or manager |
| Open invitations, choose passwords, store the test password as a Replit secret | TPF |
| Backup, Railway variables, fixtures, automated checks, cleanup | Agent, after approval |

## Test data
| Record | Detail |
|---|---|
| Carrier A (OTR) | Applies on the **Carriers** card. `<mailbox>+ffval-otr`. MC 999999911 |
| Carrier B (Dump) | Applies on the **Dump Carriers** card. `<mailbox>+ffval-dump`. MC 999999912 |
| Carrier C (dual) | Applies on the **Carriers** card. `<mailbox>+ffval-dual`. MC 999999913 |
| Broker O | New, category `otr`, portal ticket approval off, mailbox address |
| Broker D | New, category `dump`, same settings |
| Bank entry | One per carrier, routing 000000000 |

Do not reuse existing test brokers or carrier 465: they carry invoices.

## Timing
Start on a weekday morning and finish, cleanup included, the same day before 20:00 Denver.
This avoids the backup (03:00 UTC) and the authority check of all active carriers (06:00 UTC).
Confirm no email broadcast is scheduled for the window.

## Steps
**0. Preconditions**
1. Take a PostgreSQL 18 backup and prove it restores (row counts match).
2. Record counts and highest ids: invoices, payouts, fuel advances, funding events, carrier
   submissions, clients, brokers, portal accounts, email log, SMS messages.
3. Record the current values of `PORTAL_INVITATION_ACTIVATION` and
   `PORTAL_ACTIVATION_TEST_COMPANIES` in the Railway dashboard (expected: absent or not `verified-web`).
4. Confirm the workspace S3 credentials reach the production bucket (needed for cleanup).
5. Confirm both domains answer activation with 503.

**1. Apply** through the three welcome cards.
Pass: applications show requested type OTR, Dump, OTR.

**2. Approve** in Portal Submissions → Access applications, choosing *Create a new carrier company*.
Assign OTR, Dump Truck, OTR.
Pass: invitations arrive only at the test addresses; each carrier profile shows the assigned type.

**3. Dual category.** Add exactly one membership row (Carrier C to the Dump Truck category) by
targeted insert. Do **not** save the category's member list: that replaces all of its
200 existing members.
Pass: the category has 201 members; Carrier C's profile type is still OTR.

**4. Restricted activation** (Railway only; each change redeploys)
1. Set `PORTAL_INVITATION_ACTIVATION=controlled-test` and
   `PORTAL_ACTIVATION_TEST_COMPANIES=carrier:<A>,carrier:<B>`.
2. Open each invitation, change the host from `factorflux.co` to `factorflux.io`, keep the rest.
3. Pass: A and B activate. C gets the "temporarily unavailable" message (503), proving the list restricts.
4. Add `carrier:<C>`; C activates.
5. **Immediately remove both variables** (or restore the recorded values).
   Pass: both domains answer 503 again, and the three accounts can still sign in.

**5. Sign-in and form preselection**
| Carrier | Entry | Expected form |
|---|---|---|
| A | Carrier, then Dump | OTR both times |
| B | Dump, then Carrier | Dump both times |
| C | Dump | Dump preselected, both choices offered |
| C | Carrier | No preselection, both choices offered |

**6. Submission** through the current form (`/api/client/submissions`):
A sends one OTR load, B one Dump load, C one of each, acknowledging the new-carrier alert.
Pass: 201; stored load type matches; four submissions in total.

**7. Server enforcement** (signed in, rejected requests only)
- A requests Dump, B requests OTR: broker search, current submit and older submit all return 403,
  including with `?carrier=dump`.
- Pass: still four submissions, no new documents.
- The permitted older submit path is not run: it alerts every active staff user. It is covered
  by the isolated test run.

**8. Persistence.** Sign out, sign in again, re-read each profile and the permitted types.

**9. Cleanup** (same day, targeted by the recorded ids, in one transaction, row counts checked)
1. Confirm activation variables are removed.
2. Deactivate the three portal accounts.
3. Note the document storage keys, then delete the four submissions' documents and the submissions
   (their alerts, events and revisions cascade). Delete those S3 objects.
4. Delete the three bank entries, the category memberships of the test carriers and brokers,
   and in-app notifications that point at the deleted submissions.
5. Set the three carriers and two brokers to inactive.
6. Keep: applications, invitations, access audit, email log. They are the evidence trail,
   and the records stay visible as inactive `ZZ VALIDATION` entries.
7. Remove the test password secret.

**10. Verify** invoices, payouts, fuel advances and funding events equal step 0; submissions equal
step 0; the Dump Truck category is back to 200 members; no email left for a non-test address
because of the test; both domains answer activation with 503.

## Expected side effects
- Staff receive in-app alerts for three applications and may see submissions awaiting review.
- Staff dashboards include up to $4.00 of test submissions until cleanup.
- Test mailbox receives invitation and possibly load-status email.

## Abort conditions
An email or message reaches a real customer; any invoice or funding count changes; an account
outside the three activates; activation stays open after removing the variables.

## Rollback
1. Remove the activation variables (restore recorded values) and confirm 503 on both domains.
2. Deactivate the test accounts and revoke unused invitations.
3. Run cleanup (step 9) for whatever was created.
4. No code rollback is expected. If a release defect requires it, redeploy Railway commit `1d228af`;
   keep the new nullable column.
5. Restore the backup only for real data damage: it discards everything written since.

## Not covered
Native iOS app, broker activation, staff funding workflow, and factorflux.co behaviour.

## Results (2026-12-29, finished 10:36 AM Denver)
| Check | Result |
|---|---|
| Backup restored before the test (161 tables) | Pass |
| Approval and load type persistence (3 carriers) | Pass |
| Unlisted carrier refused, then activated once listed | Pass |
| Activation settings removed; both domains 503 | Pass |
| Form preselection (6 sign-in cases) | Pass |
| Load submission (4 loads of $1.00) | Pass |
| Wrong load type: search and both submit paths | Pass (403) |
| Sign out and back in | Pass |
| Invoices, payouts, fuel advances, funding events unchanged | Pass |
| Existing carrier types and category memberships unchanged | Pass |
| Test loads, files, bank entries, memberships removed | Pass |

Deviations: the three invitations were reissued with factorflux.io links through the app's resend
function (audit shows the approving manager); SMS consent was ticked at activation (no text sent).
Six duplicate day-60 aging alerts were added for invoices 207 and 310 during redeploys.
