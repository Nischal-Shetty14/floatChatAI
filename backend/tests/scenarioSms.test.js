import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScenarioSmsMessage, isRelevantScenario, sendScenarioSmsOnce, TWILIO_EVENT_NOTIFICATION_MESSAGE, TWILIO_EVENT_NOTIFICATION_TEMPLATE } from '../scenarioSms.js';
import { normalizeIndianMobile } from '../phoneNumbers.js';

const scenario = {
  key: 'cyclone-test', type: 'CYCLONE', name: 'Cyclone Test', severity: 'HIGH',
  affectedLocation: 'Chennai coast', affectedSectors: ['North Sector'],
  instructions: 'Move to high ground.', timestamp: '2026-10-15T10:00:00.000Z', windSpeedKph: 160
};

test('normalizes valid Indian mobile numbers to E.164 and rejects invalid values', () => {
  assert.equal(normalizeIndianMobile('9876543210'), '+919876543210');
  assert.equal(normalizeIndianMobile('+91 98765-43210'), '+919876543210');
  assert.equal(normalizeIndianMobile('919876543210'), '+919876543210');
  assert.equal(normalizeIndianMobile('1234567890'), null);
  assert.equal(normalizeIndianMobile('987654321'), null);
  assert.equal(normalizeIndianMobile('+14155552671'), null);
});

test('scenario SMS uses the fixed Twilio Event Notifications message', () => {
  assert.equal(isRelevantScenario(scenario), true);
  assert.equal(isRelevantScenario({ type: 'EARTHQUAKE' }), false);
  assert.equal(buildScenarioSmsMessage(scenario), TWILIO_EVENT_NOTIFICATION_TEMPLATE);
  assert.equal(TWILIO_EVENT_NOTIFICATION_MESSAGE, 'Reminder: Your event starts tonight at 7 PM at the scheduled venue. Show this message at the gate. Test message from Twilio.');
  assert.equal(buildScenarioSmsMessage({ ...scenario, isSimulated: true }), TWILIO_EVENT_NOTIFICATION_TEMPLATE);
  assert.throws(() => buildScenarioSmsMessage({ type: 'EARTHQUAKE' }), /only for cyclone and coastal/);
});

test('duplicate confirmed requests run only once', async () => {
  let calls = 0;
  const send = async () => { calls += 1; return { success: true }; };
  const [first, duplicate] = await Promise.all([
    sendScenarioSmsOnce({ key: 'scenario-test-user:request-0001', send }),
    sendScenarioSmsOnce({ key: 'scenario-test-user:request-0001', send })
  ]);
  assert.deepEqual(first, duplicate);
  assert.equal(calls, 1);
});
