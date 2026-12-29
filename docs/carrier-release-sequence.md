# Carrier release: backend-first sequence

Nothing here has been run against production.

## What is live today
- `factorflux.io`: Railway, deploys automatically when `main` is pushed.
- `factorflux.co`: the Replit published app, updated only by Publish.
- Both use the same Railway database. Invitation, password reset, email verification and staff
  sign-in links use `PUBLIC_APP_URL` (releases before that setting use `factorflux.co`).
  **Before releasing, set `PUBLIC_APP_URL=https://factorflux.io` on Railway and in the Replit
  publishing environment.** Without it no account link is sent.
- Activation is paused on both, because `PORTAL_INVITATION_ACTIVATION` is not `verified-web`.

## Compatibility
Older app builds and open tabs keep working: broker search without a load type returns
the brokers the company may use, and their complete old-style submission is accepted.
Load-type and broker checks still apply. No acknowledgment is recorded for those loads,
and a Dump load from an older build has an amount but no billing breakdown.
New intended limits also apply to them: a company with no load type, or an
uncategorized broker, cannot be used.

Set `CARRIER_LEGACY_CLIENTS=off` once no older build is in use.

## Sequence
1. Back up the database (Railway backup, or `pg_dump -Fc`) and confirm the file is readable.
2. Apply the migration. 0095 is already in place.

       PGOPTIONS='-c lock_timeout=5s' psql "$PRODUCTION_DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0096_access_applications.sql

   It is one transaction and safe to rerun. If it fails, nothing changed.
3. Push the release commit to `main` (Railway), then Publish the same commit right away (`factorflux.co`).
4. On both domains: sign in as staff and as a test carrier, search a broker, open an old load.
5. Activation stays off. For controlled testing only, set
   `PORTAL_INVITATION_ACTIVATION=controlled-test` and
   `PORTAL_ACTIVATION_TEST_COMPANIES=carrier:<id>,broker:<id>`. Only those companies can use an
   invitation; an empty list allows nobody. Set `verified-web` only after general activation
   is approved.
6. Build the iOS app last, from the local checkout that has the working Firebase setup.
   Commit those local changes before merging this branch (both touch `ios/`), then run
   `npm ci`, `npm run build`, `npx cap sync ios`.

## Rollback
- Code: redeploy the previous Railway deployment (commit `d521514`) and republish the previous
  Replit version. Leave the new table in place; the old server ignores it.
- Turn activation off by removing the variable on both.
- Data: restore the step 1 backup only for data damage; it discards later writes.
- Removing the table is not normally needed. This refuses if any application exists:

```sql
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM access_applications) THEN
    RAISE EXCEPTION 'access_applications holds applications; keep the table';
  END IF;
END $$;
DROP TABLE access_applications;
COMMIT;
```
