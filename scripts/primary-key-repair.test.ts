// Disposable loopback PostgreSQL only; never imports app DB configuration.
import { before,after,describe,test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp,mkdir,readFile,rm } from "node:fs/promises";
import net from "node:net";
import pg from "pg";
import { primaryKeyRepairs,repairPrimaryKey,migrationPath,validateRepairMigration } from "./lib/primary-key-repair";

let directory:string,client:pg.Client,observer:pg.Client,started=false;
const run=(name:string,args:string[])=>execFileSync(name,args,{stdio:"pipe",timeout:20000});
before(async()=>{
  directory=await mkdtemp("/tmp/ff-primary-key-repair-");
  await mkdir(`${directory}/socket`);
  const reservation=net.createServer().listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>reservation.once("listening",resolve));
  const port=(reservation.address() as net.AddressInfo).port;
  await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  run("initdb",["-D",`${directory}/data`,"-U","key_fixture","-A","trust","--no-locale"]);
  run("pg_ctl",["-D",`${directory}/data`,"-l",`${directory}/postgres.log`,
    "-o",`-h 127.0.0.1 -p ${port} -k ${directory}/socket -F`,"-w","start"]);
  started=true;
  const connectionString=`postgresql://key_fixture@127.0.0.1:${port}/postgres`;
  client=new pg.Client({connectionString,ssl:false});
  observer=new pg.Client({connectionString,ssl:false});
  await client.connect();await observer.connect();
});
after(async()=>{
  await client?.query("ROLLBACK").catch(()=>{});
  await observer?.query("ROLLBACK").catch(()=>{});
  await client?.end().catch(()=>{});await observer?.end().catch(()=>{});
  if(started)run("pg_ctl",["-D",`${directory}/data`,"-m","immediate","-w","stop"]);
  if(directory)await rm(directory,{recursive:true,force:true});
});
const spec=primaryKeyRepairs[0];
async function fixture(target:typeof primaryKeyRepairs[number]=spec){
  await client.query("ROLLBACK;SET search_path=public");
  await observer.query("ROLLBACK;SET search_path=public");
  await client.query(`DROP SCHEMA public CASCADE;CREATE SCHEMA public;
    CREATE TABLE ${target.table}(id ${target.table==="broker_confirmation_settings"?"integer NOT NULL DEFAULT 1":"serial NOT NULL"},payload jsonb,created_at timestamp NOT NULL DEFAULT '2026-01-01');
    CREATE TABLE untouched(id integer PRIMARY KEY,payload text);
    INSERT INTO untouched VALUES(1,'Retain this exact unrelated record');
    INSERT INTO ${target.table}(${target.table==="broker_confirmation_settings"?"id,payload":"payload"})
      SELECT ${target.table==="broker_confirmation_settings"?"n,":""}jsonb_build_object('fixture',n,'detail',repeat(md5(n::text),${target.table==="broker_authority_checks"?45:8}))
      FROM generate_series(1,${target.extra}) n;
    INSERT INTO ${target.table} SELECT * FROM ${target.table};`);
}
async function capture(table=spec.table as string,canonical=false){
  await observer.query("DROP TABLE IF EXISTS pg_temp.expected_before");
  await observer.query(`CREATE TEMP TABLE expected_before AS SELECT ${canonical?"DISTINCT":""} to_jsonb(t) AS payload FROM public.${table} t`);
}
async function unchanged(table=spec.table as string){
  const result=(await observer.query(`SELECT count(*)::int AS differences FROM(
    (SELECT payload FROM pg_temp.expected_before EXCEPT ALL SELECT to_jsonb(t) FROM public.${table} t)
    UNION ALL
    (SELECT to_jsonb(t) FROM public.${table} t EXCEPT ALL SELECT payload FROM pg_temp.expected_before)
  ) d`)).rows[0];
  assert.equal(result.differences,0,"Every full canonical value/multiplicity must be retained");
  assert.deepEqual((await observer.query("SELECT * FROM public.untouched")).rows,
    [{id:1,payload:"Retain this exact unrelated record"}]);
}
async function rejects(pattern:RegExp,connection:Pick<pg.Client,"query">=client){
  await capture();
  const before=(await observer.query("SELECT last_value,is_called FROM public.activities_id_seq")).rows;
  await assert.rejects(repairPrimaryKey(connection,spec),pattern);
  await unchanged();
  assert.deepEqual((await observer.query("SELECT last_value,is_called FROM public.activities_id_seq")).rows,before);
  assert.equal((await observer.query("SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='public.activities'::regclass AND contype='p'")).rows[0].n,0);
}
describe("guarded per-table primary-key repairs",{concurrency:false},()=>{
  for(const target of primaryKeyRepairs){
    test(`${target.migration} ${target.table}: preserve canonical rows, reject duplicate inserts, and safely skip reruns`,async()=>{
      await fixture(target);await capture(target.table,true);
      const sequenceQuery=target.table==="broker_confirmation_settings"
        ?"SELECT pg_get_serial_sequence('public.broker_confirmation_settings','id') AS name"
        :`SELECT last_value,is_called FROM public.${target.table}_id_seq`;
      const before=(await observer.query(sequenceQuery)).rows;
      const result=await repairPrimaryKey(client,target);
      assert.equal(result.skipped,false);assert.equal(result.deleted,target.extra);
      await unchanged(target.table);
      assert.deepEqual((await observer.query(sequenceQuery)).rows,before);
      await assert.rejects(client.query(`INSERT INTO public.${target.table}(id,payload) VALUES(1,'{}')`),
        (error:any)=>error.code==="23505");
      assert.equal((await repairPrimaryKey(client,target)).skipped,true);
      await unchanged(target.table);
    });
  }
  test("migration context is mandatory even if the file is run directly",async()=>{
    await fixture();await capture();
    await assert.rejects(client.query(await readFile(migrationPath(spec),"utf8")),/Guarded per-table/);
    await unchanged();
  });
  test("migration templates cannot reference another table or commit early",async()=>{
    const text=await readFile(migrationPath(spec),"utf8");
    assert.throws(()=>validateRepairMigration(spec,text.replace("FROM public.activities","FROM public.chat_messages")),/migration_sql_differs/);
    assert.throws(()=>validateRepairMigration(spec,text+"\nCOMMIT;"),/migration_sql_differs/);
  });
  test("unreviewed targets and changed delete allowances are rejected",async()=>{
    await fixture();await capture();
    await assert.rejects(repairPrimaryKey(client,{...spec,extra:999} as any),/unreviewed_target/);
    await unchanged();
  });
  test("different versions of the same identity are never merged",async()=>{
    await fixture();
    await client.query("UPDATE activities SET payload='{\"different\":true}' WHERE ctid=(SELECT ctid FROM activities LIMIT 1)");
    await rejects(/conflicting_or_null_identity/);
  });
  test("changed duplicate counts require another audit",async()=>{
    await fixture();await client.query("DELETE FROM activities WHERE ctid=(SELECT ctid FROM activities LIMIT 1)");
    await rejects(/duplicate_allowance_changed/);
  });
  test("nullable identity definitions are not silently modified",async()=>{
    await fixture();await client.query("ALTER TABLE activities ALTER COLUMN id DROP NOT NULL");
    await rejects(/unexpected_id_definition/);
  });
  test("lagging sequences are detected but not advanced",async()=>{
    await fixture();await client.query("SELECT setval('activities_id_seq',1,true)");
    await rejects(/sequence_behind_requires_separate_review/);
  });
  test("unexpected delete triggers abort before they can run",async()=>{
    await fixture();
    await client.query(`CREATE FUNCTION fixture_delete() RETURNS trigger LANGUAGE plpgsql AS
      $$BEGIN RAISE EXCEPTION 'MUST NOT RUN';END$$;
      CREATE TRIGGER fixture_delete BEFORE DELETE ON activities FOR EACH ROW EXECUTE FUNCTION fixture_delete()`);
    await rejects(/unexpected_relation_or_side_effects/);
  });
  test("row security is not bypassed",async()=>{
    await fixture();await client.query("ALTER TABLE activities ENABLE ROW LEVEL SECURITY");
    await rejects(/unexpected_relation_or_side_effects/);
  });
  test("incoming foreign references cause a stop, not cascading deletion",async()=>{
    await fixture();
    await client.query(`ALTER TABLE activities ADD COLUMN fixture_key serial UNIQUE;
      CREATE TABLE child(parent integer REFERENCES activities(fixture_key));INSERT INTO child VALUES(1)`);
    await rejects(/unexpected_relation_or_side_effects/);
    assert.equal((await observer.query("SELECT count(*)::int AS n FROM child")).rows[0].n,1);
  });
  test("occupied primary-key index names are not dropped or replaced",async()=>{
    await fixture();await client.query("CREATE INDEX activities_pkey ON activities(id)");
    await rejects(/primary_key_index_name_occupied/);
  });
  test("active readers cause immediate NOWAIT failure rather than a queued exclusive lock",async()=>{
    await fixture();await capture();
    await observer.query("BEGIN;LOCK TABLE activities IN ACCESS SHARE MODE");
    try{await assert.rejects(repairPrimaryKey(client,spec),(e:any)=>e.code==="55P03");}
    finally{await observer.query("ROLLBACK");}
    await unchanged();
  });
  for(const corruption of ["UPDATE public.activities SET payload='{\"corrupt\":true}' WHERE id=1",
    "ALTER TABLE public.activities ALTER COLUMN created_at SET DEFAULT '2026-02-01'"]){
    test(`post-change validation rolls back ${corruption.startsWith("UPDATE")?"canonical":"schema"} corruption`,async()=>{
      await fixture();
      const text=await readFile(migrationPath(spec),"utf8");
      const injected={query:async(sql:string,values?:unknown[])=>{
        const result=await client.query(sql,values);
        if(sql===text)await client.query(corruption);
        return result;
      }} as Pick<pg.Client,"query">;
      await rejects(/canonical_values_changed|unrelated_schema_changed/,injected);
    });
  }
});
