import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Send, X } from 'lucide-react';
import { authHeaders } from '../utils/authClient';

function requestKey() {
  return `scenario-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function isValidIndianPhone(value) {
  const phone = String(value || '').trim().replace(/[\s().-]/g, '');
  return /^(?:[6-9]\d{9}|\+?91[6-9]\d{9})$/.test(phone);
}

const relevantTypes = ['CYCLONE', 'FLOOD', 'TSUNAMI', 'STORM_SURGE', 'COASTAL_FLOOD'];

export default function ScenarioSmsComposer({ initialScenarioKey = '', fixedScenario = false, onClose }) {
  const [scenarios, setScenarios] = useState([]);
  const [scenarioKey, setScenarioKey] = useState(initialScenarioKey);
  const [preview, setPreview] = useState(null);
  const [phone, setPhone] = useState('');
  const [phoneLoaded, setPhoneLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const requestIdRef = useRef(null);

  const scenarioEligible = preview?.scenario?.key === scenarioKey && relevantTypes.includes(String(preview?.scenario?.type || '').toUpperCase());
  const phoneValid = isValidIndianPhone(phone);

  useEffect(() => {
    let active = true;
    fetch('/api/sms/scenarios', { headers: authHeaders() })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to load disaster scenarios.');
        if (active) setScenarios(data.scenarios || []);
      })
      .catch((cause) => active && setError(cause.message));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/sms/admin-recipient', { headers: authHeaders() })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to load the administrator phone number.');
        if (active && data.phone) setPhone(data.phone);
      })
      .catch((cause) => active && setError(cause.message))
      .finally(() => active && setPhoneLoaded(true));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!scenarioKey) return undefined;
    let active = true;
    setPreview(null);
    setResult(null);
    fetch('/api/sms/scenario-preview', {
      method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ scenarioKey })
    }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to prepare the alert message.');
      if (active) setPreview(data);
    }).catch((cause) => active && setError(cause.message));
    return () => { active = false; };
  }, [scenarioKey]);

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !scenarioEligible || !phoneValid) return;
    const confirmed = window.confirm(`Send the fixed Event Notifications message to ${phone.trim()}?\n\nThe selected scenario will not be included in the SMS.\n\n${preview.messagePreview}`);
    if (!confirmed) return;

    setBusy(true);
    setError('');
    setResult(null);
    if (!requestIdRef.current) requestIdRef.current = requestKey();
    try {
      const response = await fetch('/api/sms/scenario-send', {
        method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ scenarioKey, phone: phone.trim(), requestId: requestIdRef.current })
      });
      const data = await response.json();
      requestIdRef.current = null;
      if (!response.ok) throw new Error(data.error || 'Twilio could not submit the SMS.');
      setResult(data);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="scenario-sms-title" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, .58)', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="panel-card" style={{ width: 'min(620px, 100%)', maxHeight: '90vh', overflow: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div><h2 id="scenario-sms-title" style={{ margin: 0 }}>Send Event Notification</h2><p style={{ margin: '5px 0 0', color: 'var(--text-secondary)' }}>Select a scenario for the record, then send the fixed Twilio Event Notifications message to one phone.</p></div>
          <button type="button" className="close-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={20} /></button>
        </div>

        <form onSubmit={submit} style={{ display: 'grid', gap: 14, marginTop: 18 }}>
          <label className="form-label">Disaster scenario
            <select className="form-input" value={scenarioKey} disabled={fixedScenario || busy || !scenarios.length} onChange={(event) => { setScenarioKey(event.target.value); setError(''); }}>
              {!scenarioKey && <option value="" disabled>Select a disaster scenario</option>}
              {scenarios.map((scenario) => <option key={scenario.key} value={scenario.key}>{scenario.name} · {scenario.severity}</option>)}
            </select>
          </label>

          <label className="form-label">Recipient phone number
            <input className="form-input" type="tel" autoComplete="tel" value={phone} onChange={(event) => { setPhone(event.target.value); setResult(null); }} placeholder={phoneLoaded ? 'Enter an Indian mobile number' : 'Loading your registered number…'} required pattern="(?:[6-9][0-9]{9}|\+?91[6-9][0-9]{9})" />
            <small style={{ display: 'block', color: 'var(--text-secondary)', marginTop: 4 }}>{phone ? 'Loaded from your administrator account. You can edit it; it will be normalized to +91 E.164 format.' : phoneLoaded ? 'No valid registered number was found. Enter a number to continue.' : 'Loading your registered number…'}</small>
          </label>

          {preview && <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
            <strong>Twilio Event Notifications</strong>
            <small style={{ display: 'block', color: 'var(--text-secondary)', marginTop: 4 }}>Selected scenario: {preview.scenario.name} · {preview.scenario.severity}. Scenario details are not included in the SMS.</small>
            <label className="form-label" style={{ display: 'block', marginTop: 10 }}>Fixed SMS preview</label>
            <textarea className="form-input" rows={7} readOnly value={preview.messagePreview} />
          </div>}

          <div style={{ padding: 12, borderRadius: 8, background: 'var(--color-warning-bg)', color: 'var(--color-warning)', display: 'flex', gap: 8 }}>
            <AlertTriangle size={18} />
            <span>This sends the fixed Event Notifications text through Twilio; it does not contain disaster-specific details. SMS charges may apply. You will confirm once before sending.</span>
          </div>

          {error && <div role="alert" className="banner-error">{error}</div>}
          {result && <div role="status" className={result.success ? 'banner-success' : 'banner-error'}>
            {result.success
              ? `Twilio accepted the SMS. Submission: ${result.twilioStatus}. Delivery: ${result.deliveryStatus}.`
              : `SMS failed: ${result.error || 'Twilio rejected the request.'}`}
          </div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Close</button>
            <button className="btn-primary" type="submit" disabled={busy || !scenarioEligible || !phoneValid}>
              <Send size={16} /> {busy ? 'Sending…' : 'Send SMS'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
