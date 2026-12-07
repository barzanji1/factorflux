import { and, desc, eq, getTableColumns, type SQL } from "drizzle-orm";
import { db } from "../db";
import { expenses, users } from "@shared/schema";
import { getSignedViewUrl } from "./s3Service";
import { buildInsightQuery, decodeInsightRow } from "./pageInsights";

/** Bounded table reads, full-scope summaries, and no per-row user lookups. */
export async function listExpenses(
  conditions: SQL[], page: number, pageSize: number, all = false,
  database: Pick<typeof db, "select" | "selectDistinct" | "execute"> = db,
) {
  const where = conditions.length ? and(...conditions) : undefined;
  const base = database.select({
    ...getTableColumns(expenses),
    firstName: users.firstName, lastName: users.lastName, email: users.email,
  }).from(expenses).leftJoin(users, eq(expenses.submittedBy, users.id))
    .where(where).orderBy(desc(expenses.expenseDate), desc(expenses.createdAt), desc(expenses.id)).$dynamic();
  const rowsQuery = all ? base : base.limit(pageSize).offset((page - 1) * pageSize);
  const presentRows = (rows: Awaited<typeof rowsQuery>) => Promise.all(rows.map(async ({ firstName, lastName, email, receiptKey, ...expense }) => ({
    ...expense,
    amount: (Number(expense.amountCents) / 100).toFixed(2),
    submittedByName: [firstName, lastName].filter(Boolean).join(" ") || email || "Unknown agent",
    receiptUrl: receiptKey ? await getSignedViewUrl(receiptKey) : null,
  })));
  if (all) return presentRows(await rowsQuery);
  const overviewQuery = buildInsightQuery("expenses", { id: "expense-listing", role: "admin" }, {}, where).query;
  const [rows, overviewResult, agentRows] = await Promise.all([
    rowsQuery,
    database.execute(overviewQuery),
    database.selectDistinct({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
      .from(expenses).innerJoin(users, eq(expenses.submittedBy, users.id)).where(where),
  ]);
  const items = await presentRows(rows);
  const financialOverview = decodeInsightRow(overviewResult.rows[0]);
  const metric = (label: string) => {
    const value = financialOverview.extraMetrics?.find(item => item.label === label)?.value;
    if (value === undefined || !Number.isFinite(value)) throw new Error("Expense summary is unavailable");
    return value;
  };
  return {
    items, total: financialOverview.total, page, pageSize, financialOverview,
    summary: {
      monthTotal: metric("This Month"), pending: metric("Pending Approval"),
      approvedTotal: metric("Approved"), reimbursedTotal: metric("Reimbursed"),
    },
    agents: agentRows.map(({ id, firstName, lastName, email }) => ({
      id, name: [firstName, lastName].filter(Boolean).join(" ") || email || "Unknown agent",
    })),
  };
}
