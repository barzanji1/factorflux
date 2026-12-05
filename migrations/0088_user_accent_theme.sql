-- Staff-only visual preference; additive, no financial/auth changes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS accent_theme varchar NOT NULL DEFAULT 'arctic-teal';
