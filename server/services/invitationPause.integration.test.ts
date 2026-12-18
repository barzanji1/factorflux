import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import session from 'express-session';
import { randomUUID } from 'node:crypto';
import { pool } from '../db';
import { createExternalAccess } from './externalAccess';
import { activationPaused, registerExternalAccessRoutes } from '../routes/externalAccess';
import { activationPause } from '../../shared/invitation-maintenance';

test('activation defaults closed even with a legacy open setting', () => {
  for (const policy of [undefined, 'paused', 'open', 'unknown']) {
    assert.equal(activationPaused('production', policy), true);
  }
});

test('verified web reopening leaves bundled native activation paused', () => {
  const host = 'portal.example.invalid';
  const paused = (origin?: string) => activationPaused('production', 'verified-web', origin, host);
  assert.equal(paused(`https://${host}`), false);
  for (const origin of [undefined, 'null', 'capacitor://localhost', 'https://localhost', 'http://localhost', 'https://other.example.invalid']) {
    assert.equal(paused(origin), true);
  }
  assert.equal(activationPaused('production', 'paused', `https://${host}`, host), true);
});

test('maintenance blocks both invitation roles without consuming tokens or ending sessions', async t => {
  assert.equal((await pool.query('select current_user as actor')).rows[0].actor, 'incident_test');
  const original = process.env.PORTAL_INVITATION_ACTIVATION;
  process.env.PORTAL_INVITATION_ACTIVATION = 'paused';
  const app = express();
  app.use(express.json(), session({secret: randomUUID(), resave: false, saveUninitialized: false}));
  app.get('/fixture', (req, res) => {
    const state = req.session as typeof req.session & { marker?: string };
    state.marker ??= randomUUID();
    res.json({marker: state.marker});
  });
  registerExternalAccessRoutes(app, (_req, res) => { res.sendStatus(401); });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    if (original === undefined) delete process.env.PORTAL_INVITATION_ACTIVATION;
    else process.env.PORTAL_INVITATION_ACTIVATION = original;
    server.close();
    await pool.end();
  });
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const initial = await fetch(base + '/fixture');
  const cookie = initial.headers.getSetCookie()[0].split(';')[0];
  const saved = await initial.json();
  const admin = randomUUID();
  await pool.query("INSERT INTO users(id,email,status,role) VALUES($1,$2,'active','admin')", [admin, `${admin}@example.invalid`]);
  let token = '';
  const access = createExternalAccess(async data => { token = data.token; return true; });
  for (const role of ['carrier', 'broker'] as const) {
    const email = `${role}-${admin}@example.invalid`;
    const company = (await pool.query(role === 'carrier'
      ? "INSERT INTO clients(name,status) VALUES($1,'active') RETURNING id"
      : "INSERT INTO brokers(name,contact_person,email,phone,status) VALUES($1,'Fixture','test@example.invalid','5550101111','active') RETURNING id", [role + admin])).rows[0].id;
    await access.issue(role, company, email, admin);
    const before = await access.inspect(token);
    for (const [method, route] of [['GET','invitation'], ['POST','invitation'], ['POST','activate']]) {
      const response = await fetch(`${base}/api/auth/${route}`, {
        method, headers: {cookie, 'Content-Type':'application/json'},
        body: method === 'POST' ? JSON.stringify({token, displayName:'Test', password:randomUUID()}) : undefined,
      });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), activationPause);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('retry-after'), '900');
      assert.equal(response.headers.getSetCookie().length, 0);
    }
    assert.deepEqual(await access.inspect(token), before);
    assert.deepEqual(await (await fetch(base+'/fixture', {headers:{cookie}})).json(), saved);
  }
});
