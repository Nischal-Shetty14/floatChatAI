import dotenv from 'dotenv';
import crypto from 'node:crypto';
import { loadTwilioConfig } from './secrets.js';
import { getTwilioSmsConfig } from './config.js';
import { normalizeIndianMobile } from './phoneNumbers.js';

dotenv.config();

const whatsappLogs = [];

const e164Pattern = /^\+[1-9]\d{7,14}$/;

function parseTrialSenderMap(rawValue) {
  if (!rawValue) return { senders: {}, error: null };
  try {
    const parsed = JSON.parse(rawValue);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected a JSON object.');
    }

    const senders = {};
    for (const [recipientValue, senderValue] of Object.entries(parsed)) {
      const recipient = normalizeIndianMobile(recipientValue);
      const sender = String(senderValue || '').trim();
      if (!recipient || !e164Pattern.test(sender)) {
        throw new Error('Recipient and sender entries must be valid E.164 phone numbers.');
      }
      senders[recipient] = sender;
    }
    return { senders, error: null };
  } catch {
    return {
      senders: {},
      error: 'TWILIO_TRIAL_SENDER_MAP must be a JSON object mapping recipient E.164 numbers to sender E.164 numbers.'
    };
  }
}

function readSmsConfig(env = process.env) {
  const values = env === process.env ? getTwilioSmsConfig() : {
    accountSid: String(env.TWILIO_ACCOUNT_SID || '').trim(),
    authToken: String(env.TWILIO_AUTH_TOKEN || '').trim(),
    phoneNumber: String(env.TWILIO_PHONE_NUMBER || '').trim(),
    trialSenderMap: String(env.TWILIO_TRIAL_SENDER_MAP || '').trim(),
    statusCallbackUrl: String(env.TWILIO_STATUS_CALLBACK_URL || '').trim()
  };
  return values;
}

export function getTwilioSmsConfigurationStatus(env = process.env) {
  const config = readSmsConfig(env);
  const accountSidValid = /^AC[\da-f]{32}$/i.test(config.accountSid);
  const phoneNumberValid = e164Pattern.test(config.phoneNumber);
  return {
    accountSidConfigured: accountSidValid,
    authTokenConfigured: Boolean(config.authToken),
    phoneNumberConfigured: phoneNumberValid,
    callbackConfigured: validCallbackUrl(config.statusCallbackUrl),
    smsConfigured: Boolean(accountSidValid && config.authToken && phoneNumberValid && validCallbackUrl(config.statusCallbackUrl))
  };
}

function validCallbackUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function twilioApiError(data, status) {
  const message = data?.message || data?.detail || `Request rejected (HTTP ${status}).`;
  const code = data?.code || data?.error_code;
  return code ? `Twilio error ${code}: ${message}` : `Twilio: ${message}`;
}

export { normalizeIndianMobile } from './phoneNumbers.js';

export function verifyTwilioWebhookSignature({ url, params, signature, authToken }) {
  if (!url || !signature || !authToken || !params || typeof params !== 'object') return false;
  let payload = String(url);
  for (const key of Object.keys(params).sort()) {
    const values = Array.isArray(params[key]) ? [...params[key]].sort() : [params[key]];
    for (const value of values) payload += `${key}${value ?? ''}`;
  }
  const expected = crypto.createHmac('sha1', authToken).update(payload, 'utf8').digest('base64');
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(String(signature));
  return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

export function createTwilioSmsService({ env = process.env, fetchImpl = (...args) => globalThis.fetch(...args), recordDispatch = null } = {}) {
  let readinessCache = null;
  let readinessAt = 0;

  function persist(entry) {
    const dispatch = {
      message: entry.message,
      channel: 'sms',
      recipientPhone: entry.recipient,
      recipientName: entry.recipientName || 'Registered user',
      status: entry.status || 'failed',
      providerSid: entry.sid || null,
      errorMessage: entry.error || null,
      mode: 'TWILIO_SMS',
      incidentId: entry.incidentId || null,
      isSimulated: entry.isSimulated ? 1 : 0
    };
    try {
      if (recordDispatch) recordDispatch(dispatch);
      else import('./db.js').then(({ recordAlert: save }) => save(dispatch)).catch((error) => console.error('Failed to persist Twilio SMS log:', error.message));
    } catch (error) {
      console.error('Failed to persist Twilio SMS log:', error.message);
    }
    return dispatch;
  }

  async function verifyConfiguration({ force = false } = {}) {
    const config = readSmsConfig(env);
    const missing = [];
    if (!config.accountSid || !/^AC[\da-f]{32}$/i.test(config.accountSid)) missing.push('TWILIO_ACCOUNT_SID');
    if (!config.authToken) missing.push('TWILIO_AUTH_TOKEN');
    if (!normalizeIndianMobile(config.phoneNumber) && !e164Pattern.test(config.phoneNumber)) missing.push('TWILIO_PHONE_NUMBER (valid E.164 format required)');
    if (!validCallbackUrl(config.statusCallbackUrl)) missing.push('TWILIO_STATUS_CALLBACK_URL (public HTTPS URL required for delivery tracking)');
    if (missing.length) return { ready: false, reason: `Twilio SMS configuration is incomplete: ${missing.join(', ')}.` };
    if (!force && readinessCache && Date.now() - readinessAt < 60_000) return readinessCache;

    const authorization = `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`;
    try {
      const accountResponse = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}.json`, { headers: { Authorization: authorization } });
      const account = await accountResponse.json().catch(() => ({}));
      if (!accountResponse.ok) return { ready: false, reason: twilioApiError(account, accountResponse.status) };
      const trialAccount = String(account.type || '').toLowerCase() === 'trial';

      const senderUrl = new URL(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/IncomingPhoneNumbers.json`);
      senderUrl.searchParams.set('PhoneNumber', config.phoneNumber);
      const senderResponse = await fetchImpl(senderUrl, { headers: { Authorization: authorization } });
      const senderData = await senderResponse.json().catch(() => ({}));
      if (!senderResponse.ok) return { ready: false, reason: twilioApiError(senderData, senderResponse.status) };
      const sender = (senderData.incoming_phone_numbers || []).find((item) => item.phone_number === config.phoneNumber);
      if ((!sender && !trialAccount) || (sender && sender.capabilities?.sms !== true)) {
        return { ready: false, reason: 'The configured Twilio sender is not an SMS-capable number on this account.' };
      }
      readinessCache = {
        ready: true,
        accountType: account.type || 'Full',
        trialRestricted: trialAccount,
        trialSenderNotListed: trialAccount && !sender,
        trialWarning: trialAccount ? 'This is a Twilio trial account. Twilio may reject custom message bodies; its actual response will be shown.' : null
      };
      readinessAt = Date.now();
      return readinessCache;
    } catch (error) {
      return { ready: false, reason: `Could not verify Twilio account and SMS sender: ${error.message || 'network request failed'}. No SMS was sent.` };
    }
  }

  async function send({ to, message, recipientName, incidentId = null, isSimulated = false }) {
    const config = readSmsConfig(env);
    const recipient = normalizeIndianMobile(to);
    const body = String(message || '').trim();
    if (!recipient) return { success: false, submissionStatus: 'not_submitted', deliveryStatus: 'not_submitted', error: 'Recipient is not a valid Indian mobile number.' };
    if (!body || body.length > 1500) return { success: false, submissionStatus: 'not_submitted', deliveryStatus: 'not_submitted', error: 'Alert message must contain 1–1500 characters.' };

    const readiness = await verifyConfiguration();
    if (!readiness.ready) return { success: false, submissionStatus: 'not_submitted', deliveryStatus: 'not_submitted', error: readiness.reason };
    const trialSenderMap = parseTrialSenderMap(config.trialSenderMap);
    if (readiness.trialRestricted && trialSenderMap.error) {
      return { success: false, submissionStatus: 'not_submitted', deliveryStatus: 'not_submitted', error: trialSenderMap.error };
    }
    const fromNumber = readiness.trialRestricted
      ? trialSenderMap.senders[recipient] || config.phoneNumber
      : config.phoneNumber;
    const form = new URLSearchParams({ To: recipient, From: fromNumber, Body: body, StatusCallback: config.statusCallbackUrl });
    const authorization = `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`;
    try {
      const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      const data = await response.json().catch(() => ({}));
      const success = response.ok && Boolean(data.sid);
      const status = success ? String(data.status || 'queued').toLowerCase() : 'failed';
      const providerError = success ? null : twilioApiError(data, response.status);
      const error = !success && readiness.trialRestricted && String(data.code) === '572003'
        ? 'Twilio assigned a different trial sender to this recipient. Add the recipient-to-sender pair from the Try out SMS API example to TWILIO_TRIAL_SENDER_MAP.'
        : providerError && readiness.trialRestricted
          ? `Twilio trial restriction: ${providerError}`
          : providerError;
      const entry = {
        recipient, message: data.body || body, recipientName, status, sid: data.sid || null, error,
        incidentId, isSimulated
      };
      persist(entry);
      return {
        success,
        channel: 'sms',
        sid: data.sid || null,
        submissionStatus: success ? 'accepted' : 'rejected',
        twilioStatus: status,
        deliveryStatus: ['delivered', 'undelivered', 'failed'].includes(status) ? status : 'pending',
        message: data.body || body,
        error,
        recipient
      };
    } catch (cause) {
      const error = `Could not reach Twilio SMS API: ${cause.message || 'network request failed'}.`;
      persist({ recipient, message: body, recipientName, status: 'failed', error, incidentId, isSimulated });
      return { success: false, channel: 'sms', sid: null, submissionStatus: 'network_error', twilioStatus: 'failed', deliveryStatus: 'failed', error, recipient };
    }
  }

  return { verifyConfiguration, send };
}

const twilioSmsService = createTwilioSmsService();
export const verifyTwilioSmsConfiguration = twilioSmsService.verifyConfiguration;
export const sendTwilioSms = twilioSmsService.send;

export function createTwilioAlertSender({
  sendSms = (...args) => sendTwilioSms(...args),
  defaultRecipient = process.env.ALERT_RECIPIENT_PHONE || ''
} = {}) {
  return async function sendTwilioAlert({
    to,
    message,
    buoyName,
    severity,
    channel = 'sms',
    incidentId = null,
    isSimulated = false
  }) {
    if (channel && channel !== 'sms') {
      return {
        success: false,
        channel,
        status: 'failed',
        mode: 'UNSUPPORTED_CHANNEL',
        sid: null,
        error: 'This endpoint supports SMS only. Use the separate WhatsApp broadcast option for WhatsApp.'
      };
    }

    let formattedMessage = String(message || '');
    if (formattedMessage && !formattedMessage.includes('FloatChat AI')) {
      formattedMessage = `FloatChat AI Alert [${severity || 'CRITICAL'}]: ${buoyName ? `Buoy ${buoyName}` : 'Ocean Sensor Network'} - ${formattedMessage}`;
    }

    const result = await sendSms({
      to: to || defaultRecipient,
      message: formattedMessage,
      recipientName: buoyName,
      incidentId,
      isSimulated
    });
    return {
      ...result,
      status: result.twilioStatus || (result.success ? 'queued' : 'failed'),
      mode: 'TWILIO_SMS'
    };
  };
}

export const sendTwilioAlert = createTwilioAlertSender();

function readWhatsAppConfig() {
  const fileConfig = loadTwilioConfig();
  return {
    accountSid: fileConfig.accountSid || process.env.TWILIO_ACCOUNT_SID || '',
    authToken: fileConfig.authToken || process.env.TWILIO_AUTH_TOKEN || '',
    fromNumber: fileConfig.whatsappFromNumber || process.env.TWILIO_WHATSAPP_NUMBER || process.env.TWILIO_WHATSAPP_FROM || ''
  };
}

function accountReady({ accountSid, authToken }) {
  return Boolean(accountSid && authToken && !accountSid.includes('YOUR_') && !authToken.includes('YOUR_') && !accountSid.toLowerCase().includes('paste'));
}

function asWhatsAppAddress(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('whatsapp:')) return raw;
  const number = raw.startsWith('+') ? raw : `+${raw.replace(/[^\d]/g, '')}`;
  return `whatsapp:${number}`;
}

export function getTwilioWhatsAppStatus() {
  const config = readWhatsAppConfig();
  const isAccountReady = accountReady(config);
  return {
    accountReady: isAccountReady,
    whatsappReady: isAccountReady && Boolean(asWhatsAppAddress(config.fromNumber)),
    fromNumberConfigured: Boolean(config.fromNumber)
  };
}

function remember(entry) {
  whatsappLogs.unshift(entry);
  if (whatsappLogs.length > 50) whatsappLogs.pop();
  import('./db.js').then(({ recordAlert: save }) => save({
      message: entry.message || '',
      channel: 'whatsapp',
      recipientPhone: entry.recipient || 'NOT_SET',
      recipientName: entry.recipientName || 'Alert Recipient',
      status: entry.status || 'UNKNOWN',
      providerSid: entry.sid || null,
      errorMessage: entry.error || null,
      mode: entry.mode || null,
      anomalyId: entry.anomalyId || null,
      incidentId: entry.incidentId || null,
      isSimulated: entry.isSimulated ? 1 : 0
    })).catch((error) => console.error('Failed to persist Twilio WhatsApp log:', error.message));
  return entry;
}

async function postToTwilio({ to, from, body }) {
  const config = readWhatsAppConfig();
  const authHeader = `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`;
  const bodyParams = new URLSearchParams({ To: to, From: from, Body: body });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: authHeader, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: bodyParams.toString()
  });
  return { ok: response.ok, data: await response.json().catch(() => ({})) };
}

export async function sendTwilioWhatsApp({ to, message, recipientName, anomalyId = null, incidentId = null, isSimulated = false }) {
  const config = readWhatsAppConfig();
  const status = getTwilioWhatsAppStatus();
  const recipient = asWhatsAppAddress(to);
  const from = asWhatsAppAddress(config.fromNumber);
  if (!status.accountReady || !from || !recipient) {
    const error = 'Twilio WhatsApp is not configured. Check backend WhatsApp credentials and sender configuration.';
    const log = remember({ timestamp: new Date().toISOString(), recipient, message, recipientName, status: 'FAILED', mode: 'NOT_CONFIGURED', error, anomalyId, incidentId, isSimulated });
    return { success: false, channel: 'whatsapp', status: 'FAILED', mode: 'NOT_CONFIGURED', sid: null, error, log };
  }
  try {
    const result = await postToTwilio({ to: recipient, from, body: message });
    const error = result.ok ? null : (result.data.message || result.data.detail || 'Twilio rejected the WhatsApp message.');
    const log = remember({
      id: `WA-${Date.now()}`, timestamp: new Date().toISOString(), recipient, message, recipientName,
      status: result.ok ? (result.data.status || 'queued') : 'FAILED',
      mode: result.ok ? 'TWILIO_WHATSAPP' : 'TWILIO_WHATSAPP_ERROR',
      sid: result.data.sid || null, error, anomalyId, incidentId, isSimulated
    });
    return { success: result.ok, channel: 'whatsapp', status: log.status, mode: log.mode, sid: log.sid, error, log };
  } catch (cause) {
    const error = `Could not reach Twilio WhatsApp: ${cause.message}`;
    const log = remember({ id: `WA-${Date.now()}`, timestamp: new Date().toISOString(), recipient, message, recipientName, status: 'FAILED', mode: 'TWILIO_WHATSAPP_ERROR', error, anomalyId, incidentId, isSimulated });
    return { success: false, channel: 'whatsapp', status: 'FAILED', mode: 'TWILIO_WHATSAPP_ERROR', sid: null, error, log };
  }
}

export function getTwilioWhatsAppLogs() { return whatsappLogs; }
