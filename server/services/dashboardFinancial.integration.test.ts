import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, pool } from "../db";
import { readDashboardFinancial } from "./dashboardFinancial";
import { readFactoringAnalytics } from "./factoringAnalytics";
after(()=>pool.end());
const isolated=process.env.NODE_ENV==="test"&&/^postgresql:\/\/incident_test@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL||"");
test("Financial SQL reconciles scoped cash, write-offs, paid advances and Denver aging without invented collections", {skip:!isolated}, async()=>{
  const rollback=Error("fixture rollback");
  try { await db.transaction(async tx=>{
    const staff=`financial-${randomUUID()}`,other=`financial-other-${randomUUID()}`;
    await tx.execute(sql`INSERT INTO users(id,email,role,status) VALUES(${staff},${staff+"@example.invalid"},'employee','active'),(${other},${other+"@example.invalid"},'employee','active')`);
    const carrier=(await tx.execute<{id:number}>(sql`INSERT INTO clients(name,status,assigned_processor) VALUES('Fictional financial analytics','active',${staff}) RETURNING id`)).rows[0].id;
    const invoice=async(status:string,amount:number,funded:string|null,key="otr_load",owner=staff)=>{
      const number=`AN-${randomUUID()}`;
      return (await tx.execute<{id:number}>(sql`INSERT INTO invoices(client_id,load_id,invoice_number,amount,status,funded_at,invoice_date,created_at,assigned_to,load_type)
        VALUES(${carrier},NULL,${number},${amount},${status},${funded}::timestamp,'2026-07-01','2026-07-01',${owner},${key}) RETURNING id`)).rows[0].id;
    };
    const cash=async(id:number,paid:number,date:string,variance=0)=>{
      const application=(await tx.execute<{id:number}>(sql`INSERT INTO cash_applications(payment_reference,payor_name,payment_date,total_received,status)
        VALUES(${randomUUID()},'Fictional payor',${date}::timestamp,${paid},'fully_applied') RETURNING id`)).rows[0].id;
      await tx.execute(sql`INSERT INTO payment_application_lines(cash_application_id,invoice_id,invoice_number,invoice_amount,applied_amount,variance,variance_type)
        VALUES(${application},${id},'Fictional',1000,${paid},${variance},${variance?"write_off":"full_match"})`);
    };
    const payout=async(id:number,net:number,status:string,date:string|null)=>{
      await tx.execute(sql`INSERT INTO payouts(invoice_id,client_id,invoice_amount,advance_rate,fee_rate,advance_amount,fee_amount,reserve_amount,net_payout,payment_status,advance_paid_at)
        VALUES(${id},${carrier},1000,80,3,800,30,200,${net},${status},${date}::timestamp)`);
    };
    const f1=await invoice("funded",1000,"2026-12-05 08:00");
    const f2=await invoice("funded",2000,"2026-11-05 08:00","dump_truck_ticket");
    const f3=await invoice("funded",3000,"2026-10-05 08:00","hotshot");
    await invoice("funded",4000,"2026-09-05 08:00","other");
    await invoice("funded",600,"2026-11-04 08:00");
    await invoice("approved",5000,null);
    const written=await invoice("held",1000,"2026-10-01 08:00");await cash(written,0,"2026-11-10",1000);
    const charged=await invoice("funded",10000,"2026-09-01");
    await tx.execute(sql`UPDATE invoices SET chargeback_status='charged' WHERE id=${charged}`);
    await invoice("settled",1200,"2026-10-01");await invoice("collected",500,"2026-10-01");
    const future=await invoice("funded",3000,"2026-12-06");
    const foreign=await invoice("funded",100000,"2026-10-01","otr_load",other);await cash(foreign,40000,"2026-11-01");
    await cash(f1,100,"2026-12-04");await cash(f1,200,"2026-12-06");
    await cash(f2,400,"2026-11-15",100);await cash(f3,500,"2026-10-10");
    await payout(f1,700,"advance_paid","2026-12-05");
    await payout(f2,800,"pending_advance",null);await payout(f3,2000,"complete","2026-10-05");
    await payout(future,900,"advance_paid","2026-12-06");
    const now=new Date("2026-12-05T12:00:00Z"),viewer={id:staff,role:"employee" as const};
    const data=await readDashboardFinancial(viewer,tx as unknown as typeof db,now),a=data.analytics!;
    assert.equal(a.totals.collected,1000);assert.equal(a.collections.applicationCount,3);
    assert.equal(a.collections.legacyClosedWithoutCashCount,2);
    assert.equal(a.totals.confirmedAdvances,2700);assert.equal(a.totals.netReceivableCashFlow,-1700);
    assert.equal(a.portfolio.total,9500);assert.equal(a.portfolio.invoiceCount,5);
    assert.deepEqual(a.aging.buckets.map(x=>x.amount),[900,1500,600,2500,4000]);
    assert.equal(a.capital.utilizationPercent,null);
    assert.equal(data.months.find(x=>x.month==="2026-12")!.collected,100);
    assert.equal(a.comparison.collectedChangePercent,-20);
     const factoring = await readFactoringAnalytics(viewer, tx as unknown as typeof db, now);
     assert.equal(factoring.totals.fundedVolume, 23300, "Gross funded history excludes future and unauthorized funding, not later chargebacks");
     assert.equal(factoring.totals.collected, 1000, "Closed status and write-offs are never collected cash");
     assert.equal(factoring.totals.outstanding, 9500);
     assert.equal(factoring.brokers.reduce((sum, b) => sum + b.amount, 0), 9500);
     assert.equal(factoring.distribution.reduce((sum, s) => sum + s.count, 0), 11);
     assert.equal(factoring.totals.earnedFees, null, "Assessed payout fees are not fabricated earned revenue");
     assert.equal(factoring.revenue.available, false);
    // Less than 24 elapsed hours, but a new Denver calendar day including DST.
    await tx.execute(sql`UPDATE invoices SET status='draft' WHERE assigned_to=${staff}`);
    await tx.execute(sql`UPDATE invoices SET status='funded',funded_at='2026-03-08 07:30' WHERE id=${f1}`);
    const dst=await readDashboardFinancial(viewer,tx as unknown as typeof db,new Date("2026-03-09T06:30:00Z"));
    assert.deepEqual(dst.analytics!.aging.buckets.map(x=>x.amount),[0,1000,0,0,0]);
    assert.equal(dst.analytics!.totals.collected,0);
    throw rollback;
  }); } catch(error){if(error!==rollback)throw error;}
});
