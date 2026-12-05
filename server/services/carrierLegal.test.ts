import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { pool } from "../db";
import { applyLegalAction, legalActionSchema, legalDraftSchema, type LegalRecord } from "../../shared/carrier-legal";
import { createLegalReview, updateLegalReview, listLegalReviews, legalHistory, type LegalActor } from "./carrierLegal";
import { registerCarrierLegalRoutes } from "../routes/carrierLegal";

const draft = (extra: Record<string, unknown> = {}) => legalDraftSchema.parse({
  kind: "ucc", type: "ucc1", legalName: "Fictional Legal Carrier", jurisdiction: "CO",
  debtorAddress: "Fictional debtor address", securedParty: "Fictional Secured Party",
  securedPartyAddress: "Fictional creditor address", collateral: "Draft collateral description; not a filed instrument", ...extra,
});
const current: LegalRecord = { ...draft(), id: randomUUID(), version: 1, status: "draft", provenance: "manual",
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), createdBy: "fixture", updatedBy: "fixture" };
test("legal records reject fabricated provider provenance, illegal dates and jurisdiction/type mismatch", () => {
  for (const input of [{ provenance: "verified_external" }, { filedOn: "2026-02-30" }, { jurisdiction: "ZZ" }, { kind: "corporate" }]) assert.throws(() => draft(input));
});
test("approval is explicit, privileged, state-checked and version-checked", () => {
  const action = legalActionSchema.parse({ action: "approve", expectedVersion: 1 });
  assert.throws(() => applyLegalAction(current, action, { id: "employee", manager: false }), /Manager/);
  assert.throws(() => applyLegalAction(current, { ...action, expectedVersion: 2 }, { id: "admin", manager: true }), /changed/);
  const approved = applyLegalAction(current, action, { id: "admin", manager: true });
  assert.equal(approved.status, "approved"); assert.equal(approved.provenance, "manual");
  assert.throws(() => applyLegalAction(approved, legalActionSchema.parse({ action: "save", expectedVersion: 2, record: draft() }), { id: "admin", manager: true }), /not allowed/);
  assert.throws(() => applyLegalAction(current, legalActionSchema.parse({ action: "record_confirmation", expectedVersion: 1 }), { id: "admin", manager: true }), /not allowed/);
});

// The real application's external URLs must never be used for fixture writes.
const isolated = /^postgresql:\/\/incident_test@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL || "") && process.env.NODE_ENV === "test";
let carrierId: number, otherCarrier: number, docId: number, foreignDoc: number, origin = "", server: any;
const admin: LegalActor = { id: `legal-admin-${randomUUID()}`, name: "Fictional Reviewer", privileged: true };
const employee: LegalActor = { id: `legal-staff-${randomUUID()}`, name: "Fictional Preparer", privileged: false };
const other: LegalActor = { id: `legal-other-${randomUUID()}`, name: "Other Fictional Staff", privileged: false };
before(async () => {
  if (!isolated) return;
  for (const actor of [admin, employee, other]) await pool.query("INSERT INTO users(id,email,role) VALUES($1,$2,$3)", [actor.id, `${actor.id}@example.invalid`, actor.privileged ? "admin" : "employee"]);
  carrierId = (await pool.query("INSERT INTO clients(name,status,assigned_processor,reserves) VALUES('Fictional Legal Carrier','active',$1,123.45) RETURNING id", [employee.id])).rows[0].id;
  otherCarrier = (await pool.query("INSERT INTO clients(name,status,assigned_processor) VALUES('Other Fictional Carrier','active',$1) RETURNING id", [other.id])).rows[0].id;
  for (const [id, slot] of [[carrierId, "own"], [otherCarrier, "other"]] as const) {
    const value = (await pool.query("INSERT INTO documents(filename,original_name,mime_type,size,document_type,client_id) VALUES('fixture.pdf','fixture.pdf','application/pdf',100,'other',$1) RETURNING id", [id])).rows[0].id;
    if (slot === "own") docId = value; else foreignDoc = value;
  }
  const app = express(); app.use(express.json());
  registerCarrierLegalRoutes(app, {
    requireAuth(req: any, res, next) { const actor = ({ admin, employee, other } as Record<string, LegalActor>)[String(req.headers["x-fixture-actor"])]; if (!actor) { res.sendStatus(401); return; } req.user = { id: actor.id, name: actor.name, role: actor.privileged ? "admin" : "employee" }; next(); },
    requireCarriers(req, res, next) { if (req.headers["x-fixture-deny"]) { res.sendStatus(403); return; } next(); },
    privileged: req => req.user.role === "admin",
  });
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise<void>(resolve => server.close(resolve)); if (isolated) await pool.end(); });
const dbTest = (name: string, fn: () => Promise<void>) => test(name, { skip: !isolated }, fn);
const request = (path: string, method = "GET", body?: unknown, who = "admin", deny = false) => fetch(`${origin}/api/clients/${carrierId}/legal-reviews${path}`, {
  method, headers: { "Content-Type": "application/json", "x-fixture-actor": who, ...(deny ? { "x-fixture-deny": "1" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
});
dbTest("legal routes require staff/module/record authorization and report unavailable provider honestly", async () => {
  assert.equal((await request("", "GET", undefined, "")).status, 401);
  assert.equal((await request("", "GET", undefined, "admin", true)).status, 403);
  assert.equal((await request("", "GET", undefined, "other")).status, 403);
  const result = await request("/search", "POST", { kind: "ucc" });
  assert.equal(result.status, 503); assert.match((await result.json()).message, /No search was performed/);
  assert.equal((await listLegalReviews(carrierId, admin, "ucc")).total, 0);
});
dbTest("carrier-bound evidence and reviewer attribution cannot be forged", async () => {
  await assert.rejects(createLegalReview(carrierId, admin, draft({ documentIds: [foreignDoc] })), /must belong/);
  assert.equal((await request("", "POST", { record: { ...draft(), provenance: "verified_external", approvedBy: admin.id } })).status, 400);
  const record = await createLegalReview(carrierId, employee, draft());
  const denied = await request(`/${record.id}`, "PATCH", { action: "approve", expectedVersion: 1 }, "employee");
  assert.equal(denied.status, 403);
  const race = await Promise.allSettled([1, 2].map(() => updateLegalReview(carrierId, record.id, employee, { action: "save", expectedVersion: 1, record: draft() })));
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(race.filter(r => r.status === "rejected").length, 1);
});
dbTest("corporate evidence review persists history with manual provenance, not external verification", async () => {
  const record = await createLegalReview(carrierId, admin, draft({ kind: "corporate", type: "corporate_verification",
    documentIds: [docId], sourceUrl: "https://www.sos.state.co.us/", observedOn: "2026-01-01", registrationStatus: "active", goodStanding: "yes", formationState: "CO" }));
  const reviewed = await updateLegalReview(carrierId, record.id, admin, { action: "review", expectedVersion: 1 });
  assert.equal(reviewed.status, "reviewed"); assert.equal(reviewed.provenance, "manual");
  const history = await legalHistory(carrierId, record.id, admin);
  assert.equal(history.total, 2); assert.equal(history.items[0].actorId, admin.id);
  assert.equal((await listLegalReviews(carrierId, admin, "corporate")).items[0].goodStanding, "yes");
  await assert.rejects(updateLegalReview(otherCarrier, record.id, admin, { action: "reject", expectedVersion: 2, note: "wrong carrier" }), /not found/);
});
dbTest("multi-lien monitoring is batched, deduplicated and evidence findings cannot contradict entries", async () => {
  const liens = Array.from({ length: 50 }, (_, index) => ({ debtorName: "Fictional Legal Carrier", securedParty: "Fictional Creditor", filingNumber: `FICTIONAL-LIEN-${index}`, status: "reported active", expiresOn: "2032-01-01" }));
  const input = draft({ type: "ucc_search", finding: "liens_found", documentIds: [docId], sourceUrl: "https://www.sos.state.co.us/", observedOn: "2026-01-01", liens });
  const a = await createLegalReview(carrierId, admin, input);
  const first = await updateLegalReview(carrierId, a.id, admin, { action: "review", expectedVersion: 1 });
  const b = await createLegalReview(carrierId, admin, input);
  const second = await updateLegalReview(carrierId, b.id, admin, { action: "review", expectedVersion: 1 });
  assert.equal(first.reminderIds?.length, 150);
  assert.deepEqual(new Set(first.reminderIds), new Set(second.reminderIds));
  const invalid = await createLegalReview(carrierId, admin, { ...input, finding: "no_liens_found" });
  await assert.rejects(updateLegalReview(carrierId, invalid.id, admin, { action: "review", expectedVersion: 1 }), /Reconcile/);
});
dbTest("filing preparation, approval, external evidence, reminder cancellation and PDF work without provider or financial writes", async () => {
  const initial = await createLegalReview(carrierId, admin, draft());
  let record = await updateLegalReview(carrierId, initial.id, admin, { action: "approve", expectedVersion: 1 });
  record = await updateLegalReview(carrierId, initial.id, admin, { action: "record_submission", expectedVersion: record.version,
    reference: "FICTIONAL-UCC-001", note: "Historical external submission evidence, no actual filing", documentIds: [docId] });
  record = await updateLegalReview(carrierId, initial.id, admin, { action: "record_confirmation", expectedVersion: record.version,
    reference: "FICTIONAL-UCC-001", note: "Fictional filing receipt", filedOn: "2026-01-01", expiresOn: "2031-01-01", documentIds: [docId] });
  assert.equal(record.status, "confirmed_externally"); assert.equal(record.reminderIds?.length, 3);
  await assert.rejects(updateLegalReview(carrierId, initial.id, admin, { action: "record_confirmation", expectedVersion: 3, reference: "duplicate", note: "duplicate" }), /changed/);
  const pdf = await request(`/${initial.id}/packet`);
  assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  const termination = await createLegalReview(carrierId, admin, draft({ type: "ucc3_termination", initialFilingNumber: "FICTIONAL-UCC-001" }));
  let t = await updateLegalReview(carrierId, termination.id, admin, { action: "approve", expectedVersion: 1 });
  t = await updateLegalReview(carrierId, t.id, admin, { action: "record_submission", expectedVersion: t.version, documentIds: [docId], reference: "FICTIONAL-TERM", note: "Fictional submission" });
  await updateLegalReview(carrierId, t.id, admin, { action: "record_confirmation", expectedVersion: t.version, reference: "FICTIONAL-TERM", note: "Fictional termination receipt", filedOn: "2026-01-02" });
  const cancelled = await pool.query("SELECT count(*)::int AS n FROM calendar_events WHERE id=ANY($1::int[]) AND status='cancelled'", [record.reminderIds]);
  assert.equal(cancelled.rows[0].n, 3);
  assert.equal((await legalHistory(carrierId, initial.id, admin)).items[0].record.supersededBy, termination.id);
  assert.equal((await pool.query("SELECT reserves FROM clients WHERE id=$1", [carrierId])).rows[0].reserves, "123.45");
});
