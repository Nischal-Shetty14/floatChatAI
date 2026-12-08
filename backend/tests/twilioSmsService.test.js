import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createTwilioAlertSender, createTwilioSmsService, verifyTwilioWebhookSignature } from '../twilioService.js';

const config = {
  TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
  TWILIO_AUTH_TOKEN: 'mock-auth-token-never-sent-to-client',
  TWILIO_PHONE_NUMBER: '+14155550100',
  TWILIO_STATUS_CALLBACK_URL: 'https://floatchat.example/api/sms/twilio-status'
};

const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function validTwilioMocks({ accountType = 'Full', senderFound = true, smsEnabled = true, messageStatus = 'queued', messageBody = 'Actual test message' } = {}) {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('/IncomingPhoneNumbers.json')) return jsonResponse(200, {
      incoming_phone_numbers: senderFound ? [{ phone_number: config.TWILIO_PHONE_NUMBER, capabilities: { sms: smsEnabled } }] : []
    });
    if (new RegExp(`/Accounts/${config.TWILIO_ACCOUNT_SID}\\.json$`).test(String(url))) return jsonResponse(200, { type: accountType, status: 'active' });
    if (accountType === 'Trial' && messageBody !== 'sms_event_notifications') return jsonResponse(400, { code: 572006, message: 'Invalid template name. Custom message bodies are not supported on trial accounts.' });
    return jsonResponse(201, { sid: `SM${'b'.repeat(32)}`, status: messageStatus, body: messageBody === 'sms_event_notifications' ? 'Reminder: Your event starts tonight at 7 PM at the scheduled venue. Show this message at the gate. Test message from Twilio.' : messageBody });
  };
  return { requests, fetchImpl };
}

test('submits a custom body to one E.164 recipient and reports delivery as pending', async () => {
  const { requests, fetchImpl } = validTwilioMocks();
  const persisted = [];
  const service = createTwilioSmsService({ env: config, fetchImpl, recordDispatch: (entry) => persisted.push(entry) });
  const result = await service.send({ to: '9876543210', message: 'Actual cyclone alert details', recipientName: 'Mock citizen' });
  assert.equal(result.success, true);
  assert.equal(result.submissionStatus, 'accepted');
  assert.equal(result.twilioStatus, 'queued');
  assert.equal(result.deliveryStatus, 'pending');
  assert.equal(requests.length, 3);
  assert.equal(requests[2].options.method, 'POST');
  const body = new URLSearchParams(requests[2].options.body);
  assert.equal(body.get('To'), '+919876543210');
  assert.equal(body.get('From'), config.TWILIO_PHONE_NUMBER);
  assert.equal(body.get('Body'), 'Actual cyclone alert details');
  assert.equal(body.get('StatusCallback'), config.TWILIO_STATUS_CALLBACK_URL);
  assert.equal(persisted[0].status, 'queued');
  assert.equal(JSON.stringify(result).includes(config.TWILIO_AUTH_TOKEN), false);
});

test('formats automated alerts and uses the configured default recipient through Twilio', async () => {
  const calls = [];
  const send = createTwilioAlertSender({
    defaultRecipient: '+919876543210',
    sendSms: async (message) => {
      calls.push(message);
      return { success: true, sid: `SM${'d'.repeat(32)}`, twilioStatus: 'queued' };
    }
  });
  const result = await send({ message: 'Pressure surge detected', buoyName: 'FC-PAC-01', severity: 'CRITICAL' });

  assert.equal(calls[0].to, '+919876543210');
  assert.equal(calls[0].message, 'FloatChat AI Alert [CRITICAL]: Buoy FC-PAC-01 - Pressure surge detected');
  assert.equal(result.mode, 'TWILIO_SMS');
  assert.equal(result.status, 'queued');
});

test('submits custom SMS on a trial account and surfaces Twilio\'s actual restriction error', async () => {
  const { requests, fetchImpl } = validTwilioMocks({ accountType: 'Trial' });
  const service = createTwilioSmsService({ env: config, fetchImpl, recordDispatch: () => {} });
  const result = await service.send({ to: '+919876543210', message: 'Custom scenario alert' });
  assert.equal(result.success, false);
  assert.equal(result.submissionStatus, 'rejected');
  assert.match(result.error, /Twilio trial restriction: Twilio error 572006/);
  assert.equal(requests.some((request) => request.options.method === 'POST'), true);
});

test('allows Twilio trial sender to be absent from active-number inventory and submits its approved template key', async () => {
  const { requests, fetchImpl } = validTwilioMocks({ accountType: 'Trial', senderFound: false, messageBody: 'sms_event_notifications' });
  const service = createTwilioSmsService({ env: config, fetchImpl, recordDispatch: () => {} });
  const readiness = await service.verifyConfiguration();
  assert.equal(readiness.ready, true);
  assert.equal(readiness.trialSenderNotListed, true);

  const result = await service.send({ to: '+919876543210', message: 'sms_event_notifications' });
  assert.equal(result.success, true);
  assert.equal(new URLSearchParams(requests.at(-1).options.body).get('Body'), 'sms_event_notifications');
  assert.equal(result.message, 'Reminder: Your event starts tonight at 7 PM at the scheduled venue. Show this message at the gate. Test message from Twilio.');
});

test('uses the recipient-specific trial sender from configuration', async () => {
  const recipient = '+919876543210';
  const assignedSender = '+14155550101';
  const { requests, fetchImpl } = validTwilioMocks({ accountType: 'Trial', senderFound: false, messageBody: 'sms_event_notifications' });
  const service = createTwilioSmsService({
    env: { ...config, TWILIO_TRIAL_SENDER_MAP: JSON.stringify({ [recipient]: assignedSender }) },
    fetchImpl,
    recordDispatch: () => {}
  });

  const result = await service.send({ to: recipient, message: 'sms_event_notifications' });
  assert.equal(result.success, true);
  assert.equal(new URLSearchParams(requests.at(-1).options.body).get('From'), assignedSender);
});

test('explains trial sender assignment errors with the mapping setting', async () => {
  const { fetchImpl } = validTwilioMocks({ accountType: 'Trial', senderFound: false });
  const rejectedFetch = async (url, options = {}) => {
    if (String(url).includes('/IncomingPhoneNumbers.json') || new RegExp(`/Accounts/${config.TWILIO_ACCOUNT_SID}\\.json$`).test(String(url))) return fetchImpl(url, options);
    return jsonResponse(400, { code: 572003, message: 'The From number is not assigned to this verified messaging recipient.' });
  };
  const service = createTwilioSmsService({ env: config, fetchImpl: rejectedFetch, recordDispatch: () => {} });
  const result = await service.send({ to: '+919876543210', message: 'sms_event_notifications' });

  assert.equal(result.success, false);
  assert.match(result.error, /TWILIO_TRIAL_SENDER_MAP/);
});

test('refuses a sender not verified as SMS-capable and does not submit messages', async () => {
  for (const mockOptions of [{ senderFound: false }, { smsEnabled: false }]) {
    const { requests, fetchImpl } = validTwilioMocks(mockOptions);
    const service = createTwilioSmsService({ env: config, fetchImpl, recordDispatch: () => {} });
    const readiness = await service.verifyConfiguration();
    assert.equal(readiness.ready, false);
    assert.match(readiness.reason, /SMS-capable/);
    assert.equal(requests.some((request) => request.options.method === 'POST'), false);
  }
});

test('rejects malformed recipients and missing callback configuration without provider calls', async () => {
  let calls = 0;
  const service = createTwilioSmsService({ env: config, fetchImpl: async () => { calls += 1; }, recordDispatch: () => {} });
  const invalidRecipient = await service.send({ to: '12345', message: 'Mock alert' });
  assert.equal(invalidRecipient.success, false);
  assert.match(invalidRecipient.error, /valid Indian mobile/);
  const missingCallback = await createTwilioSmsService({ env: { ...config, TWILIO_STATUS_CALLBACK_URL: '' }, fetchImpl: async () => { calls += 1; }, recordDispatch: () => {} }).verifyConfiguration();
  assert.equal(missingCallback.ready, false);
  assert.match(missingCallback.reason, /TWILIO_STATUS_CALLBACK_URL/);
  assert.equal(calls, 0);
});

test('surfaces Twilio API rejection details without exposing credentials', async () => {
  const { fetchImpl } = validTwilioMocks();
  let calls = 0;
  const rejectedFetch = async (url, options = {}) => {
    calls += 1;
    if (String(url).includes('/IncomingPhoneNumbers.json') || new RegExp(`/Accounts/${config.TWILIO_ACCOUNT_SID}\\.json$`).test(String(url))) return fetchImpl(url, options);
    return jsonResponse(400, { message: 'Invalid To phone number for Trial mode', code: 14111 });
  };
  const service = createTwilioSmsService({ env: config, fetchImpl: rejectedFetch, recordDispatch: () => {} });
  const result = await service.send({ to: '+919876543210', message: 'Mock alert' });
  assert.equal(result.success, false);
  assert.match(result.error, /Invalid To phone number/);
  assert.equal(calls, 3);
  assert.equal(JSON.stringify(result).includes(config.TWILIO_AUTH_TOKEN), false);
});

test('validates Twilio webhook signatures against the configured URL and parameters', () => {
  const url = config.TWILIO_STATUS_CALLBACK_URL;
  const params = { AccountSid: config.TWILIO_ACCOUNT_SID, MessageSid: `SM${'c'.repeat(32)}`, MessageStatus: 'delivered' };
  let payload = url;
  for (const key of Object.keys(params).sort()) payload += `${key}${params[key]}`;
  const signature = crypto.createHmac('sha1', config.TWILIO_AUTH_TOKEN).update(payload).digest('base64');
  assert.equal(verifyTwilioWebhookSignature({ url, params, signature, authToken: config.TWILIO_AUTH_TOKEN }), true);
  assert.equal(verifyTwilioWebhookSignature({ url: `${url}/wrong`, params, signature, authToken: config.TWILIO_AUTH_TOKEN }), false);
});
