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
