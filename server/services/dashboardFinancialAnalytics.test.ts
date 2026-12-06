import test from "node:test";
import assert from "node:assert/strict";
import { buildDashboardFinancialAnalytics, type DashboardAnalyticsSource } from "./dashboardFinancialAnalytics";
const now = new Date("2026-12-05T12:00:00Z");
const months = ["2026-07","2026-08","2026-09","2026-10","2026-11","2026-12"].map((month, i) => ({ month, invoiced: (i + 1) * 100, collected: i * 50 }));
const source = (): DashboardAnalyticsSource => ({
  applicationCount: 3, legacyClosedWithoutCashCount: 2,
  portfolioRows: [{ key: "otr_load", amount: 75, count: 2 }, { key: "dump_truck_ticket", amount: 25, count: 1 }],
  agingRows: [{ key: "current", amount: 75, count: 2 }, { key: "90+", amount: 25, count: 1 }],
  cashFlowRows: months.map(point => ({ month: point.month, confirmedAdvances: 30 })),
});
test("Financial totals, shares and complete-month comparisons use raw values and reconcile", () => {
  const value = buildDashboardFinancialAnalytics(months, source(), now);
  assert.equal(value.totals.invoiced, 2100); assert.equal(value.totals.collected, 750);
  assert.equal(value.totals.confirmedAdvances, 180); assert.equal(value.totals.netReceivableCashFlow, 570);
  assert.equal(value.portfolio.total, 100); assert.equal(value.portfolio.invoiceCount, 3);
  assert.deepEqual(value.portfolio.segments.map(x => [x.label, x.percent]), [["OTR",75],["Dump",25]]);
  assert.equal(value.aging.buckets.reduce((s,x)=>s+x.percent,0), 100);
  assert.equal(value.comparison.currentMonth, "2026-11"); assert.equal(value.comparison.previousMonth, "2026-10");
  assert(Math.abs(value.comparison.collectedChangePercent! - 100/3) < 1e-10);
  assert.equal(value.period.start, "2026-07-01T00:00:00.000Z");
  assert.match(value.collections.note, /2 closed-status/);
});
test("No capital denominator or prior-period baseline is invented", () => {
  const points = months.map(point => ({ ...point, collected: 0, invoiced: 0 }));
  const input = source(); input.portfolioRows=[];input.agingRows=[];
  const value = buildDashboardFinancialAnalytics(points, input, now);
  assert.equal(value.comparison.collectedChangePercent, null); assert.equal(value.comparison.invoicedChangePercent, null);
  assert.equal(value.capital.capacity, null); assert.equal(value.capital.deployed, null); assert.equal(value.capital.utilizationPercent, null);
  assert.match(value.capital.note, /not treasury capital/);
  assert.deepEqual(value.portfolio.segments, []);
  assert(value.aging.buckets.every(x=>x.percent===0&&x.amount===0));
});
test("Missing, nonfinite and inconsistent financial aggregates fail explicitly", () => {
  assert.throws(()=>buildDashboardFinancialAnalytics([],source(),now), /unavailable/);
  const mismatch=source();mismatch.agingRows[0].amount=70;
  assert.throws(()=>buildDashboardFinancialAnalytics(months,mismatch,now), /reconcile/);
  const bad=source();bad.cashFlowRows[0].confirmedAdvances=NaN;
  assert.throws(()=>buildDashboardFinancialAnalytics(months,bad,now), /invalid/);
  const duplicates=source();duplicates.cashFlowRows[0].month=duplicates.cashFlowRows[1].month;
  assert.throws(()=>buildDashboardFinancialAnalytics(months,duplicates,now), /do not match/);
});
test("Long portfolio tails remain a complete, five-part whole without truncation", () => {
  const input=source();input.portfolioRows=Array.from({length:8},(_,i)=>({key:`type-${i}`,amount:10,count:1}));
  input.agingRows=[{key:"current",amount:80,count:8}];
  const result=buildDashboardFinancialAnalytics(months,input,now);
  assert.equal(result.portfolio.segments.length,5);
  assert.equal(result.portfolio.segments.at(-1)!.label,"Other load types");
  assert.equal(result.portfolio.segments.reduce((s,x)=>s+x.amount,0),80);
  assert.equal(result.portfolio.segments.reduce((s,x)=>s+x.percent,0),100);
});
