BEGIN;
-- Carrier-provided metadata only; never substitutes for receipt/funding dates.
ALTER TABLE carrier_submissions ADD COLUMN IF NOT EXISTS invoice_date date;
COMMIT;
