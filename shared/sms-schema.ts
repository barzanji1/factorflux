import { pgTable, text, integer, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";

// SMS persistence is separate from email and financial transactions.
export const smsConsents = pgTable("sms_consents", {
  id: text("id").primaryKey(),
  environment: text("environment").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: integer("entity_id").notNull(),
  contactKey: text("contact_key").notNull(),
  phone: text("phone").notNull(),
  contactName: text("contact_name").notNull(),
  state: text("state").notNull(),
  userId: text("user_id"),
  userRole: text("user_role"),
  consentedAt: timestamp("consented_at", { withTimezone: true }),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  source: text("source"),
  disclosureVersion: text("disclosure_version"),
  evidence: jsonb("evidence").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("sms_consent_binding").on(t.environment, t.entityType, t.entityId, t.contactKey, t.phone), index("sms_consent_phone").on(t.environment, t.phone)]);
export const smsSuppressions = pgTable("sms_suppressions", {
  id: text("id").primaryKey(), environment: text("environment").notNull(),
  phone: text("phone").notNull(), state: text("state").notNull(),
  reason: text("reason").notNull().default("legacy"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("sms_suppression_phone").on(t.environment, t.phone)]);
export const smsMessages = pgTable("sms_messages", {
  id: text("id").primaryKey(), environment: text("environment").notNull(),
  entityType: text("entity_type"), entityId: integer("entity_id"),
  contactKey: text("contact_key"), contactName: text("contact_name"),
  phone: text("phone").notNull(), sender: text("sender").notNull(),
  direction: text("direction").notNull(), body: text("body").notNull(),
  actorId: text("actor_id"), fingerprint: text("fingerprint"),
  idempotencyKey: text("idempotency_key"), providerSid: text("provider_sid"),
  status: text("status").notNull(), template: text("template"),
  payoutId: integer("payout_id"),
  attempts: integer("attempts").default(0).notNull(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  uniqueIndex("sms_message_provider").on(t.environment, t.providerSid),
  uniqueIndex("sms_message_idempotency").on(t.environment, t.actorId, t.idempotencyKey),
  index("sms_message_history").on(t.environment, t.entityType, t.entityId, t.createdAt),
  index("sms_message_queue").on(t.environment, t.status, t.nextAttemptAt),
]);
export const smsEvents = pgTable("sms_events", {
  id: text("id").primaryKey(), environment: text("environment").notNull(),
  messageId: text("message_id"), actorId: text("actor_id"),
  action: text("action").notNull(), data: jsonb("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("sms_event_history").on(t.environment, t.messageId, t.createdAt)]);
