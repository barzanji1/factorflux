-- 0094_documents_workspace_content.sql
-- Additive, idempotent migration enabling persistent rich-text documents,
-- modification metadata, and duplicate-upload prevention on existing documents.
-- Preserves all existing invoice-document links, S3 files, OCR records, and folders.

BEGIN;

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS doc_kind VARCHAR(24) NOT NULL DEFAULT 'file',
  ADD COLUMN IF NOT EXISTS content_html TEXT,
  ADD COLUMN IF NOT EXISTS updated_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;

CREATE INDEX IF NOT EXISTS documents_uploaded_sha_idx
  ON documents (uploaded_by, source_sha256)
  WHERE source_sha256 IS NOT NULL;

COMMIT;
