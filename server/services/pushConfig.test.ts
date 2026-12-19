import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { notificationRuntime, pushReadiness } from './pushConfig';
import { deliverUnifiedPush } from './unifiedNotifications';
import { deliverClientPush } from './clientPush';

test('Production push requires matching Admin and Web projects; enrollment is independent of live sending', async () => {
  const original = process.env;
  const app = initializeApp({ projectId: 'fixture-only' });
  try {
    process.env = { ...original, NODE_ENV: 'production', PUSH_ENVIRONMENT: 'production',
      PUSH_FIREBASE_PROJECT_ID: 'different-project', UNIFIED_NOTIFICATIONS_ENABLED: 'true', UNIFIED_PUSH_LIVE_ENABLED: 'false' };
    assert.equal(notificationRuntime().enabled, false);
    process.env.PUSH_FIREBASE_PROJECT_ID = 'fixture-only';
    assert.equal(notificationRuntime().enabled, true);
    assert.equal(notificationRuntime().live, false);
    assert.equal(await deliverUnifiedPush(), false);
    assert.equal(await deliverClientPush(), false);
    assert.equal(pushReadiness().liveExplicitlyOff, true);
    assert.equal(pushReadiness().projectMatches, false);
    delete process.env.UNIFIED_PUSH_LIVE_ENABLED;
    assert.equal(pushReadiness().registrationEnabled, false);
    assert.equal(pushReadiness().deliveryEnabled, false);
    assert.equal(await deliverUnifiedPush(), false);
    assert.equal(await deliverClientPush(), false);
    process.env.UNIFIED_PUSH_LIVE_ENABLED = 'false';
    process.env.UNIFIED_NOTIFICATIONS_ENABLED = 'false';
    assert.equal(notificationRuntime().enabled, false);
    assert.equal(notificationRuntime().live, false);
  } finally {
    process.env = original;
    await deleteApp(app);
  }
});

test('Web push readiness reports field codes, not configuration values', async () => {
  const original = process.env;
  const point = (await import('node:crypto')).createECDH('prime256v1').generateKeys().toString('base64url');
  const base = { ...original, PUSH_ENVIRONMENT: 'development', PUSH_FIREBASE_PROJECT_ID: 'test',
    PUSH_WEB_API_KEY: 'AIza' + 'x'.repeat(35), PUSH_WEB_APP_ID: '1:345:web:abcde',
    PUSH_WEB_SENDER_ID: '345', PUSH_WEB_VAPID_KEY: point };
  try {
    process.env = { ...base, PUSH_WEB_APP_ID: ` "${base.PUSH_WEB_APP_ID}" `, PUSH_WEB_SENDER_ID: ' 345 ' };
    assert.equal(pushReadiness().webConfigValid, true);
    assert.equal(pushReadiness().webFields.appId, 'OK_UNQUOTED');
    assert.equal(pushReadiness().webFields.messagingSenderId, 'OK_TRIMMED');
    for (const [key, input, field, reason] of [
      ['PUSH_WEB_API_KEY', '', 'apiKey', 'EMPTY'],
      ['PUSH_WEB_API_KEY', 'bad', 'apiKey', 'API_KEY_FORMAT'],
      ['PUSH_WEB_SENDER_ID', '3 45', 'messagingSenderId', 'SENDER_NOT_NUMERIC'],
      ['PUSH_WEB_APP_ID', '1:345:ios:abc', 'appId', 'APP_ID_FORMAT'],
      ['PUSH_WEB_APP_ID', '1:346:web:abc', 'appId', 'APP_SENDER_MISMATCH'],
      ['PUSH_WEB_VAPID_KEY', point.slice(1), 'vapidKey', 'VAPID_LENGTH'],
      ['PUSH_WEB_VAPID_KEY', point+'!', 'vapidKey', 'VAPID_BASE64URL'],
      ['PUSH_WEB_VAPID_KEY', 'A'.repeat(87), 'vapidKey', 'VAPID_UNCOMPRESSED_POINT_REQUIRED'],
      ['PUSH_WEB_VAPID_KEY', 'BA'+'A'.repeat(85), 'vapidKey', 'VAPID_INVALID_P256_POINT'],
    ] as const) {
      process.env = { ...base, [key]: input };
      const status = pushReadiness();
      assert.equal(status.webConfigValid, false);
      assert.equal(status.webFields[field], reason);
      assert.equal(status.deliveryEnabled, false);
      for (const value of [point, base.PUSH_WEB_APP_ID, base.PUSH_WEB_API_KEY]) assert.ok(!JSON.stringify(status).includes(value));
    }
    delete process.env.PUSH_WEB_APP_ID;
    assert.equal(pushReadiness().webFields.appId, 'MISSING');
  } finally { process.env = original; }
});
