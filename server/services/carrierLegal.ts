import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { applyLegalAction, legalActionSchema, legalDraftSchema, type LegalRecord } from "../../shared/carrier-legal";

export type LegalActor = { id: string; name: string; privileged: boolean };
const eventType = "carrier_legal_review";
const failure = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
const positive = (n: unknown) => { const id = Number(n); if (!Number.isSafeInteger(id) || id < 1) failure(400, "Invalid carrier or document ID"); return id; };
async function carrier(q: Pick<PoolClient, "query">, id: number, actor: LegalActor, lock = false) {
  const result = await q.query(`SELECT id,assigned_processor,onboarding_data,onboarding_profile FROM clients WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [positive(id)]);
  const row = result.rows[0];
  if (!row) return failure(404, "Carrier not found");
  if (!actor.privileged && row.assigned_processor !== actor.id) failure(403, "This carrier is not assigned to you");
  return row;
}
async function evidence(q: Pick<PoolClient, "query">, carrierId: number, ids: number[]) {
  if (!ids.length) return;
  const result = await q.query("SELECT id FROM documents WHERE client_id=$1 AND id=ANY($2::int[])", [carrierId, [...new Set(ids)]]);
  if (result.rowCount !== new Set(ids).size) failure(400, "Every evidence document must belong to this carrier");
}
async function latest(q: Pick<PoolClient, "query">, carrierId: number, caseId: string): Promise<LegalRecord> {
  const result = await q.query(`SELECT payload_json->'record' AS record FROM event_ledger WHERE entity_type='carrier'
    AND entity_id=$1 AND event_type=$2 AND payload_json->>'caseId'=$3 ORDER BY id DESC LIMIT 1`, [carrierId, eventType, caseId]);
  return result.rows[0]?.record ?? failure(404, "Review not found");
}
async function append(q: PoolClient, carrierId: number, actor: LegalActor, record: LegalRecord, action: string, note = "") {
  await q.query(`INSERT INTO event_ledger(entity_type,entity_id,event_type,actor_type,actor_id,payload_json)
    VALUES('carrier',$1,$2,'user',$3,$4::jsonb)`, [carrierId, eventType, actor.id, JSON.stringify({ caseId: record.id, action, actorName: actor.name, note, provenance: "manual", record })]);
}
async function transaction<T>(fn: (q: PoolClient) => Promise<T>) {
  const q = await pool.connect();
  try { await q.query("BEGIN"); const result = await fn(q); await q.query("COMMIT"); return result; }
  catch (error) { await q.query("ROLLBACK"); throw error; } finally { q.release(); }
}
export async function listLegalReviews(carrierId: number, actor: LegalActor, kind: string, page = 1) {
  const row = await carrier(pool, carrierId, actor);
  if (!["ucc", "corporate"].includes(kind)) failure(400, "Select UCC or corporate reviews");
  const values = [carrierId, eventType, kind];
  const base = `FROM (SELECT DISTINCT ON (payload_json->>'caseId') id,payload_json,created_at FROM event_ledger
    WHERE entity_type='carrier' AND entity_id=$1 AND event_type=$2 AND payload_json->'record'->>'kind'=$3
    ORDER BY payload_json->>'caseId',id DESC) current_cases`;
  const count = await pool.query(`SELECT count(*)::int AS total ${base}`, values);
  const result = await pool.query(`SELECT payload_json->'record' AS record ${base} ORDER BY id DESC LIMIT 15 OFFSET $4`, [...values, (page - 1) * 15]);
  const legacy = { ...row.onboarding_data, ...row.onboarding_profile };
  return { items: result.rows.map(r => r.record), total: count.rows[0].total, page, pageSize: 15, canApprove: actor.privileged,
    provider: { searchAvailable: false, filingAvailable: false, directoryUrl: `https://www.nass.org/business-services/${kind === "ucc" ? "ucc-filings" : "corporate-registration"}`, message: "No external search or filing provider is connected. Manual evidence is not independently verified. External portals may charge fees; obtain approval before paid services." },
    legacy: Object.fromEntries(Object.entries(legacy).filter(([key]) => /^(ucc|corp)/i.test(key) && typeof legacy[key] === "string")) };
}
export async function createLegalReview(carrierId: number, actor: LegalActor, input: unknown) {
  const draft = legalDraftSchema.parse(input);
  return transaction(async q => {
    await carrier(q, carrierId, actor, true);
    if (!actor.privileged && draft.documentIds.length) failure(403, "Evidence documents are restricted to managers and administrators");
    await evidence(q, carrierId, draft.documentIds);
    const now = new Date().toISOString();
    const record: LegalRecord = { ...draft, id: randomUUID(), version: 1, status: "draft", provenance: "manual", createdAt: now, updatedAt: now, createdBy: actor.id, updatedBy: actor.id };
    await append(q, carrierId, actor, record, "created");
    return record;
  });
}
async function reminders(q: PoolClient, carrierId: number, actor: LegalActor, record: LegalRecord) {
  // Reuse the calendar's existing persistent reminder delivery; no new timer,
  // notification provider, automatic legal action, or production migration.
  const expiries = record.status === "reviewed" && record.type === "ucc_search"
    ? record.liens.map(l => ({ date: l.expiresOn, label: l.filingNumber || l.securedParty }))
    : record.status === "confirmed_externally" && record.type !== "ucc3_termination" ? [{ date: record.expiresOn, label: record.filingNumber }] : [];
  const planned = new Map<string, { title: string; description: string; start_at: string; end_at: string }>();
  const immediate = Math.ceil((Date.now() + 16 * 60000) / 60000) * 60000;
  for (const expiry of expiries.filter(e => e.date)) {
    // One immediate planning alert for already-due thresholds, not a burst.
    for (const days of [90, 30, 0]) {
      const threshold = new Date(`${expiry.date}T12:00:00Z`).getTime() - days * 86400000;
      const due = Math.max(threshold, immediate);
      const key = createHash("sha256").update(JSON.stringify([record.jurisdiction, expiry.label, expiry.date, threshold <= immediate ? "overdue" : days])).digest("hex");
      planned.set(key, {
        title: `UCC expiration review: ${expiry.label || record.legalName}`.slice(0, 240),
        description: `Staff-entered evidence, not independently verified. Actual recorded expiration: ${expiry.date}. Review legal deadlines and continuation eligibility with authorized staff. Carrier: /clients/${carrierId}; review ${record.id} [carrier-legal:${key}]`,
        start_at: new Date(due).toISOString(), end_at: new Date(due + 3600000).toISOString(),
      });
    }
  }
  if (!planned.size) return [];
  const existing = await q.query("SELECT id,description FROM calendar_events WHERE carrier_id=$1 AND description LIKE '%[carrier-legal:%'", [carrierId]);
  const ids: number[] = [];
  for (const row of existing.rows) {
    const key = String(row.description).match(/\[carrier-legal:([a-f0-9]{64})\]/)?.[1];
    if (key && planned.delete(key)) ids.push(row.id);
  }
  // Batch writes keep a 50-lien evidence review from holding the carrier lock
  // across 150 separate network round trips.
  if (planned.size) {
    const inserted = await q.query(`INSERT INTO calendar_events(title,description,event_type,status,start_at,end_at,all_day,recurrence,created_by,user_id,assigned_to,carrier_id,client_id)
      SELECT x.title,x.description,'deadline','scheduled',x.start_at::timestamptz,x.end_at::timestamptz,false,'none',$2,$2,$2,$3,$3
      FROM jsonb_to_recordset($1::jsonb) AS x(title text,description text,start_at text,end_at text) RETURNING id`, [JSON.stringify([...planned.values()]), actor.id, carrierId]);
    ids.push(...inserted.rows.map(r => r.id));
  }
  return ids;
}
export async function updateLegalReview(carrierId: number, caseId: string, actor: LegalActor, input: unknown) {
  const action = legalActionSchema.parse(input);
  return transaction(async q => {
    await carrier(q, carrierId, actor, true);
    const current = await latest(q, carrierId, caseId);
    if (!actor.privileged && (current.documentIds.length || action.record?.documentIds.length || action.documentIds?.length)) failure(403, "Evidence documents are restricted to managers and administrators");
    let record = applyLegalAction(current, action, { id: actor.id, manager: actor.privileged });
    await evidence(q, carrierId, record.documentIds);
    if (["review", "record_confirmation"].includes(action.action)) record.reminderIds = await reminders(q, carrierId, actor, record);
    if (record.status === "confirmed_externally" && ["ucc3_termination", "ucc3_continuation"].includes(record.type)) {
      const candidates = await q.query(`SELECT DISTINCT ON (payload_json->>'caseId') payload_json->'record' AS record
        FROM event_ledger WHERE entity_type='carrier' AND entity_id=$1 AND event_type=$2 ORDER BY payload_json->>'caseId',id DESC`, [carrierId, eventType]);
      const originals: LegalRecord[] = candidates.rows.map(r => r.record).filter(r => r.id !== record.id && !r.supersededBy && r.status === "confirmed_externally" && r.jurisdiction === record.jurisdiction && r.filingNumber === record.initialFilingNumber);
      if (originals.length > 1) failure(409, "Original filing reference is ambiguous; resolve the duplicate filing records first");
      for (const original of originals) {
        if (original.reminderIds?.length) await q.query("UPDATE calendar_events SET status='cancelled',updated_at=now() WHERE id=ANY($1::int[]) AND carrier_id=$2", [original.reminderIds, carrierId]);
        await append(q, carrierId, actor, { ...original, supersededBy: record.id, version: original.version + 1, updatedAt: record.updatedAt, updatedBy: actor.id }, "superseded", `Superseded by ${record.type} review ${record.id}; original evidence retained.`);
      }
    }
    await append(q, carrierId, actor, record, action.action, action.note);
    return record;
  });
}
export async function legalHistory(carrierId: number, caseId: string, actor: LegalActor, page = 1) {
  await carrier(pool, carrierId, actor);
  await latest(pool, carrierId, caseId);
  const where = "FROM event_ledger WHERE entity_type='carrier' AND entity_id=$1 AND event_type=$2 AND payload_json->>'caseId'=$3";
  const values = [carrierId, eventType, caseId];
  const total = await pool.query(`SELECT count(*)::int AS total ${where}`, values);
  const rows = await pool.query(`SELECT id,actor_id AS "actorId",created_at AS "createdAt",payload_json ${where} ORDER BY id DESC LIMIT 15 OFFSET $4`, [...values, (page - 1) * 15]);
  return { items: rows.rows.map(r => ({ id: r.id, actorId: r.actorId, createdAt: r.createdAt, ...r.payload_json })), total: total.rows[0].total, page, pageSize: 15 };
}
export async function legalPacketRecord(carrierId: number, caseId: string, actor: LegalActor) {
  await carrier(pool, carrierId, actor);
  return latest(pool, carrierId, caseId);
}
