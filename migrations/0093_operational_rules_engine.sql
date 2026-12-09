-- 0093_operational_rules_engine.sql
-- Explicit, additive, idempotent migration for the Operational Rules Engine
-- and Broker Categories subsystems.
-- Preserves all existing carrier_categories, clients, brokers, users, and user_permissions rows.
-- Replaces request-time DDL with version-controlled schema management.

BEGIN;

-- 1. Broker Categories (independent from Carrier Categories)
CREATE TABLE IF NOT EXISTS broker_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS broker_category_assignments (
  id SERIAL PRIMARY KEY,
  broker_id INTEGER NOT NULL REFERENCES brokers(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES broker_categories(id) ON DELETE CASCADE,
  assigned_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS broker_category_assignments_broker_cat_unique
  ON broker_category_assignments (broker_id, category_id);
CREATE INDEX IF NOT EXISTS broker_category_assignments_broker_idx
  ON broker_category_assignments (broker_id);
CREATE INDEX IF NOT EXISTS broker_category_assignments_category_idx
  ON broker_category_assignments (category_id);

-- 2. Operational Rules Engine core table
CREATE TABLE IF NOT EXISTS operational_rules (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  responsibility_type VARCHAR(32) NOT NULL DEFAULT 'primary_owner',
  portfolio_scope VARCHAR(32) NOT NULL DEFAULT 'all',
  all_carrier_categories BOOLEAN NOT NULL DEFAULT TRUE,
  carrier_category_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  all_broker_categories BOOLEAN NOT NULL DEFAULT TRUE,
  broker_category_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  requires_management_approval BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER NOT NULL DEFAULT 100,
  created_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  updated_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE operational_rules
  ADD COLUMN IF NOT EXISTS all_broker_categories BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS broker_category_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS operational_rules_active_priority_idx
  ON operational_rules (active, priority, id);

-- 3. Operational Rule targeting join tables
CREATE TABLE IF NOT EXISTS operational_rule_agents (
  id SERIAL PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES operational_rules(id) ON DELETE CASCADE,
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS operational_rule_agents_pk
  ON operational_rule_agents (rule_id, user_id);
CREATE INDEX IF NOT EXISTS operational_rule_agents_user_idx
  ON operational_rule_agents (user_id);

CREATE TABLE IF NOT EXISTS operational_rule_agent_categories (
  id SERIAL PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES operational_rules(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES agent_categories(id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS operational_rule_agent_categories_pk
  ON operational_rule_agent_categories (rule_id, category_id);
CREATE INDEX IF NOT EXISTS operational_rule_agent_categories_cat_idx
  ON operational_rule_agent_categories (category_id);

-- 4. Operational Rule access-point authorization mappings
CREATE TABLE IF NOT EXISTS operational_rule_access_points (
  id SERIAL PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES operational_rules(id) ON DELETE CASCADE,
  access_point_key VARCHAR(64) NOT NULL,
  authorization_levels JSONB NOT NULL DEFAULT '["view"]'::jsonb,
  grants_access BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS operational_rule_access_points_pk
  ON operational_rule_access_points (rule_id, access_point_key);
CREATE INDEX IF NOT EXISTS operational_rule_access_points_key_idx
  ON operational_rule_access_points (access_point_key);

COMMIT;
