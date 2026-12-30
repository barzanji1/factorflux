# Release: account type, access expiration and staff invitation links

Status: **built and tested on branch `feature/next`. Not released. Ron has not been created or invited.**

## What changes
- Add / Edit agent: Account Type (Staff or Demo / Tester) and optional access expiration (end of that day, Denver).
- Add agent: temporary password (as before, default) or a single-use invitation link, valid 48 hours, with Resend.
- Invitation page: `https://factorflux.io/staff-invite`. Customer activation and its pause are untouched.
- Demo / Tester accounts are left out of time tracking and agent performance reports, not out of audit logs.
- Suspension and expiry end sessions, open invitations and push registrations.

- Delete agent: removes access and the listing but keeps the row, so records still name the person.
  The email is freed; the original stays in the audit ledger. (Before, deleting an account with records failed.)

## Order (each step needs approval)
1. Fresh encrypted production backup.
2. `psql -X -v ON_ERROR_STOP=1 -f migrations/0100_staff_account_access.sql`
   **This must come before the code**: the new code reads these columns, so sign-in fails without them.
3. Push to `main` (Railway). Check sign-in and the agent table.
4. Create Ron: Admin, Demo / Tester, Invitation link, no expiration.

## Risks
- The migration adds two columns and one table; it gives up after 5 seconds if `users` is busy.
- A Demo / Tester Admin sees and can change real production data, and receives admin notifications.
- An admin can create other admins, which would outlive a demo account's expiry.

## Rollback
Redeploy the previous code first; the added columns are harmless to it. It does not enforce
expiration, so suspend time-limited accounts before rolling back. It would also list removed
agents again (as non-working accounts with no email). The down script is
`migrations/rollback/0100_staff_account_access.down.sql`.
