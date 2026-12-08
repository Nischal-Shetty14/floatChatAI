import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, History, PhoneCall, Send } from 'lucide-react';
import { authHeaders } from '../utils/authClient';
import ScenarioSmsComposer from './ScenarioSmsComposer';

export default function SMSAlertCenter({ canLoadRecipients = false }) {
  const [showComposer, setShowComposer] = useState(false);
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState('');
  const loadLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/sms/scenario-logs', { headers: authHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load scenario SMS history.');
      setLogs(data.logs || []); setError('');
    } catch (err) { setError(err.message); }
  }, []);
  useEffect(() => { loadLogs(); }, [loadLogs]);

  return <div className="tab-container">
    <div className="section-header glow-box">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div className="icon-badge" style={{ background: 'rgba(236, 72, 153, .15)', color: '#ec4899' }}><PhoneCall size={28} /></div>
        <div><h1 className="gradient-title" style={{ fontSize: 24, margin: 0 }}>Scenario SMS Alerts</h1><p style={{ color: 'var(--text-secondary)', margin: '4px 0 0', fontSize: 14 }}>Administrators can select a disaster scenario and send Twilio’s fixed Event Notifications message to one phone.</p></div>
      </div>
    </div>
    <div className="panel-card" style={{ marginBottom: 16 }}>
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Send size={18} /> Send a scenario alert</h3>
      <p style={{ color: 'var(--text-secondary)' }}>Review the fixed message and recipient before sending. Each send asks for one confirmation.</p>
      <div style={{ padding: 12, borderRadius: 8, background: 'var(--color-warning-bg)', color: 'var(--color-warning)', display: 'flex', gap: 8, marginBottom: 12 }}><AlertTriangle size={18} /><span>The fixed Event Notifications message does not include disaster details. Twilio SMS charges or trial restrictions may apply.</span></div>
      {canLoadRecipients ? <button type="button" className="btn-primary" onClick={() => setShowComposer(true)}>Choose scenario and phone</button> : <p>Only administrators can send scenario SMS alerts.</p>}
    </div>
    <div className="panel-card">
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><History size={18} /> Recent scenario SMS attempts</h3>
      {error && <div role="alert" className="banner-error">{error}</div>}
      {!logs.length && !error && <p style={{ color: 'var(--text-secondary)' }}>No scenario SMS attempts recorded.</p>}
      {logs.map((log) => <div key={log.id} style={{ borderTop: '1px solid var(--border)', padding: '12px 0', display: 'grid', gap: 5 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}><strong>{log.scenarioName || 'Scenario'} · {log.status}</strong><span>{log.createdAt ? new Date(log.createdAt).toLocaleString() : ''}</span></div>
        <span style={{ color: 'var(--text-secondary)' }}>To {log.recipient} · {log.isSimulated ? 'Simulated scenario' : 'Scenario SMS'} · Twilio status: {log.status}</span>
        <details><summary>Message details</summary><pre style={{ whiteSpace: 'pre-wrap', font: 'inherit' }}>{log.message}</pre>{log.errorMessage && <p role="alert">{log.errorMessage}</p>}</details>
      </div>)}
      <button type="button" className="btn-secondary" onClick={loadLogs}>Refresh history</button>
    </div>
    {showComposer && <ScenarioSmsComposer onClose={() => { setShowComposer(false); loadLogs(); }} />}
  </div>;
}
