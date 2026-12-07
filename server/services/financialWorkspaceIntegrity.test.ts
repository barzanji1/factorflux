import {test,after} from "node:test";
import assert from "node:assert/strict";
import {sql} from "drizzle-orm";
import {db,pool} from "../db";
import {insightPresentation} from "./pageInsightPresentation";
import {buildInsightQuery} from "./pageInsights";
import {PgDialect} from "drizzle-orm/pg-core";
after(()=>pool.end());
test("payout charts use dated net advances plus dated reserve releases, not scheduled gross values",async()=>{
  const p=insightPresentation("payouts");
  const result=await db.execute(sql`WITH normalized AS MATERIALIZED (
    SELECT * FROM (VALUES
      ('a','advance_paid',now() AT TIME ZONE 'UTC',NULL::timestamp,800.25::numeric,25.50::numeric,200::numeric,825.75::numeric),
      ('b','complete',(now() AT TIME ZONE 'UTC')-interval '14 days',now() AT TIME ZONE 'UTC',400::numeric,10::numeric,100::numeric,410::numeric),
      ('c','pending_advance',NULL::timestamp,NULL::timestamp,999::numeric,99::numeric,900::numeric,1098::numeric),
      ('d','complete',NULL::timestamp,NULL::timestamp,333::numeric,40::numeric,70::numeric,373::numeric)
    ) x(record_id,state,paid_at,reserve_released_at,net_payout,fee_amount,reserve_amount,amount)
  ) ${p.ctes} SELECT ${p.metrics} AS metrics,${p.charts} AS charts FROM normalized`);
  const row=result.rows[0] as {metrics:Array<{label:string;value:number}>;charts:Array<{title:string;data:Array<Record<string,number>>}>};
  const metric=(label:string)=>row.metrics.find(m=>m.label===label)?.value;
  assert.equal(metric("Net Advances Paid"),1200.25);
  assert.equal(metric("Fees Earned"),35.5);
  assert.equal(metric("Reserve Held"),200);
  assert.equal(metric("Reserve Scheduled"),900);
  assert.equal(metric("Reserve Released"),100);
  assert.equal(metric("Pending Advances"),999);
  assert.equal(metric("Completed"),2);
  const sum=(chart:number,key:string)=>row.charts[chart].data.reduce((n,p)=>n+Number(p[key]??0),0);
  assert.equal(sum(0,"amount"),1300.25);
  assert.equal(sum(1,"advance"),1200.25);
  assert.equal(sum(1,"reserve"),100);
  assert.equal(sum(3,"fees"),35.5);
});
test("Sheets counts Denver's funding day and never treats unready approvals as ready",async()=>{
  const p=insightPresentation("sheets");
  const result=await db.execute(sql`WITH normalized AS MATERIALIZED (
    SELECT * FROM (VALUES
      ('a','funded',100::numeric,now() AT TIME ZONE 'America/Denver',false),
      ('b','funded',200::numeric,(now() AT TIME ZONE 'America/Denver')-interval '1 day',false),
      ('c','approved',300::numeric,NULL::timestamp,true),
      ('d','approved',400::numeric,NULL::timestamp,false),
      ('e','under_review',500::numeric,NULL::timestamp,false)
    ) x(record_id,state,amount,funded_local_at,ready_to_fund)
  ) SELECT ${p.metrics} AS metrics,${p.charts} AS charts FROM normalized`);
  const metrics=result.rows[0].metrics as Array<{label:string;value:number}>;
  const metric=(label:string)=>metrics.find(m=>m.label===label)?.value;
  assert.equal(metric("Funded Today"),100);assert.equal(metric("Ready to Fund"),300);
  assert.equal(metric("Pending Review"),1);assert.equal(metric("Total in Queue"),3);
});
test("complete expense summaries preserve an additional authorized filter as a bound parameter",()=>{
  const result=new PgDialect().sqlToQuery(buildInsightQuery("expenses",{id:"fictional-owner",role:"employee"},{},sql`amount_cents > ${100}`).query);
  assert(result.params.includes("fictional-owner"));assert(result.params.includes(100));
  assert(!/\bLIMIT\b/.test(result.sql));
  assert(result.sql.includes('/ $'));
});
