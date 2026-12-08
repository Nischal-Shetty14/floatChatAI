import { normalizeIndianMobile } from './phoneNumbers.js';

const RELEVANT_TYPES = new Set(['CYCLONE', 'FLOOD', 'TSUNAMI', 'STORM_SURGE', 'COASTAL_FLOOD']);
export const TWILIO_EVENT_NOTIFICATION_TEMPLATE = 'sms_event_notifications';
export const TWILIO_EVENT_NOTIFICATION_MESSAGE = 'Reminder: Your event starts tonight at 7 PM at the scheduled venue. Show this message at the gate. Test message from Twilio.';

export function isRelevantScenario(scenario) {
  return RELEVANT_TYPES.has(String(scenario?.type || '').trim().toUpperCase());
}

export function validateE164Phone(value) {
  const phone = String(value || '').trim();
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

export function buildScenarioSmsMessage(scenario) {
  if (!isRelevantScenario(scenario)) throw new Error('SMS alerts are available only for cyclone and coastal hazard scenarios.');
  return TWILIO_EVENT_NOTIFICATION_TEMPLATE;
}

const requests = new Map();
export async function sendScenarioSmsOnce({ key, send }) {
  if (requests.has(key)) return requests.get(key);
  const promise = Promise.resolve().then(send);
  requests.set(key, promise);
  if (requests.size > 500) requests.delete(requests.keys().next().value);
  try { return await promise; }
  catch (error) { requests.delete(key); throw error; }
}
