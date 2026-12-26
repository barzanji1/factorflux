# Access applications release

## Database (apply before the new server code)
The application runs no schema changes at startup. Apply, in order, to the
production database (both files are transactional and safe to rerun):

    psql "$PRODUCTION_DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0095_documents_soft_delete_and_carrier_folders.sql
    psql "$PRODUCTION_DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/0096_access_applications.sql

0095 used to run at startup; it is listed so no environment depends on that.
0096 requires 0085_external_access. Without 0096, application endpoints answer
503 and the rest of the app is unaffected.

## Activation
Approval sends an invitation, but accounts can only be activated once
PORTAL_INVITATION_ACTIVATION=verified-web is set. That is a separate decision.

## Rollback
Redeploy the previous server. The new table can stay.
