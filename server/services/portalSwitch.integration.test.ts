import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import { randomUUID } from 'node:crypto';
import { pool } from '../db';
import { createExternalAccess } from './externalAccess';
import { registerUnifiedAuth } from '../routes/unifiedAuth';
import { activationPaused, registerExternalAccessRoutes } from '../routes/externalAccess';
import { registerBrokerPortalRoutes } from '../routes/brokerPortal';
import { registerClientApiRoutes } from '../routes/clientApi';

test('production invitation maintenance defaults closed and requires explicit reopening',()=>{
  assert.equal(activationPaused('production'),true);
  assert.equal(activationPaused('production','invalid'),true);
  assert.equal(activationPaused('production','open'),true);
});

test('invitation activation separates consecutive browser identities', {timeout:90000}, async t=>{
  assert.equal((await pool.query('select current_user as actor')).rows[0].actor,'incident_test');
  const admin = `switch-${randomUUID()}`;
  const password='Only-for-disposable-testing-817!';
  await pool.query("insert into users(id,email,status,role) values($1,$2,'active','admin')",[admin,`${admin}@example.invalid`]);
  let token='';
  const access=createExternalAccess(async data=>{token=data.token;return true});
  const app=express();app.use(express.json(),session({secret:randomUUID(),resave:false,saveUninitialized:false}));
  const deny:express.RequestHandler=(_req,res)=>{res.sendStatus(401)};
  registerUnifiedAuth(app,deny);registerExternalAccessRoutes(app,deny);
  const deps={requireAuth:deny,requireSubmissionAccess:deny,requireInvoiceRead:deny,canAccessInvoice:async()=>false};
  registerClientApiRoutes(app,deps as any);registerBrokerPortalRoutes(app,deps);
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  t.after(async()=>{server.close();await pool.end()});
  const origin=`http://127.0.0.1:${(server.address() as any).port}`;
  const jar=new Map<string,string>();
  async function visit(path:string,body?:unknown,headers:Record<string,string>={}){
    const cookie=Array.from(jar).filter(([key])=>key!=='tpf_broker_session'||path.startsWith('/api/broker/')).map(([k,v])=>`${k}=${v}`).join('; ');
    const r=await fetch(origin+path,{method:body?'POST':'GET',headers:{cookie,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    for(const line of r.headers.getSetCookie()){const [key,value]=line.split(';')[0].split('=');if(value)jar.set(key,value);else jar.delete(key)}
    return r;
  }
  for(const [n,role] of (['carrier','broker','carrier','carrier','broker','broker'] as const).entries()){
    const email=`${n}-${admin}@example.invalid`;
    const company=(await pool.query(role==='carrier'?"insert into clients(name,status) values($1,'active') returning id":"insert into brokers(name,contact_person,email,phone,status) values($1,'Test','switch@example.invalid','5550101111','active') returning id",[`${admin}-${n}`])).rows[0].id;
    await access.issue(role,company,email,admin);
    const before=jar.get('connect.sid');
    const previousRole = (await visit('/api/auth/session')).status;
    if(n===1 || n===2 || n===3 || n===5) assert.equal(previousRole,200);
    const data={token,password,displayName:'Test Representative'};
    if(n<=2){
      const original=process.env.PORTAL_INVITATION_ACTIVATION;
      const prior=await (await visit('/api/auth/session')).json();
      try {
        process.env.PORTAL_INVITATION_ACTIVATION='paused';
        for(const result of [await visit('/api/auth/invitation'),await visit('/api/auth/invitation',{token}),await visit('/api/auth/activate',data)]){
          assert.equal(result.status,503);
          assert.equal(result.headers.get('cache-control'),'no-store');
          assert.equal(result.headers.get('retry-after'),'900');
          assert.equal(result.headers.getSetCookie().length,0);
          assert.equal((await result.json()).code,'INVITATION_ACTIVATION_PAUSED');
        }
        assert.deepEqual(await (await visit('/api/auth/session')).json(),prior);
        if(n>0)assert.equal((await visit(n===1?'/api/client/profile':'/api/broker/me')).status,200);
        t.diagnostic(`paused ${role}: inspection and activation 503, current identity unchanged`);
      } finally {
        if(original===undefined)delete process.env.PORTAL_INVITATION_ACTIVATION;
        else process.env.PORTAL_INVITATION_ACTIVATION=original;
      }
      assert.equal((await visit('/api/auth/invitation',{token})).status,200);
    }
    if(n===1)assert.equal((await visit('/api/auth/activate',{...data,role:'carrier',companyId:company})).status,400);
    assert.equal((await visit('/api/auth/activate',data)).status,201);
    const state=await visit('/api/auth/session');
    const profile=await visit('/api/client/profile');
    const me=await visit('/api/broker/me');
    t.diagnostic(`activation ${n+1} ${role}: session ${state.status}, carrier ${profile.status}, broker ${me.status}`);
    assert.deepEqual([state.status,profile.status,me.status],[401,401,401]);
    assert.equal(jar.has('tpf_broker_session'),false);
    assert.equal(jar.has('connect.sid'),false);
    const login=await visit('/api/auth/login',{username:email,password},n===3?{Origin:'capacitor://localhost'}:{});
    assert.equal(login.status,200);assert.ok(jar.get('connect.sid') && jar.get('connect.sid')!==before);
    const identity=(await login.json()).identity;assert.equal(identity.role,role);assert.equal(identity.companyId,company);
    const refreshed=await (await visit('/api/auth/session')).json();
    assert.equal(refreshed.companyId,company);assert.equal(refreshed.id,identity.id);
    assert.equal(refreshed.role,role);
    const own=await (await visit(role==='carrier'?'/api/client/profile?carrierId=0':'/api/broker/me?brokerId=0')).json();
    assert.equal((own.user??own).id,identity.id);assert.equal((own.user??own).companyName,`${admin}-${n}`);
    assert.equal((await visit(role==='carrier'?'/api/broker/invoices':'/api/client/dashboard')).status,401);
    const home=role==='carrier'?'/api/client/bootstrap':'/api/broker/bootstrap';
    const snapshot=await visit(home);
    assert.equal(snapshot.status,200);
    assert.match(snapshot.headers.get('cache-control')??'',/no-store/);
    const entry=await snapshot.json();
    assert.equal((entry.profile??entry.session.user).id,identity.id);
    assert.equal((entry.submissions??entry.invoices).pageSize,15);
    assert.equal((await visit(role==='carrier'?'/api/broker/bootstrap':'/api/client/bootstrap')).status,401);
    const beforeLogin=jar.get('connect.sid');
    if(n===3 || n===5){
      const relogin=await visit('/api/auth/login',{username:email,password});
      assert.equal(relogin.status,200);
      assert.ok(jar.get('connect.sid')!==beforeLogin, 'Successful login rotates the session');
      const current=role==='broker'?await (await visit('/api/broker/me')).json():own;
      const beforeExit=new Map(jar);
      assert.equal((await visit(role==='carrier'?'/api/client/logout':'/api/broker/logout',{},current.csrfToken?{'X-Broker-CSRF':current.csrfToken}:{})).status,200);
      assert.equal((await visit('/api/auth/session')).status,401);
      for(const [key,value] of beforeExit)jar.set(key,value);
      assert.equal((await visit(home)).status,401);
      jar.clear();
      assert.equal((await visit(role==='carrier'?'/api/client/profile':'/api/broker/me')).status,401);
    }
  }
});
