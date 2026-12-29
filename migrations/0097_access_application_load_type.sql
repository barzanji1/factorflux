-- Additive, idempotent: the load type a carrier applicant asked for.
-- Apply explicitly before releasing; the application never runs this itself.
-- Requires 0096_access_applications.sql. NULL for brokers and earlier rows.

ALTER TABLE access_applications ADD COLUMN IF NOT EXISTS requested_load_type varchar(20);
