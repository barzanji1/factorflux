import { sql } from "drizzle-orm";
import { db } from "../db";
import type { DashboardViewer } from "../../shared/agent-dashboard";
import type { FactoringAnalytics } from "../../shared/factoring-analytics";
import { readDashboardFinancial } from "./dashboardFinancial";

/** Reuse the dashboard's cash/aging definitions in one repeatable-read snapshot. */
export async function readFactoringAnalytics(viewer: DashboardViewer, store = db, now = new Date()): Promise<FactoringAnalytics> {
  return store.transaction(async tx => {
    const snapshot = await readDashboardFinancial(viewer, tx as any, now);
    if (!snapshot.analytics) throw Error("Verified financial analytics are unavailable");
    const scope = viewer.role === "employee"
      ? sql`coalesce(i.assigned_to,c.assigned_processor,i.submitted_by)=${viewer.id}` : sql`true`;
    const result = await tx.execute(sql`
      WITH clock AS (SELECT ${now.toISOString()}::timestamptz AT TIME ZONE 'UTC' AS at),
      scoped AS MATERIALIZED (
        SELECT i.id,i.broker_id,i.amount,i.status,i.funded_at,i.chargeback_status
        FROM invoices i JOIN clients c ON c.id=i.client_id WHERE ${scope}
      ),
      cash AS (
        SELECT l.invoice_id,sum(l.applied_amount+CASE WHEN l.variance_type='write_off' THEN abs(coalesce(l.variance,0)) ELSE 0 END) AS settled
        FROM payment_application_lines l JOIN scoped i ON i.id=l.invoice_id JOIN cash_applications a ON a.id=l.cash_application_id
        CROSS JOIN clock WHERE a.payment_date<=clock.at GROUP BY l.invoice_id
      ), exposure AS (
        SELECT i.broker_id,greatest(0,i.amount-coalesce(c.settled,0)) AS amount FROM scoped i LEFT JOIN cash c ON c.invoice_id=i.id
        CROSS JOIN clock WHERE i.funded_at IS NOT NULL AND i.funded_at<=clock.at AND i.status IN ('funded','held')
          AND i.chargeback_status IS DISTINCT FROM 'charged' AND i.amount-coalesce(c.settled,0)>0
      ), funded AS (
        SELECT to_char(funded_at,'YYYY-MM') AS month,sum(amount) AS amount FROM scoped CROSS JOIN clock
        WHERE funded_at>=date_trunc('month',clock.at)-interval '5 months' AND funded_at<=clock.at GROUP BY 1
      ), distribution AS (SELECT status AS key,count(*)::int AS count,sum(amount) AS amount FROM scoped GROUP BY status),
      brokers AS (
        SELECT e.broker_id AS id,coalesce(b.name,'Unassigned broker') AS label,sum(e.amount) AS amount
        FROM exposure e LEFT JOIN brokers b ON b.id=e.broker_id GROUP BY e.broker_id,b.name
      )
      SELECT coalesce((SELECT jsonb_agg(funded) FROM funded),'[]') AS funded,
        coalesce((SELECT jsonb_agg(distribution ORDER BY count DESC,key) FROM distribution),'[]') AS distribution,
        coalesce((SELECT jsonb_agg(brokers ORDER BY amount DESC,id) FROM brokers),'[]') AS brokers
    `);
    const row = result.rows[0] as any;
    if (!row) throw Error("Factoring aggregates are unavailable");
    const number = (value: unknown) => {
      if (value === null || value === "" || !Number.isFinite(Number(value))) throw Error("Invalid financial aggregate");
      return Number(value);
    };
    const months = snapshot.months.map(point => ({
      month: point.month, fundedVolume: number(row.funded.find((r: any) => r.month === point.month)?.amount ?? 0),
      collected: point.collected,
      confirmedAdvances: snapshot.analytics!.cashFlow.find(r => r.month === point.month)!.confirmedAdvances, earnedFees: null,
    }));
    const totalCount = row.distribution.reduce((sum: number, r: any) => sum + number(r.count), 0);
    const distribution = row.distribution.map((r: any) => ({ key: r.key, label: String(r.key).replaceAll("_", " "),
      count: number(r.count), amount: number(r.amount), percent: totalCount ? number(r.count) / totalCount * 100 : 0 }));
    const brokers = row.brokers.map((r: any) => ({ ...r, amount: number(r.amount),
      percent: snapshot.analytics!.aging.total ? number(r.amount) / snapshot.analytics!.aging.total * 100 : 0 }));
    if (Math.abs(brokers.reduce((sum: number, r: any) => sum + r.amount, 0) - snapshot.analytics.aging.total) > .01)
      throw Error("Broker exposure and aging do not reconcile");
    const displayed = brokers.length <= 6 ? brokers : [...brokers.slice(0, 5), {
      id: null, label: `Other brokers (${brokers.length - 5})`,
      amount: brokers.slice(5).reduce((sum: number, r: any) => sum + r.amount, 0),
      percent: brokers.slice(5).reduce((sum: number, r: any) => sum + r.percent, 0),
    }];
    return { period: snapshot.analytics.period, months, distribution, aging: snapshot.analytics.aging, brokers: displayed,
      totals: { fundedVolume: months.reduce((sum, p) => sum + p.fundedVolume, 0), collected: snapshot.analytics.totals.collected,
        outstanding: snapshot.analytics.aging.total, earnedFees: null },
      revenue: { available: false, note: "Recognized earned-fee records are not configured. Assessed invoice fees and payout fee deductions are not presented as earned revenue." } };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
