# FactorFlux production database selection

The intended database for `factorflux.io` is Railway Postgres. The domain is
currently served by the Replit deployment, so its server needs Railway's
**public** PostgreSQL endpoint, not `postgres.railway.internal`.

## Connection configuration

1. In the existing Railway project's **Postgres** service, locate
   `DATABASE_PUBLIC_URL`. Do not rotate credentials or create another database.
2. Save that value through Replit Secrets as `RAILWAY_DATABASE_URL`. Never paste
   the connection string into chat, source code, or a non-secret environment field.
   If the saved URL uses Railway's private hostname, keep its credentials and
   configure `RAILWAY_DATABASE_PUBLIC_ENDPOINT` in the **production** environment
   to the TCP proxy confirmed for that same Postgres service. The verified
   endpoint for the current service is `junction.proxy.rlwy.net:32037`.
   This changes only host/port in memory, not the saved secret, database name,
   credentials, or TLS parameters. It does not create a proxy or change Railway.
3. Verify the target and its schema/account records using bounded read-only
   checks before publishing. The managed Replit SQL console does not query Railway.
4. Publish only after the connection and required schema have been verified.
   Saving a workspace secret or building does not update an already-running
   published deployment.

Account queries and staff session storage now share the same `pg` pool. The
Drizzle configuration selects the same connection. Precedence is:

1. `RAILWAY_DATABASE_URL`: explicit external target when `NODE_ENV=production`
   (the existing `npm start` command already sets this).
2. `DATABASE_URL`: standard connection for Railway-hosted services and existing
   configurations.
3. `NEON_DATABASE_URL`: legacy compatibility only when neither is configured.

There is no automatic fallback after a connection/query failure. A wrong
database must not silently become a different database.

Development Preview ignores the shared Railway production override and keeps
its existing database. Explicit production database tools, including Drizzle,
must be run with `NODE_ENV=production` when targeting Railway, only after the
target has been verified and the operation authorized.

The existing `sessions` table must be present in the confirmed target. No
automatic startup DDL, password resets, account copying, or data migration is
part of this connection fix. Sessions stored in the old database do not migrate;
staff will need to sign in again after switching to Railway.

Do not switch the custom domain's DNS or publish the separate Railway app as
part of this database-only repair without additional approval.
