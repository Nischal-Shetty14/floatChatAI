export const DEFAULT_SCENARIO_RECIPIENT_MODE = 'manual';
export const DEFAULT_SCENARIO_RECIPIENT_STATE = Object.freeze({
  mode: DEFAULT_SCENARIO_RECIPIENT_MODE,
  manualPhone: '',
  selectedIds: Object.freeze([])
});

export function isValidE164Phone(value) {
  return /^\+[1-9]\d{7,14}$/.test(String(value || '').trim());
}

export function isScenarioRecipientReady({ mode = DEFAULT_SCENARIO_RECIPIENT_MODE, manualPhone = '', selectedIds = [], maxRecipients = 25 } = {}) {
  if (mode === 'saved') return selectedIds.length > 0 && selectedIds.length <= maxRecipients;
  return mode === 'manual' && selectedIds.length === 0 && isValidE164Phone(manualPhone);
}

export function buildScenarioRecipientPayload({ mode = DEFAULT_SCENARIO_RECIPIENT_MODE, manualPhone = '', selectedIds = [], maxRecipients = 25 } = {}) {
  if (!isScenarioRecipientReady({ mode, manualPhone, selectedIds, maxRecipients })) {
    throw new Error('Choose an eligible recipient using a valid E.164 phone number or saved recipient selection.');
  }
  return mode === 'saved'
    ? { recipientIds: [...selectedIds], manualPhone: '' }
    : { recipientIds: [], manualPhone: String(manualPhone).trim() };
}
