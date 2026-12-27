import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import bcrypt from "bcryptjs";
import PDFDocument from "pdfkit";
import { pool } from "../db";
import { createClientAuth, consumeClientRegistrationAttempt } from "./clientApiAuth";
import { registerClientApiRoutes } from "../routes/clientApi";
import { changeClientFundingStep, clientFundingProgress, linkedInvoiceId } from "./clientFunding";
import { compressDocument } from "./documentCompression";
import sharp from "sharp";
import { deliverClientPush } from "./clientPush";
import { deleteFromS3Strict } from "./s3Service";
import { runInvoicePreflight } from "./invoicePreflight";
import { authenticateCurrentUser, requirePermission, requireAnyPermission } from "../middleware/requirePermission";

test("Client API: verified contact binding, JWT isolation, intake, real S3 document, funding gates, notes and mocked FCM", { timeout: 120000 }, async () => {
  const connection = await pool.connect(); await connection.query("BEGIN");
  let depth = 0;
  const query = async (config: any, values?: any[]) => {
    const text = typeof config === "string" ? config : config.text;
    if (text.toLowerCase() === "begin") return connection.query(`SAVEPOINT client_api_test_${++depth}`);
    if (text.toLowerCase() === "commit") return connection.query(`RELEASE SAVEPOINT client_api_test_${depth--}`);
    if (text.toLowerCase() === "rollback") {
      await connection.query(`ROLLBACK TO SAVEPOINT client_api_test_${depth}`);
      return connection.query(`RELEASE SAVEPOINT client_api_test_${depth--}`);
    }
    return connection.query(config, values);
  };
  const connectMock = mock.method(pool, "connect", async () => ({ query, release() {} }));
  const queryMock = mock.method(pool, "query", query);
  const suffix = randomUUID().slice(0, 9), password = `Client-${randomUUID()}`, admin = `client-test-admin-${suffix}`, employee = `client-test-agent-${suffix}`;
  const emailA = `client-a-${suffix}@example.test`, emailB = `client-b-${suffix}@example.test`;
  const verification = new Map<string, string>(), objectKeys: string[] = [];
  const auth = createClientAuth(async (email, token) => { verification.set(email, token); return true; });
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    for (const [id, role] of [[admin, "admin"], [employee, "employee"]]) await query(
      "INSERT INTO users(id,email,first_name,role,is_test_account) VALUES($1,$2,'Fictional Client API Tester',$3,true)", [id, `${id}@example.test`, role]);
    const carrierA = (await query("INSERT INTO clients(name,email,mc_number) VALUES($1,$2,'991234501') RETURNING id", [`Fictional API Carrier A ${suffix}`, emailA])).rows[0].id;
    await query("UPDATE clients SET cargo_type='otr_load' WHERE id=$1", [carrierA]);
    const carrierB = (await query("INSERT INTO clients(name,email,mc_number) VALUES($1,$2,'991234502') RETURNING id", [`Fictional API Carrier B ${suffix}`, emailB])).rows[0].id;
    const carrierC = (await query("INSERT INTO clients(name,email,mc_number) VALUES($1,$2,'991234503') RETURNING id", [`Fictional API Carrier C ${suffix}`, `original-${suffix}@example.test`])).rows[0].id;
    const register = (email: string, mcNumber = "991234501") => auth.register({ companyName: "Fictional Client API", contactName: "Fictional Contact", email, phone: "5550101111", mcNumber, password });
    const a = await register(emailA, "991234502"); // Public MC B must never grant B access.
    await assert.rejects(auth.login({ email: emailA, password }), /Verify/);
    const aVerification = verification.get(emailA)!;
    assert.equal((await auth.verify(aVerification)).status, "active");
    assert.equal((await query("SELECT carrier_id FROM carrier_portal_users WHERE id=$1", [a.id])).rows[0].carrier_id, carrierA);
    await assert.rejects(auth.verify(aVerification), /expired or already used/);
    const b = await register(emailB, "991234502"); await auth.verify(verification.get(emailB));
    const pendingEmail = `new-${suffix}@example.test`, pending = await register(pendingEmail);
    assert.equal((await auth.verify(verification.get(pendingEmail))).status, "pending");
    await assert.rejects(auth.login({ email: pendingEmail, password }), /pending admin approval/);
    await query("UPDATE carrier_portal_users SET carrier_id=$2,status='active',reviewed_by=$3,reviewed_at=now() WHERE id=$1", [pending.id, carrierC, employee]);
    await assert.rejects(auth.login({ email: pendingEmail, password }), /pending admin approval/, "An employee's legacy approval must not grant new client JWT access");
    await auth.resend({ email: pendingEmail, password });
    assert.equal((await auth.verify(verification.get(pendingEmail))).status, "pending");
    assert.equal((await query("SELECT status FROM carrier_portal_users WHERE id=$1", [pending.id])).rows[0].status, "active",
      "New client verification must not disable an existing legacy portal account");
    await assert.rejects(auth.login({ email: pendingEmail, password }), /pending admin approval/);
    await query("UPDATE carrier_portal_users SET reviewed_by=$2 WHERE id=$1", [pending.id, admin]);
    assert.equal((await auth.login({ email: pendingEmail, password })).client.carrierId, carrierC);
    await assert.rejects(register(emailA.toUpperCase()), /already exists/);
    const tokenA = (await auth.login({ email: emailA.toUpperCase(), password })).token;
    const tokenB = (await auth.login({ email: emailB, password })).token;
    const claims = JSON.parse(Buffer.from(tokenA.split(".")[1], "base64url").toString());
    assert.equal(claims.aud, "tpf-client-api"); assert.equal(claims.exp - claims.iat, 3600);

    const broker = (await query("INSERT INTO brokers(name,contact_person,email,phone) VALUES($1,'Fixture Contact',$2,'5550101111') RETURNING id",
      [`Fictional API Broker ${suffix}`, `broker-${suffix}@example.test`])).rows[0].id;
    const branch = (await query("INSERT INTO broker_branches(broker_id,branch_name) VALUES($1,'Fictional Branch') RETURNING id", [broker])).rows[0].id;
    const bank = (await query(`INSERT INTO client_vault(client_id,data_type,label,encrypted_data)
      VALUES($1,'bank_account','Fictional Bank','fixture-never-decrypted') RETURNING id`, [carrierA])).rows[0].id;
    const app = express(); app.use(express.json()); app.use(express.urlencoded({ extended: false }));
    app.use((req: any, _res, next) => { req.session = req.get("x-fixture-staff") ? { user: { id: req.get("x-fixture-staff") } } : {}; next(); });
    const deps: Parameters<typeof registerClientApiRoutes>[1] = {
      requireAuth: authenticateCurrentUser, requireSubmissionAccess: requirePermission("portal_submissions"),
      requireInvoiceRead: requireAnyPermission(["invoices", "factoring"]),
      canAccessInvoice: async (req, id) => req.user.role === "admin" || !!(await query("SELECT id FROM invoices WHERE id=$1 AND submitted_by=$2", [id, req.user.id])).rowCount,
      preflight: runInvoicePreflight, nearAlerts: async () => [],
      decide: (alerts, acknowledgements, _user, override) => {
        assert.equal(override, false);
        const accepted = !alerts.some(alert => alert.severity === "block" || alert.severity === "ack" && !acknowledgements.some((ack: any) => ack.code === alert.code));
        return { accepted, acknowledgements };
      },
    };
    registerClientApiRoutes(app, deps, auth);
    server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const client = (path: string, token = tokenA, method = "GET", body?: any) => fetch(base + path, {
      method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const staff = (path: string, method = "GET", body?: any, id = admin) => fetch(base + path, { method,
      headers: { "x-fixture-staff": id, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal((await client("/api/client/dashboard", "")).status, 401);
    assert.equal((await fetch(base + "/api/client/dashboard", { headers: { "x-fixture-staff": admin } })).status, 401);
    assert.equal((await client("/api/client/dashboard", tokenA.slice(0, -3) + "bad")).status, 401);
    assert.equal((await client("/api/internal/submissions/1/step", tokenA, "PUT", {})).status, 401);
    const profile = await (await client("/api/client/profile")).json();
    assert.equal(profile.id, a.id);
    assert.equal(profile.carrierId, carrierA);
    assert.ok(!JSON.stringify(profile).includes("password"));
    assert.ok(!JSON.stringify(profile).includes("encrypted"));
    assert.equal((await client("/api/client/profile", "")).status, 401);
    const nativePreflight = await fetch(base + "/api/client/notifications", { method: "OPTIONS",
      headers: { Origin: "capacitor://localhost", "Access-Control-Request-Headers": "authorization" } });
    assert.equal(nativePreflight.status, 204);
    assert.equal(nativePreflight.headers.get("access-control-allow-origin"), "capacitor://localhost");
    const foreignOrigin = await client("/api/client/profile");
    assert.equal(foreignOrigin.headers.get("access-control-allow-credentials"), null);

    await query('SAVEPOINT carrier_reports');
    const report = '/api/client/reports?kind=';
    assert.equal((await client(report+'aging', '')).status,401);
    assert.equal((await staff(report+'payments')).status,401);
    assert.equal((await client(report+'aging&carrierId='+carrierB)).status,400);
    assert.equal((await client(report+'aging&expected=other')).status,409);
    assert.equal((await client(report+'aging&sort=constructor')).status,400);
    assert.equal((await client(report+'aging&from=2026-12-03&to=2026-12-01')).status,400);
    const dayOffsets = [-1,0,1,30,31,60,61,90,91,null,5,5,5,5,5,5,5];
    const fixtureIds: number[]=[];
    for (const [n,offset] of dayOffsets.entries()) {
      const row=await query(`INSERT INTO invoices(invoice_number,carrier_invoice_number,client_id,load_id,amount,status,invoice_date,due_date,broker_confirmation_status)
        VALUES($1,$2,$3,NULL,100,$4,'2026-12-01',(now() AT TIME ZONE 'America/Denver')::date-$5::int,$6) RETURNING id`,
        [`RPT-${suffix}-${n}`,n===0?'=unsafe,cell':null,carrierA,n===1?'approved':'submitted',offset,n===2?'disputed':'pending']);
      fixtureIds.push(row.rows[0].id);
    }
    const aging=await (await client(report+'aging')).json();
    assert.equal(aging.total,17); assert.equal(aging.rows.length,15);
    assert.deepEqual(Object.fromEntries(aging.groups.map((g:any)=>[g.band,g.count])),{'Current':2,'1–30':9,'31–60':2,'61–90':2,'90+':1,'Missing due date':1});
    assert.equal(Number(aging.totals[0].overdue),1400);
    assert.equal((await (await client(report+'aging&page=2')).json()).rows.length,2);
    assert.equal((await (await client(report+'aging&band=90%2B')).json()).total,1);
    assert.equal((await (await client(report+'aging&from=2026-12-02')).json()).total,0);
    assert.equal((await (await client(report+'aging',tokenB)).json()).total,0);
    const csv=await (await client(report+'outstanding&format=csv&page=2')).text();
    assert.equal(csv.trim().split('\r\n').length,18); assert.ok(csv.includes("'=unsafe,cell"));
    assert.ok(!(await (await client(report+'outstanding&format=csv',tokenB)).text()).includes(suffix));
    const exportPdf=await client(report+'aging&format=pdf');assert.equal(exportPdf.headers.get('content-type'),'application/pdf');
    assert.equal(Buffer.from(await exportPdf.arrayBuffer()).subarray(0,4).toString(),'%PDF');
    const cash=(await query(`INSERT INTO cash_applications(payment_reference,payor_name,payment_date,total_received,status)
      VALUES($1,'Fictional','2026-12-01',35,'fully_applied') RETURNING id`,[suffix])).rows[0].id;
    await query(`INSERT INTO payment_application_lines(cash_application_id,invoice_id,invoice_number,invoice_amount,applied_amount,variance_type,variance)
      VALUES($1,$2,'Example',100,15,'short_pay',-85),($1,$2,'Example',100,20,'write_off',-5)`,[cash,fixtureIds[2]]);
    const open=await (await client(report+'outstanding&sort=balance&direction=asc')).json();
    assert.equal(Number(open.rows[0].balance),60);assert.equal(open.rows[0].status,'Disputed');
    assert.equal(Number(open.totals[0].balance),1660);
    const payments=await (await client(report+'payments')).json();
    assert.equal(payments.total,2);assert.equal(Number(payments.totals[0].collected),35);
    assert.equal((await (await client(report+'payments',tokenB)).json()).total,0);
    assert.equal((await (await client(report+'outstanding&q='+encodeURIComponent(`RPT-${suffix}-16`))).json()).total,1);
    assert.equal((await (await client(report+'outstanding&q=missing-identifier')).json()).total,0);
    await query(`UPDATE invoices SET status='paid' WHERE id=$1`,[fixtureIds[2]]);
    assert.equal((await (await client(report+'outstanding')).json()).total,16);
    assert.equal((await (await client(report+'payments')).json()).total,2);
    await query('ROLLBACK TO SAVEPOINT carrier_reports');

    const category = async (table: string, slug: string, cargo?: string) => {
      const found = (await query(`SELECT id FROM ${table} WHERE slug=$1`, [slug])).rows[0];
      if (found) return found.id;
      return (await query(cargo ? `INSERT INTO ${table}(name,slug,cargo_type) VALUES($1,$1,$2) RETURNING id` : `INSERT INTO ${table}(name,slug) VALUES($1,$1) RETURNING id`,
        cargo ? [slug, cargo] : [slug])).rows[0].id;
    };
    const otr = await category("broker_categories", "otr"), dumpCategory = await category("broker_categories", "dump");
    await query("INSERT INTO broker_category_assignments(broker_id,category_id) VALUES($1,$2)", [broker, otr]);
    const dumpBroker = (await query("INSERT INTO brokers(name,contact_person,email,phone) VALUES($1,'Fixture Contact',$2,'5550101111') RETURNING id",
      [`Fictional API Dump Broker ${suffix}`, `dump-${suffix}@example.test`])).rows[0].id;
    await query("INSERT INTO broker_category_assignments(broker_id,category_id) VALUES($1,$2)", [dumpBroker, dumpCategory]);
    const pdfFile = async () => {
      const doc = new PDFDocument(); const parts: Buffer[] = [];
      const done = new Promise<Buffer>(resolve => { doc.on("data", c => parts.push(c)); doc.on("end", () => resolve(Buffer.concat(parts))); });
      doc.text("Fictional client API test. No customer information."); doc.end();
      return done;
    };
    const file = await pdfFile();
    const submit = (body: any, types = ["rate_confirmation", "bol"], token = tokenA, at = base) => {
      const data = new FormData();
      for (const [key, value] of Object.entries(body)) data.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
      types.forEach((_, i) => data.append("documents", new Blob([new Uint8Array(file)], { type: "application/pdf" }), `fictional-${i}.pdf`));
      data.append("documentTypes", JSON.stringify(types));
      return fetch(at + "/api/client/submissions", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: data });
    };
    const submissionBody: any = { loadNumber: `LOAD-${suffix}`, loadType: "otr_load", brokerId: broker, branchId: branch, lumper: "no",
      bankAccountId: bank, amount: "1000.00", paymentType: "ACH", invoiceDate: "2026-11-19", acknowledged: "true" };
    const options = await (await client("/api/client/submission-options")).json();
    assert.deepEqual(options.loadTypes, ["otr_load"]);
    const found = await (await client(`/api/client/brokers?loadType=otr_load&search=${suffix}`)).json();
    assert.deepEqual(found.items.map((b: any) => b.id), [broker], "Only brokers in the load type's category are searchable");
    assert.deepEqual(Object.keys(found.items[0]).sort(), ["id", "name"]);
    assert.equal((await client("/api/client/brokers?loadType=dump_truck_ticket")).status, 403);
    assert.equal((await submit({ ...submissionBody, loadType: "dump_truck_ticket", brokerId: dumpBroker, billingMethod: "hourly", hoursWorked: "1", hourlyRate: "1" })).status, 403);
    assert.equal((await submit({ ...submissionBody, brokerId: dumpBroker })).status, 400);
    const { acknowledged: _ack, ...unacknowledged } = submissionBody;
    assert.equal((await submit(unacknowledged)).status, 400);
    assert.equal((await submit(submissionBody, ["rate_confirmation"])).status, 400);
    // Requests exactly as previously released app builds send them. A second router
    // instance keeps them out of the main flow's per-minute upload allowance.
    const oldApp = express(); registerClientApiRoutes(oldApp, deps, auth);
    const oldServer = oldApp.listen(0, "127.0.0.1"); await new Promise<void>(resolve => oldServer.once("listening", resolve));
    const oldBase = `http://127.0.0.1:${(oldServer.address() as { port: number }).port}`;
    const oldGet = (path: string) => fetch(oldBase + path, { headers: { authorization: `Bearer ${tokenA}` } });
    const oldSubmit = (body: any) => submit(body, undefined, undefined, oldBase);
    const oldSearch = await (await oldGet(`/api/client/brokers?search=${suffix}&page=1`)).json();
    assert.deepEqual(oldSearch.items.map((b: any) => b.id), [broker], "An older app sees only brokers its company may use");
    const oldBody = { invoiceDate: "2026-11-19", invoiceNumber: `OLD-${suffix}`, loadNumber: `PRIOR-${suffix}`, loadType: "otr_load", code: "BRK", lumper: "no",
      driverName: "Old Driver", bankAccountId: bank, amount: "250.00", paymentType: "ACH", instructionsSubject: "", instructionsDetails: "", brokerId: broker, branchId: branch, acknowledgements: [] as any[] };
    assert.equal((await oldSubmit({ ...oldBody, brokerId: dumpBroker })).status, 400, "Broker eligibility still applies");
    assert.equal((await oldSubmit({ ...oldBody, loadType: "dump_truck_ticket" })).status, 403, "Load-type authorization still applies");
    process.env.CARRIER_LEGACY_CLIENTS = "off";
    assert.equal((await oldSubmit(oldBody)).status, 400);
    assert.equal((await oldGet("/api/client/brokers")).status, 400);
    delete process.env.CARRIER_LEGACY_CLIENTS;
    let oldSent = await oldSubmit(oldBody), oldPayload = await oldSent.json();
    if (oldSent.status === 409 && oldPayload.details?.alerts) {
      oldBody.acknowledgements = oldPayload.details.alerts.filter((a: any) => a.severity === "ack").map((a: any) => ({ code: a.code }));
      oldSent = await oldSubmit(oldBody); oldPayload = await oldSent.json();
    }
    assert.equal(oldSent.status, 201, JSON.stringify(oldPayload));
    assert.equal(oldPayload.invoiceNumber, `OLD-${suffix}`);
    assert.equal((await query("SELECT 1 FROM carrier_submission_alert_acks WHERE submission_id=$1 AND alert_code='SUBMISSION_ACKNOWLEDGMENT'", [oldPayload.id])).rows.length, 0);
    objectKeys.push(...(await query("SELECT s3_key FROM carrier_submission_documents WHERE submission_id=$1", [oldPayload.id])).rows.map(r => r.s3_key));
    oldServer.close();
    let created = await submit(submissionBody), payload = await created.json();
    if (created.status === 409 && payload.details?.alerts) {
      submissionBody.acknowledgements = payload.details.alerts.filter((a: any) => a.severity === "ack").map((a: any) => ({ code: a.code, reason: "Fictional isolated integration test acknowledgement" }));
      created = await submit(submissionBody); payload = await created.json();
    }
    assert.equal(created.status, 201, JSON.stringify(payload));
    assert.equal(payload.invoiceDate, "2026-11-19");
    assert.equal((await submit({ ...submissionBody, invoiceDate: "2026-02-30" })).status, 400);
    const submissionId = payload.id;
    assert.equal(payload.driverName, null); assert.equal(payload.code, null); assert.equal(payload.invoiceNumber, null); assert.equal(payload.branchId, branch); assert.equal(payload.bankAccountId, bank);
    assert.equal(payload.fundingStatus, "received"); assert.ok(payload.step1ReceivedAt);
    assert.equal((await submit(submissionBody)).status, 409);
    const consent = (await query("SELECT reason FROM carrier_submission_alert_acks WHERE submission_id=$1 AND alert_code='SUBMISSION_ACKNOWLEDGMENT'", [submissionId])).rows;
    assert.match(consent[0].reason, /^I acknowledge that I have reviewed/);
    assert.equal((await (await client(`/api/client/submissions?search=${submissionBody.loadNumber.toLowerCase()}`)).json()).total, 1);
    assert.equal((await (await client("/api/client/submissions?search=%25")).json()).total, 0);
    assert.equal((await (await client(`/api/client/submissions?search=${submissionBody.loadNumber}`, tokenB)).json()).total, 0);

    // Dump carrier, classified only through its carrier category: server-calculated ticket billing.
    assert.deepEqual((await (await client("/api/client/submission-options", tokenB)).json()).loadTypes, []);
    await query("INSERT INTO carrier_category_assignments(client_id,category_id) VALUES($1,$2)", [carrierB, await category("carrier_categories", "dump_truck_ticket", "dump_truck_ticket")]);
    assert.deepEqual((await (await client("/api/client/submission-options", tokenB)).json()).loadTypes, ["dump_truck_ticket"]);
    const bankB = (await query(`INSERT INTO client_vault(client_id,data_type,label,encrypted_data)
      VALUES($1,'bank_account','Fictional Bank B','fixture-never-decrypted') RETURNING id`, [carrierB])).rows[0].id;
    const ticket = { loadNumber: `DUMP-${suffix}`, loadType: "dump_truck_ticket", brokerId: dumpBroker, lumper: "no", bankAccountId: bankB,
      paymentType: "ACH", acknowledged: "true", billingMethod: "hourly", hoursWorked: "8.25", hourlyRate: "100", fuelSurchargePercent: "10" };
    assert.equal((await submit(ticket, [], tokenB)).status, 400, "A dump load needs a ticket or supporting document");
    assert.equal((await submit({ ...ticket, hoursWorked: "8.1" }, ["other"], tokenB)).status, 400);
    assert.equal((await submit({ ...ticket, brokerId: broker }, ["other"], tokenB)).status, 400);
    let dumpResponse = await submit(ticket, ["other"], tokenB), dumpLoad = await dumpResponse.json();
    if (dumpResponse.status === 409 && dumpLoad.details?.alerts) {
      dumpResponse = await submit({ ...ticket, acknowledgements: dumpLoad.details.alerts.filter((a: any) => a.severity === "ack").map((a: any) => ({ code: a.code })) }, ["other"], tokenB);
      dumpLoad = await dumpResponse.json();
    }
    assert.equal(dumpResponse.status, 201, JSON.stringify(dumpLoad));
    assert.equal(dumpLoad.amount, "907.50"); assert.equal(dumpLoad.billingMethod, "hourly");
    assert.equal(dumpLoad.branchId, null, "Brokers without branches do not require one");
    objectKeys.push(...(await query("SELECT s3_key FROM carrier_submission_documents WHERE submission_id=$1", [dumpLoad.id])).rows.map(r => r.s3_key));
    // Take a Photo arrives as an image and is stored as a PDF; a picked image stays an image.
    const photo = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#336699" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const attach = (marks: string, name: string) => {
      const data = new FormData();
      data.append("documents", new Blob([new Uint8Array(photo)], { type: "image/jpeg" }), name);
      data.append("documentTypes", JSON.stringify(["other"]));
      data.append("photoDocuments", marks);
      return fetch(`${base}/api/client/submissions/${dumpLoad.id}/documents`, { method: "POST", headers: { authorization: `Bearer ${tokenB}` }, body: data });
    };
    const converted = await attach("[0]", "camera-1.jpg"), convertedBody = await converted.json();
    assert.equal(converted.status, 201, JSON.stringify(convertedBody));
    assert.equal(convertedBody.items[0].mimeType, "application/pdf");
    assert.equal(convertedBody.items[0].originalName, "camera-1.pdf");
    const signed = await (await client(`/api/client/submissions/${dumpLoad.id}/documents/${convertedBody.items[0].id}/download`, tokenB)).json();
    const stored = Buffer.from(await (await fetch(signed.url)).arrayBuffer());
    assert.equal(stored.subarray(0, 5).toString(), "%PDF-");
    assert.match(stored.toString("latin1"), /\/MediaBox \[0 0 612 459\]/, "EXIF rotation is applied to the page");
    assert.ok((await compressDocument(stored, "application/pdf", 1)).buffer.subarray(0, 5).toString() === "%PDF-");
    const picked = await (await attach("[]", "picked.jpg")).json();
    assert.equal(picked.items[0].mimeType, "image/jpeg"); assert.equal(picked.items[0].originalName, "picked.jpg");
    assert.equal((await attach("[1]", "camera-2.jpg")).status, 400);
    objectKeys.push(...(await query("SELECT s3_key FROM carrier_submission_documents WHERE submission_id=$1", [dumpLoad.id])).rows.map(r => r.s3_key));
    const frequent = await (await client("/api/client/brokers?loadType=dump_truck_ticket", tokenB)).json();
    assert.deepEqual(frequent.frequent.map((b: any) => b.id), [dumpBroker]);
    assert.equal((await client(`/api/client/submissions/${submissionId}`, tokenB)).status, 404);
    for (const tail of ["documents", "notes"]) assert.equal((await client(`/api/client/submissions/${submissionId}/${tail}`, tokenB)).status, 404);
    assert.equal((await client(`/api/client/submissions/${submissionId}/notes`, tokenB, "POST", { message: "Not mine" })).status, 404);
    assert.equal((await client("/api/client/submissions?page=0")).status, 400);
    assert.equal((await (await client("/api/client/submissions")).json()).pageSize, 15);

    // A real, small PDF passes the production compression/S3 path. Never send
    // emails or real push notifications; S3 objects are explicitly removed.
    const pdf = new PDFDocument(); const chunks: Buffer[] = [];
    const pdfDone = new Promise<Buffer>(resolve => { pdf.on("data", c => chunks.push(c)); pdf.on("end", () => resolve(Buffer.concat(chunks))); });
    pdf.text("Fictional client API test. No customer information."); pdf.end();
    const bytes = await pdfDone, form = new FormData();
    form.append("documents", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "fictional-api-test.pdf");
    form.append("documentTypes", JSON.stringify(["rate_confirmation"]));
    const upload = await fetch(`${base}/api/client/submissions/${submissionId}/documents`, { method: "POST", headers: { authorization: `Bearer ${tokenA}` }, body: form });
    const uploaded = await upload.json(); assert.equal(upload.status, 201, JSON.stringify(uploaded));
    assert.equal(uploaded.items[0].originalSize, bytes.length); assert.ok(uploaded.items[0].compressedSize > 0);
    objectKeys.push(...(await query("SELECT s3_key FROM carrier_submission_documents WHERE submission_id=$1 AND s3_key IS NOT NULL", [submissionId])).rows.map(r => r.s3_key));
    assert.equal((await query("SELECT count(*)::int AS n FROM client_upload_intents WHERE portal_user_id=$1", [a.id])).rows[0].n, 0);
    const doc = uploaded.items[0].id;
    assert.equal((await client(`/api/client/submissions/${submissionId}/documents/${doc}/download`, tokenB)).status, 404);
    const download = await (await client(`/api/client/submissions/${submissionId}/documents/${doc}/download`)).json(); assert.ok(download.url.startsWith("https://"));
    const downloaded = await fetch(download.url);
    assert.equal(downloaded.status, 200);
    assert.equal((await downloaded.arrayBuffer()).byteLength, uploaded.items[0].compressedSize);

    await query("INSERT INTO entity_notes(entity_type,entity_id,user_id,note_text) VALUES('submission',$1,$2,'PRIVATE STAFF NOTE DO NOT SHARE')", [submissionId, admin]);
    assert.equal((await client(`/api/client/submissions/${submissionId}/notes`, tokenA, "POST", { message: "Client-visible question" })).status, 201);
    assert.equal((await client(`/api/client/submissions/${submissionId}/notes`, tokenA, "POST", { message: "Fake staff", senderType: "staff" })).status, 400);
    const device = `fixture-device-${randomUUID()}`;
    assert.equal((await client("/api/client/push-token", tokenA, "POST", { token: device, platform: "ios" })).status, 201);
    assert.equal((await client("/api/client/push-token", tokenB, "POST", { token: device, platform: "ios" })).status, 409);
    assert.equal((await staff(`/api/internal/submissions/${submissionId}/notes`, "POST", { message: "Client-visible staff reply" })).status, 201);
    const inbox = await (await client("/api/client/notifications")).json();
    assert.equal(inbox.items.length, 1);
    assert.equal(inbox.unreadCount, 1);
    assert.equal(inbox.items[0].submissionId, submissionId);
    assert.equal(inbox.items[0].readAt, null);
    assert.equal((await (await client("/api/client/notifications", tokenB)).json()).items.length, 0);
    assert.equal((await client(`/api/client/notifications/${inbox.items[0].id}/read`, tokenB, "PATCH", {})).status, 404);
    assert.equal((await (await client("/api/client/notifications")).json()).unreadCount, 1, "GET must not mark read");
    const read = await (await client(`/api/client/notifications/${inbox.items[0].id}/read`, tokenA, "PATCH", {})).json();
    assert.ok(read.readAt);
    const reread = await (await client(`/api/client/notifications/${inbox.items[0].id}/read`, tokenA, "PATCH", {})).json();
    assert.equal(reread.readAt, read.readAt);
    assert.equal((await (await client("/api/client/notifications")).json()).unreadCount, 0);
    assert.equal((await client("/api/client/notifications?page=0")).status, 400);
    const notes = await (await client(`/api/client/submissions/${submissionId}/notes`)).json();
    assert.equal(notes.items.length, 2); assert.ok(!JSON.stringify(notes).includes("PRIVATE STAFF NOTE"));
    assert.equal((await staff(`/api/internal/submissions/${submissionId}/step`, "PUT", { fundingStatus: "funded", expectedStatus: "received" })).status, 409);
    await changeClientFundingStep(submissionId, employee, { fundingStatus: "under_review", expectedStatus: "received" });
    await assert.rejects(changeClientFundingStep(submissionId, admin, { fundingStatus: "funded", expectedStatus: "under_review" }), /matching invoice/);
    const invoice = (await query(`INSERT INTO invoices(invoice_number,carrier_invoice_number,load_number,client_id,broker_id,load_id,amount,status,submitted_by)
      VALUES($1,$2,$3,$4,$5,NULL,'1000.00','funded',$6) RETURNING id`, [`INT-${suffix}`, null, submissionBody.loadNumber, carrierA, broker, admin])).rows[0].id;
    await assert.rejects(changeClientFundingStep(submissionId, admin, { fundingStatus: "funded", expectedStatus: "under_review" }), /completed and verified/);
    assert.equal(await linkedInvoiceId({ carrierId: carrierA, fundingInvoiceId: null, invoiceNumber: null, loadNumber: submissionBody.loadNumber, brokerId: broker }), invoice,
      "A load without a carrier invoice reference still links to its invoice, so funding receipts stay reachable");
    const payout = (await query(`INSERT INTO payouts(invoice_id,client_id,invoice_amount,advance_rate,fee_rate,advance_amount,fee_amount,reserve_amount,net_payout)
      VALUES($1,$2,1000,95,2,950,19.88,50,930.12) RETURNING id`, [invoice, carrierA])).rows[0].id;
    assert.equal((await clientFundingProgress(submissionId, true)).fundingVerified, false);
    await query("UPDATE invoices SET funded_at=now() WHERE id=$1", [invoice]);
    assert.equal((await (await client(report+'funded')).json()).total,0);
    await query("UPDATE payouts SET payment_status='advance_paid',advance_paid_at=now(),advance_paid_by=$2 WHERE id=$1", [payout, admin]);
    const fundedReport=await (await client(report+'funded')).json();
    assert.equal(fundedReport.total,1); assert.equal(fundedReport.rows[0].net,'930.12');
    assert.equal((await (await client(report+'funded',tokenB)).json()).total,0);
    assert.equal((await (await client(report+'payments')).json()).rows[0].value,'930.12');
    const payoutBefore = (await query("SELECT * FROM payouts WHERE id=$1", [payout])).rows[0];
    const progress = await changeClientFundingStep(submissionId, employee, { fundingStatus: "funded", expectedStatus: "under_review" });
    assert.equal(progress.fundedAmount, "930.12"); assert.ok(progress.step3FundedAt); assert.equal(progress.stepChangedBy, employee);
    assert.equal(progress.history[0].to, "funded"); assert.equal(progress.history.length, 2);
    const dashboard = await (await client("/api/client/dashboard")).json();
    assert.equal(dashboard.fundedThisWeekCount, 1); assert.equal(dashboard.fundedThisWeekTotal, "930.12");
    assert.equal(dashboard.fundedCount, 1); assert.equal(dashboard.totalFundedAmount, "930.12");
    await query("UPDATE payouts SET advance_paid_at=now()-interval '30 days' WHERE invoice_id=$1", [invoice]);
    const historicalDashboard = await (await client("/api/client/dashboard")).json();
    assert.equal(historicalDashboard.fundedThisWeekCount, 0);
    assert.equal(historicalDashboard.fundedCount, 1);
    assert.equal(historicalDashboard.totalFundedAmount, "930.12");
    await query("UPDATE payouts SET advance_paid_at=now() WHERE invoice_id=$1", [invoice]);
    const privateDetail = await (await client(`/api/client/submissions/${submissionId}`)).json();
    assert.equal(privateDetail.progress.history, undefined); assert.equal(privateDetail.progress.stepChangedBy, undefined);
    await assert.rejects(changeClientFundingStep(submissionId, employee, { fundingStatus: "received", expectedStatus: "funded", reason: "no" }), /five characters/);
    await changeClientFundingStep(submissionId, employee, { fundingStatus: "under_review", expectedStatus: "funded", reason: "Correct client progress only" });
    assert.deepEqual((await query("SELECT * FROM payouts WHERE id=$1", [payout])).rows[0], payoutBefore, "Reverting tracking must not reverse a payout");
    await assert.rejects(changeClientFundingStep(submissionId, employee, { fundingStatus: "received", expectedStatus: "funded", reason: "Stale request" }), /changed/);
    await changeClientFundingStep(submissionId, admin, { fundingStatus: "funded", expectedStatus: "under_review" });
    assert.equal((await clientFundingProgress(submissionId, true)).history.length, 4);
    const jobs = (await query("SELECT body FROM client_push_deliveries WHERE portal_user_id=$1", [a.id])).rows;
    assert.ok(jobs.some(r => r.body.includes("$930.12 sent"))); assert.ok(jobs.some(r => r.body.includes("No additional payment")));
    const sent: any[] = [];
    while (await deliverClientPush(async message => { sent.push(message); return "mock-only-not-sent"; }, a.id)) { /* Drain only this fixture's jobs. */ }
    assert.equal(sent.length, 5); assert.ok(sent.every(m => m.data.submissionId === String(submissionId)));
    assert.ok(sent.every(m => !/\$|930\.12/.test(m.notification.body)), "Lock-screen previews never reuse financial inbox content");
    assert.equal((await client("/api/client/push-token", tokenA, "DELETE", { token: device })).status, 200);
    assert.equal((await query("SELECT active FROM client_push_tokens WHERE portal_user_id=$1 AND token=$2", [a.id, device])).rows[0].active, false,
      "Authenticated device cleanup must deactivate server delivery before the session is revoked");
    assert.equal((await client("/api/client/push-token", tokenB, "POST", { token: device, platform: "android" })).status, 201);
    assert.equal((await query("SELECT portal_user_id FROM client_push_tokens WHERE token=$1 AND active", [device])).rows[0].portal_user_id, b.id,
      "Another customer can register a deactivated token without a stale-ownership conflict");
    await client("/api/client/push-token", tokenA, "POST", { token: `second-fixture-${randomUUID()}`, platform: "ios" });
    await query("UPDATE carrier_portal_users SET carrier_id=$2,reviewed_by=$3 WHERE id=$1", [a.id, carrierB, admin]);
    const reassignedToken = (await auth.login({ email: emailA, password })).token;
    assert.equal((await client("/api/client/dashboard")).status, 401, "Changing a carrier binding invalidates old JWTs");
    assert.equal((await client(`/api/client/submissions/${submissionId}`, reassignedToken)).status, 404);
    assert.equal((await client(`/api/client/submissions/${submissionId}/documents`, reassignedToken)).status, 404);
    assert.equal((await client(`/api/client/submissions/${submissionId}/notes`, reassignedToken, "POST", { message: "Wrong carrier" })).status, 404);
    assert.equal((await (await client("/api/client/submissions", reassignedToken)).json()).items.length, 0);
    assert.equal((await (await client("/api/client/notifications", reassignedToken)).json()).items.length, 0);
    assert.equal((await client(`/api/client/notifications/${inbox.items[0].id}/read`, reassignedToken, "PATCH", {})).status, 404);
    await staff(`/api/internal/submissions/${submissionId}/notes`, "POST", { message: "Old carrier note must not notify a reassigned account" });
    let wrongCarrierPushes = 0;
    await deliverClientPush(async () => { wrongCarrierPushes++; return "mock-only"; }, a.id);
    assert.equal(wrongCarrierPushes, 0);
    await query("UPDATE carrier_portal_users SET carrier_id=$2,reviewed_by=NULL WHERE id=$1", [a.id, carrierA]);
    await staff(`/api/internal/submissions/${submissionId}/notes`, "POST", { message: "Test retry and invalid-device handling" });
    await deliverClientPush(async () => { throw Object.assign(new Error("Mock transient failure"), { code: "messaging/unavailable" }); }, a.id);
    const retryJob = (await query("SELECT id,state,attempts FROM client_push_deliveries WHERE portal_user_id=$1 ORDER BY id DESC LIMIT 1", [a.id])).rows[0];
    assert.equal(retryJob.state, "queued"); assert.equal(retryJob.attempts, 1);
    await query("UPDATE client_push_deliveries SET next_attempt_at=now() WHERE id=$1", [retryJob.id]);
    await deliverClientPush(async () => { throw Object.assign(new Error("Mock unregistered device"), { code: "messaging/registration-token-not-registered" }); }, a.id);
    assert.equal((await query("SELECT state FROM client_push_deliveries WHERE id=$1", [retryJob.id])).rows[0].state, "skipped");
    assert.equal((await query("SELECT count(*)::int AS n FROM client_push_tokens WHERE portal_user_id=$1 AND active", [a.id])).rows[0].n, 0);
    const quotaTokens = Array.from({ length: 11 }, () => `quota-fixture-${randomUUID()}`);
    for (const token of quotaTokens.slice(0, 10)) assert.equal((await client("/api/client/push-token", tokenA, "POST", { token, platform: "ios" })).status, 201);
    assert.equal((await client("/api/client/push-token", tokenA, "POST", { token: quotaTokens[10], platform: "ios" })).status, 409);
    await client("/api/client/push-token", tokenA, "DELETE", { token: quotaTokens[0] });
    assert.equal((await client("/api/client/push-token", tokenA, "POST", { token: quotaTokens[10], platform: "ios" })).status, 201);
    assert.equal((await client("/api/client/push-token", tokenA, "POST", { token: quotaTokens[0], platform: "ios" })).status, 409);
    await query("UPDATE carrier_portal_users SET status='suspended' WHERE id=$1", [a.id]);
    assert.equal((await client("/api/client/dashboard")).status, 401);
    await query("UPDATE carrier_portal_users SET status='active',password_hash=$2 WHERE id=$1", [a.id, await bcrypt.hash("Changed-fixture-password", 12)]);
    assert.equal((await client("/api/client/dashboard")).status, 401);

    const ip = `fixture-ip-${suffix}`;
    for (let i = 0; i < 3; i++) await consumeClientRegistrationAttempt(ip);
    await assert.rejects(consumeClientRegistrationAttempt(ip), /three registration attempts/);
    assert.ok((await query("SELECT ip_hash FROM client_registration_attempts WHERE ip_hash IS NOT NULL")).rows.every(r => /^[a-f0-9]{64}$/.test(r.ip_hash)));
    console.log("Verified client JWT and ownership boundaries, email activation/admin fallback, actual S3 upload, funding safety, private-note separation, outbox and rate limit. FCM was mocked; no email/push sent.");
  } finally {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    // Include intent keys from any failed upload while the transaction exists.
    const intents = await connection.query("SELECT s3_key FROM client_upload_intents WHERE portal_user_id IN (SELECT id FROM carrier_portal_users WHERE email LIKE $1)", [`%${suffix}%`]).catch(() => ({ rows: [] }));
    objectKeys.push(...intents.rows.map(r => r.s3_key));
    connectMock.mock.restore(); queryMock.mock.restore();
    await connection.query("ROLLBACK"); connection.release();
    for (const key of new Set(objectKeys)) await deleteFromS3Strict(key);
    await pool.end();
  }
});
