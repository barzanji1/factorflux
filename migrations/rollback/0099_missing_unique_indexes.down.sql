-- Run statement by statement (psql -f), never inside a transaction.
-- Removing client_email_logs_request_id_unique breaks profile email sending again.
SET lock_timeout = '5s';
DROP INDEX CONCURRENTLY IF EXISTS bulk_invoice_items_business_key_unique;
DROP INDEX CONCURRENTLY IF EXISTS carrier_portal_users_email_unique;
DROP INDEX CONCURRENTLY IF EXISTS chat_channels_direct_key_unique;
DROP INDEX CONCURRENTLY IF EXISTS client_email_logs_request_id_unique;
