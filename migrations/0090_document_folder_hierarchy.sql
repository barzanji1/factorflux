-- Additive repair: includes the previously unapplied filing tables.
-- Does not change documents, invoice/OCR records, or existing folder membership.
BEGIN;
CREATE TABLE IF NOT EXISTS document_folders (
  id serial PRIMARY KEY,
  name varchar(100) NOT NULL,
  created_by varchar REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS document_folders_owner_name_key
  ON document_folders(created_by,lower(btrim(name)));
CREATE TABLE IF NOT EXISTS document_folder_items (
  document_id integer PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  folder_id integer NOT NULL REFERENCES document_folders(id) ON DELETE CASCADE,
  assigned_by varchar REFERENCES users(id) ON DELETE SET NULL,
  assigned_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_folder_items_folder_idx ON document_folder_items(folder_id,document_id);
ALTER TABLE document_folders ADD COLUMN IF NOT EXISTS parent_id integer REFERENCES document_folders(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS document_folders_parent_idx ON document_folders(parent_id,id);
COMMIT;
