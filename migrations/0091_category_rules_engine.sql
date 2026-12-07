-- 0091_category_rules_engine.sql
-- Additive, backward-compatible migration extending Document Rules into a
-- category-based rules and agent assignment engine.
-- Existing global document rules remain active and default to all_carrier_categories = true
-- and all_eligible_agents = true.

BEGIN;

-- 1. Carrier Categories (reusing existing LOAD_TYPES via optional cargo_type link)
CREATE TABLE IF NOT EXISTS carrier_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  cargo_type VARCHAR(40) UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS carrier_category_assignments (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES carrier_categories(id) ON DELETE CASCADE,
  assigned_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (client_id, category_id)
);

CREATE INDEX IF NOT EXISTS carrier_category_assignments_client_idx
  ON carrier_category_assignments (client_id);
CREATE INDEX IF NOT EXISTS carrier_category_assignments_category_idx
  ON carrier_category_assignments (category_id);

-- 2. Agent Categories (reusing existing staff users & roles)
CREATE TABLE IF NOT EXISTS agent_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_category_assignments (
  id SERIAL PRIMARY KEY,
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES agent_categories(id) ON DELETE CASCADE,
  assigned_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (user_id, category_id)
);

CREATE INDEX IF NOT EXISTS agent_category_assignments_user_idx
  ON agent_category_assignments (user_id);
CREATE INDEX IF NOT EXISTS agent_category_assignments_category_idx
  ON agent_category_assignments (category_id);

-- 3. Extend document_rules for multi-category & agent targeting (backward-compatible)
ALTER TABLE document_rules
  ADD COLUMN IF NOT EXISTS all_carrier_categories BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS all_eligible_agents BOOLEAN NOT NULL DEFAULT TRUE;

-- Allow multiple category-scoped rules for the same document_type
ALTER TABLE document_rules
  DROP CONSTRAINT IF EXISTS document_rules_document_type_unique;
ALTER TABLE document_rules
  DROP CONSTRAINT IF EXISTS document_rules_document_type_key;
DROP INDEX IF EXISTS document_rules_document_type_unique;
DROP INDEX IF EXISTS document_rules_document_type_key;

CREATE INDEX IF NOT EXISTS document_rules_document_type_idx
  ON document_rules (document_type);

-- 4. Rule targeting join tables
CREATE TABLE IF NOT EXISTS document_rule_carrier_categories (
  rule_id INTEGER NOT NULL REFERENCES document_rules(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES carrier_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, category_id)
);

CREATE INDEX IF NOT EXISTS document_rule_carrier_categories_cat_idx
  ON document_rule_carrier_categories (category_id);

CREATE TABLE IF NOT EXISTS document_rule_agent_categories (
  rule_id INTEGER NOT NULL REFERENCES document_rules(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES agent_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, category_id)
);

CREATE INDEX IF NOT EXISTS document_rule_agent_categories_cat_idx
  ON document_rule_agent_categories (category_id);

CREATE TABLE IF NOT EXISTS document_rule_agents (
  rule_id INTEGER NOT NULL REFERENCES document_rules(id) ON DELETE CASCADE,
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, user_id)
);

CREATE INDEX IF NOT EXISTS document_rule_agents_user_idx
  ON document_rule_agents (user_id);

-- 5. Audit history for rule and category changes
CREATE TABLE IF NOT EXISTS rule_audit_logs (
  id SERIAL PRIMARY KEY,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  action VARCHAR(40) NOT NULL,
  actor_id VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS rule_audit_logs_created_idx
  ON rule_audit_logs (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS rule_audit_logs_entity_idx
  ON rule_audit_logs (entity_type, entity_id);

-- 6. Seed existing LOAD_TYPES as default Carrier Categories and backfill assignments
INSERT INTO carrier_categories (name, slug, description, cargo_type, active)
VALUES
  ('OTR', 'otr_load', 'Over-the-road freight carriers', 'otr_load', TRUE),
  ('Dump', 'dump_truck_ticket', 'Dump truck and aggregate haulers', 'dump_truck_ticket', TRUE),
  ('Hotshot', 'hotshot', 'Hotshot and expedited carriers', 'hotshot', TRUE),
  ('Other', 'other', 'Other freight and specialized carriers', 'other', TRUE)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO carrier_category_assignments (client_id, category_id)
SELECT c.id, cc.id
FROM clients c
JOIN carrier_categories cc ON cc.cargo_type = c.cargo_type
WHERE c.cargo_type IS NOT NULL
ON CONFLICT (client_id, category_id) DO NOTHING;

COMMIT;
