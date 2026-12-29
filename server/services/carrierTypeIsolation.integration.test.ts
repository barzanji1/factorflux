import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { pool } from "../db";
import { createClientAuth } from "./clientApiAuth";
import { createClientSubmission } from "./clientSubmissions";
import { registerClientApiRoutes } from "../routes/clientApi";

test("OTR and Dump Truck carriers cannot switch type through URLs or submitted data", { timeout: 60000 }, async () => {
  const connection = await pool.connect(); await connection.query("BEGIN");
  const query = (config: any, values?: any[]) => connection.query(config, values);
  const connectMock = mock.method(pool, "connect", async () => ({ query, release() {} }));
  const queryMock = mock.method(pool, "query", query);
  const suffix = randomUUID().slice(0, 9), password = `Client-${randomUUID()}`;
  let token = "";
  const auth = createClientAuth(async (_email, value) => { token = value; return true; });
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    const app = express(); app.use(express.json());
    registerClientApiRoutes(app, { requireAuth: (_q: any, _s: any, next: any) => next(), requireSubmissionAccess: (_q: any, _s: any, next: any) => next(),
      requireInvoiceRead: (_q: any, _s: any, next: any) => next() } as any, auth);
    server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server!.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    for (const [n, own, other] of [[1, "otr_load", "dump_truck_ticket"], [2, "dump_truck_ticket", "otr_load"]] as const) {
      const email = `type-${n}-${suffix}@example.test`, mcNumber = `99223450${n}`;
      const carrier = (await query("INSERT INTO clients(name,email,mc_number,cargo_type) VALUES($1,$2,$3,$4) RETURNING id",
        [`Fictional Type Carrier ${n} ${suffix}`, email, mcNumber, own])).rows[0].id;
      const { id } = await auth.register({ companyName: "Fictional Type Carrier", contactName: "Fictional Contact", email, phone: "5550101111", mcNumber, password });
      await auth.verify(token);
      const session = await auth.login({ email, password });
      const get = async (path: string) => {
        const response = await fetch(base + path, { headers: { authorization: `Bearer ${session.token}` } });
        return { status: response.status, body: await response.json() };
      };

      // Entry hints and forged identifiers in the URL change nothing.
      for (const hint of ["", "?carrier=dump", "?type=dump", `?carrier=otr&loadType=${other}`]) {
        assert.deepEqual((await get(`/api/client/submission-options${hint}`)).body.loadTypes, [own], hint);
      }
      assert.equal((await get(`/api/client/brokers?loadType=${own}`)).status, 200);
      for (const hint of ["", "&carrier=dump", "&carrierId=1"]) {
        assert.equal((await get(`/api/client/brokers?loadType=${other}${hint}`)).status, 403, hint);
      }
      // Refused before any file is stored or row written.
      await assert.rejects(createClientSubmission({ id, carrierId: carrier } as any,
        { loadNumber: `TYPE-${n}`, loadType: other, brokerId: 1, lumper: "no", bankAccountId: 1, paymentType: "ACH", acknowledged: "true" },
        [], [], {} as any), { status: 403, message: /not set up for that load type/ });
      assert.equal((await query("SELECT count(*)::int AS n FROM carrier_submissions WHERE carrier_id=$1", [carrier])).rows[0].n, 0);
    }
  } finally {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    connectMock.mock.restore(); queryMock.mock.restore();
    await connection.query("ROLLBACK"); connection.release();
    await pool.end();
  }
});
