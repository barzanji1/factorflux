-- 0095_documents_soft_delete_and_carrier_folders.sql
-- Additive, idempotent migration enabling soft deletes on documents and
-- document_folders, plus per-carrier folder tree scoping.
-- Preserves all existing S3 objects, OCR records, invoice links, and folders.

BEGIN;

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS deleted_by VARCHAR REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS documents_active_client_idx
  ON documents (client_id, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE document_folders
  ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS deleted_by VARCHAR REFERENCES users(id) ON DELETE SET NULL;

DROP INDEX IF EXISTS document_folders_owner_name_key;

CREATE UNIQUE INDEX IF NOT EXISTS document_folders_active_scope_name_key
  ON document_folders (COALESCE(client_id, 0), COALESCE(parent_id, 0), lower(btrim(name)))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS document_folders_active_parent_client_idx
  ON document_folders (client_id, parent_id, id)
  WHERE deleted_at IS NULL;

COMMIT;
