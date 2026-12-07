import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { and, eq, ilike } from "drizzle-orm";
import { db, pool } from "../db";
import { expenses, users } from "@shared/schema";
import { listExpenses } from "./expenseListing";

test("expense pagination preserves full-scope totals and exports; fixtures always roll back", async () => {
  const rollback = new Error("fixture rollback");
  try {
    await db.transaction(async tx => {
      const prefix = `performance-fixture-${randomUUID()}`;
      const [staff] = await tx.insert(users).values({
        id: prefix, email: `${prefix}@example.invalid`, firstName: "Fictional Expense Tester",
        role: "employee", status: "active", isTestAccount: true,
      }).returning({ id: users.id });
      assert(staff, "The isolated expense identity must be created in the rollback transaction");
      await tx.insert(expenses).values(Array.from({ length: 31 }, (_, index) => ({
        title: `${prefix}-${index}`, submittedBy: staff.id, category: "other" as const,
        status: "submitted" as const, amountCents: 100, expenseDate: new Date(),
      })));
      const scope = [eq(expenses.submittedBy, staff.id), ilike(expenses.title, `${prefix}%`)];
      const first = await listExpenses(scope, 1, 15, false, tx);
      const second = await listExpenses(scope, 2, 15, false, tx);
      assert(!Array.isArray(first) && !Array.isArray(second));
      assert.equal(first.items.length, 15);
      assert.equal(first.total, 31);
      assert.equal(first.summary.monthTotal, 31);
      assert.equal(first.summary.pending, 31);
      assert.equal(first.financialOverview.total,31);
      assert.equal(first.financialOverview.extraMetrics?.find(m=>m.label==="Total Expenses")?.value,31);
      assert.equal(first.financialOverview.charts?.find(c=>c.kind==="donut")?.data.reduce((sum,row)=>sum+Number(row.value),0),31);
      assert.equal(second.items.length, 15);
      assert(!second.items.some(row => first.items.some(previous => previous.id === row.id)));
      const exported = await listExpenses(scope, 1, 15, true, tx);
      assert(Array.isArray(exported));
      assert.equal(exported.length, 31);
      const approved = await listExpenses([and(...scope, eq(expenses.status, "approved"))!], 1, 15, false, tx);
      assert(!Array.isArray(approved));
      assert.equal(approved.total, 0);
      assert.equal(approved.summary.monthTotal, 0);
      assert.equal(approved.financialOverview.total,0);
      await tx.insert(expenses).values({title:`${prefix}-approved`,submittedBy:staff.id,category:"fuel",status:"approved",amountCents:12345,expenseDate:new Date()});
      const scoped = await listExpenses([and(...scope,eq(expenses.category,"fuel"))!],1,15,false,tx);
      assert(!Array.isArray(scoped)); assert.equal(scoped.total,1);
      assert.equal(scoped.summary.approvedTotal,123.45);
      assert.equal(scoped.financialOverview.keyMetric.value,123.45);
      assert.equal(scoped.financialOverview.charts?.find(c=>c.kind==="donut")?.data[0]?.value,123.45);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await pool.end();
  }
});
