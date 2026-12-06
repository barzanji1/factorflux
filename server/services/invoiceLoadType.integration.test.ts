import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { clients, invoices, insertInvoiceSchema } from "../../shared/schema";
import { LOAD_TYPES } from "../../shared/load-types";

after(() => pool.end());

test("every canonical invoice load type survives validation and PostgreSQL round trip (rollback)", async () => {
  assert.equal(process.env.NODE_ENV, "test", "Run using the disposable backend test harness");
  const rollback = new Error("intentional fixture rollback");
  try {
    await db.transaction(async tx => {
      const tag = randomUUID();
      const [carrier] = await tx.insert(clients).values({name:`Fictional load selector ${tag}`,status:"new_client"}).returning();
      for (const loadType of LOAD_TYPES) {
        const data = insertInvoiceSchema.parse({
          invoiceNumber:`SELECTOR-${tag}-${loadType}`,clientId:carrier.id,loadId:null,amount:"100",loadType,
        });
        const [created] = await tx.insert(invoices).values(data).returning();
        const [saved] = await tx.select({loadType:invoices.loadType}).from(invoices).where(eq(invoices.id,created.id));
        assert.equal(saved.loadType, loadType);
      }
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
});
