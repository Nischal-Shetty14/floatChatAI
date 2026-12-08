import React, { useState, useEffect } from 'react';
import { Brain, Cpu, Download, FileText, RefreshCw, AlertTriangle, CheckCircle2, Zap, ShieldAlert, BarChart3, ChevronRight, Send, Radio, Activity } from 'lucide-react';
import { CartesianGrid, ErrorBar, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { authHeaders } from '../utils/authClient';

function MLAnomalyCenter({ telemetryData }) {
  const [mlData, setMlData] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('predictions'); // 'predictions', 'disasters', 'forecasting', 'formulas', 'report'
  const [reportText, setReportText] = useState('');
  const [isSendingSMS, setIsSendingSMS] = useState(false);
  const [smsNotification, setSmsNotification] = useState(null);
  const [dataSource, setDataSource] = useState('WAITING FOR ARGOVIS DATA');
  const [lastEvaluatedAt, setLastEvaluatedAt] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [selectedFloatId, setSelectedFloatId] = useState('');
  const [selectedDepthBand, setSelectedDepthBand] = useState('');
  const [floatAnalysis, setFloatAnalysis] = useState(null);
  const [floatAnalysisLoading, setFloatAnalysisLoading] = useState(false);
  const [floatAnalysisError, setFloatAnalysisError] = useState('');
  const [liveEvaluationNotice, setLiveEvaluationNotice] = useState('');

  const loadDemoEvaluation = async (notice = '') => {
    const response = await fetch('/api/ml/evaluate-demo', { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      throw new Error(data.error || 'Could not load the static anomaly demo.');
    }
    setMlData(data);
    setDataSource(data.dataSource);
    setLastEvaluatedAt(data.evaluatedAt);
    setLiveEvaluationNotice(notice || data.demoNotice);
    setFloatAnalysis(null);
    setFloatAnalysisError('');
    setSelectedFloatId('');
    setSelectedDepthBand('');
  };

  // Run ML Evaluation (Live Argovis or Cached Observations)
  const runMLEvaluation = async (forceLive = false) => {
    setIsLoading(true);
    setLoadError('');
    try {
      const response = await fetch('/api/ml/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceLive })
      });
      if (response.ok) {
        const data = await response.json();
        const totalRecords = Number(data.metrics?.totalRecordsAnalyzed || 0);
        const scoredRecords = Number(data.metrics?.recordsScored || 0);
        setMlData(data);
        if (data.dataSource) setDataSource(data.dataSource);
        if (data.evaluatedAt) setLastEvaluatedAt(data.evaluatedAt);
        if (data.reportText) setReportText(data.reportText);
        if (totalRecords > 0 && scoredRecords === 0) {
          setLiveEvaluationNotice(`Showing ${totalRecords} real Argovis observations, though none had enough same-depth baseline profiles (>= 12) to score yet. Click "Re-Evaluate ML Model (Live Argovis)" or analyze a float's live profile history below.`);
        } else {
          setLiveEvaluationNotice('');
        }
      } else {
        const error = await response.json().catch(() => ({}));
        if (response.status === 400 && String(error.error || '').includes('No ARGO observations')) {
          await loadDemoEvaluation('Backup synthetic demo loaded because no live or cached ARGO observations were available.');
          return;
        }
        setLoadError(error.error || 'ARGO evaluation failed. No source data may be available.');
      }
    } catch (err) {
      console.error('Error fetching ML results:', err);
      setLoadError(err.message || 'Could not reach the FloatChat backend.');
    } finally {
      setIsLoading(false);
    }
  };

  const runDemoEvaluation = async () => {
    setIsLoading(true);
    setLoadError('');
    try {
      await loadDemoEvaluation('Static demo loaded on request. Values are synthetic and are not real ocean observations.');
    } catch (error) {
      setLoadError(error.message || 'Could not load the static anomaly demo.');
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch report text
  const fetchReportText = async () => {
    try {
      const response = await fetch('/api/ml/report');
      if (response.ok) {
        const data = await response.json();
        setReportText(data.reportText);
      }
    } catch (err) {
      console.error('Error loading report text:', err);
    }
  };

  const getAnomalyExplanation = (tag) => {
    switch (tag) {
      case 'STATISTICAL_DISTRIBUTION_DRIFT':
        return 'Significant multivariate deviation from the normal oceanographic distribution.';
      case 'HYPOXIA_CRITICAL':
        return 'Dissolved oxygen below the engine screening threshold (<2.8 mg/L); confirm sensor units and local criteria.';
      case 'THERMAL_INVERSION':
        return 'Warm measurement below 500 m flagged for review; a single threshold does not establish a temperature inversion.';
      case 'HYDROSTATIC_PRESSURE_SURGE':
        return 'Hydrostatic pressure or depth anomaly significantly exceeding standard profile limits.';
      case 'SALINITY_ANOMALY':
        return 'Abnormal salinity spike or freshwater dilution layer detected.';
      case 'PH_OUTLIER':
        return 'pH measurement outside the configured screening range; this alone does not establish ocean acidification.';
      case 'BATTERY_CRITICAL':
        return 'Sensor power reserve depleted below critical safe operation limit.';
      default:
        return 'Unusual oceanographic measurement pattern flagged by standardized-distance screening.';
    }
  };

  useEffect(() => {
    runMLEvaluation(false).then(fetchReportText);
  }, []);

  useEffect(() => {
    const coverage = mlData?.coverage?.perFloat || {};
    const floatIds = Object.keys(coverage);
    if (floatIds.length && !floatIds.includes(selectedFloatId)) {
      const preferred = floatIds.sort((a, b) => coverage[b].distinctProfiles - coverage[a].distinctProfiles)[0];
      setSelectedFloatId(preferred.replace(/^ARGO-/, ''));
    }
  }, [mlData, selectedFloatId]);

  const analyzeSelectedFloat = async () => {
    if (!selectedFloatId) return;
    setFloatAnalysisLoading(true);
    setFloatAnalysisError('');
    setFloatAnalysis(null);
    try {
      const response = await fetch('/api/ml/ocean-intelligence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ floatId: selectedFloatId })
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Argovis profile retrieval failed.');
      setFloatAnalysis(data);
      const defaultBand = data.analysis?.bands?.find(band => band.fields.some(field => field.key === 'temperature')) || data.analysis?.bands?.[0];
      if (defaultBand) setSelectedDepthBand(String(defaultBand.depthBand.minMeters));
    } catch (error) {
      setFloatAnalysisError(error.message || 'Could not analyze this float.');
    } finally {
      setFloatAnalysisLoading(false);
    }
  };

  // Handle direct download of the ML report text file
  const handleDownloadReport = () => {
    window.location.href = '/api/ml/report/download';
  };

  const handleQuickSMSAlert = async (record) => {
    if (record.isSimulated || mlData?.isDemo) {
      setSmsNotification({ type: 'error', text: 'Static demo anomalies cannot trigger SMS alerts.' });
      return;
    }
    setIsSendingSMS(true);
    setSmsNotification(null);
    try {
      const scoreText = Number.isFinite(record.anomalyScore) ? `Standardized distance: ${record.anomalyScore.toFixed(2)} (unitless).` : 'No calibrated risk probability is available.';
      const msg = `ML ALERT: ${record.buoyName} (${record.buoyId}) flagged ${record.anomalyTypes ? record.anomalyTypes.join(', ') : 'oceanographic anomaly'}. ${scoreText}`;
      const res = await fetch('/api/sms/send', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          message: msg,
          buoyName: record.buoyName,
          severity: record.severity || 'CRITICAL',
          liveOnly: true
        })
      });
      const data = await res.json();
      if (data.success) {
        setSmsNotification({ type: 'success', text: `Emergency SMS dispatched! Mode: ${data.mode} (ID: ${data.sid})` });
      } else {
        setSmsNotification({ type: 'error', text: `SMS Notice: ${data.error || 'Check Twilio SMS configuration'}` });
      }
    } catch (err) {
      setSmsNotification({ type: 'error', text: 'Error contacting server for SMS dispatch.' });
    } finally {
      setIsSendingSMS(false);
    }
  };

  const metrics = mlData?.metrics || { totalRecordsAnalyzed: 0, confusionMatrix: null };
  const isDemoMode = Boolean(mlData?.isDemo);
  const demoMetricsReady = isDemoMode && metrics.evaluationStatus === 'SYNTHETIC_DEMO_SMOKE_TEST';
  const argoQcMetricsReady = !isDemoMode && metrics.evaluationStatus === 'ARGO_QC_EVALUATED';
  const metricsReady = demoMetricsReady || argoQcMetricsReady;
  const demoPercent = value => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'Not available';
  const confusion = metrics.confusionMatrix;
  const demoMetricValues = {
    Accuracy: demoPercent(metrics.accuracy),
    Precision: demoPercent(metrics.precision),
    Recall: demoPercent(metrics.recall),
    'F1 score': demoPercent(metrics.f1Score),
    'ROC-AUC': demoPercent(metrics.rocAuc),
    'False-positive rate': confusion ? demoPercent(confusion.falsePositives / (confusion.falsePositives + confusion.trueNegatives)) : 'Not available',
    'False-negative rate': confusion ? demoPercent(confusion.falseNegatives / (confusion.falseNegatives + confusion.truePositives)) : 'Not available',
    'Confusion matrix': confusion
      ? `TP ${confusion.truePositives}, FP ${confusion.falsePositives}, FN ${confusion.falseNegatives}, TN ${confusion.trueNegatives}`
      : 'Not available'
  };
  const benchmark = mlData?.benchmarkMetrics;
  const benchmarkReady = benchmark?.evaluationStatus === 'DESCRIPTIVE_UNSUPERVISED_COMPARISON' && Array.isArray(benchmark.models) && benchmark.models.length === 2;

  const evaluatedRecords = mlData?.records || [];
  const recentObservations = [...evaluatedRecords]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 30);
  const detectedAnomalies = mlData?.records?.filter(r => r.isAnomaly) || [];
  const coverage = mlData?.coverage;
  const disasterForecasts = mlData?.disasterForecasts || [];
  const floatCoverage = coverage?.perFloat || {};
  const selectableFloats = Object.entries(floatCoverage).sort((a, b) => b[1].distinctProfiles - a[1].distinctProfiles);
  const selectedCoverage = floatCoverage[selectedFloatId] || floatCoverage[`ARGO-${selectedFloatId}`];
  const selectedHistory = floatAnalysis?.analysis;
  const currentBand = selectedHistory?.bands?.find(band => String(band.depthBand.minMeters) === selectedDepthBand);
  const buildForecastChartData = (field) => {
    const chartData = field.history.map(point => ({ timestamp: point.timestamp, observedValue: point.value, isLatestObservation: point.timestamp === field.latestTimestamp }));
    for (const forecast of field.forecasts) {
      if (!Number.isFinite(Number(forecast.value)) || forecast.value === null || !forecast.validAt) continue;
      const timestamp = forecast.validAt;
      chartData.push({
        timestamp,
        forecastValue: forecast.value,
        persistenceValue: forecast.persistenceBaseline,
        projectionType: forecast.projectionType,
        intervalError: forecast.uncertainty ? [forecast.value - forecast.uncertainty.lower, forecast.uncertainty.upper - forecast.value] : undefined,
        horizonDays: forecast.horizonDays
      });
    }
    return chartData.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  };

  return (
    <div className="tab-container ml-anomaly-center">
      {/* Header Banner */}
      <div className="section-header glow-box">
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div className="icon-badge" style={{ background: 'rgba(59, 130, 246, 0.15)', color: '#3b82f6' }}>
            <Brain size={28} />
          </div>
          <div>
            <h1 className="gradient-title" style={{ fontSize: '24px', margin: 0 }}>
              Ocean-Condition Anomaly Screening
            </h1>
            <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0 0', fontSize: '14px' }}>
              Profile-median robust screening of actual ARGO measurements in comparable depth bands
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: '6px',
            padding: '6px 12px', borderRadius: '20px',
            background: dataSource.includes('ARGOVIS') ? 'rgba(0,180,100,0.12)' : 'rgba(255,255,255,0.1)',
            border: `1px solid ${dataSource.includes('ARGOVIS') ? 'var(--color-success)' : 'var(--border)'}`,
            fontSize: '11px', fontWeight: '700',
            color: dataSource.includes('ARGOVIS') ? 'var(--color-success)' : 'var(--text-secondary)'
          }}>
            <Activity size={13} />
            <span>{dataSource}</span>
          </div>

          <button className="btn-secondary" onClick={() => runMLEvaluation(true)} disabled={isLoading}>
            <RefreshCw size={16} className={isLoading ? 'spin' : ''} />
            <span>{isLoading ? 'Retrieving Argovis & Evaluating...' : 'Re-Evaluate ML Model (Live Argovis)'}</span>
          </button>

          <button className="btn-secondary" onClick={runDemoEvaluation} disabled={isLoading}>
            <Activity size={16} />
            <span>Load Static Demo (Backup)</span>
          </button>

          <button className="btn-primary" onClick={handleDownloadReport} disabled={isDemoMode} title={isDemoMode ? 'The report contains live/cache evaluation only, not the static demo.' : 'Download the latest live/cache evaluation report.'}>
            <Download size={16} />
            <span>{isDemoMode ? 'Live Report Only' : 'Download ML Report (.txt)'}</span>
          </button>
        </div>
      </div>

      {loadError && <div className="panel-card" role="alert"><strong>ARGO evaluation unavailable:</strong> {loadError}</div>}
      {!isDemoMode && liveEvaluationNotice && (
        <div className="panel-card" role="status" style={{ borderColor: 'var(--color-primary)' }}>
          <strong>Live Argovis observations loaded:</strong> {liveEvaluationNotice}
        </div>
      )}
      {isDemoMode && (
        <div className="panel-card" role="status" style={{ borderColor: 'var(--color-warning)' }}>
          <strong>Static synthetic demo — not real ocean data.</strong>{' '}
          {liveEvaluationNotice || mlData.demoNotice} Demo anomalies cannot be stored or sent as SMS alerts. Any classification metrics shown below use only the demo's built-in labels and are not real-world performance estimates.
        </div>
      )}

      {lastEvaluatedAt && (
        <div style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span>Last Evaluation: <strong>{new Date(lastEvaluatedAt).toLocaleString()}</strong></span>
          <span>·</span>
          <span>Dataset Source: <strong>{dataSource}</strong> ({metrics.totalRecordsAnalyzed || 0} observations evaluated)</span>
          <span>·</span>
          <span>Anomalies Flagged: <strong>{detectedAnomalies.length}</strong></span>
        </div>
      )}

      {smsNotification && (
        <div className={`alert-banner ${smsNotification.type === 'success' ? 'banner-success' : 'banner-error'}`}>
          {smsNotification.type === 'success' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
          <span>{smsNotification.text}</span>
          <button type="button" aria-label="Close notification" onClick={() => setSmsNotification(null)} className="close-btn">×</button>
        </div>
      )}

      {/* Model Performance Scorecards: Distinguishes Offline Ground-Truth Benchmark from Live Inference */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">{demoMetricsReady ? 'Demo Fixture Accuracy' : argoQcMetricsReady ? 'Argo QC Accuracy' : 'Benchmark Accuracy'}</span>
            <BarChart3 size={18} color="var(--text-muted)" />
          </div>
          <div className="stat-value" style={{ color: metricsReady ? 'var(--color-primary)' : 'var(--text-secondary)' }}>
            {metricsReady ? demoPercent(metrics.accuracy) : 'Not evaluated'}
          </div>
          <div className="stat-footer">{demoMetricsReady ? 'Synthetic fixture smoke test only; not live accuracy' : argoQcMetricsReady ? (metrics.evaluationNote || 'Evaluated against native Argo QC flags') : 'No independent labeled benchmark dataset is available'}</div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">Precision &amp; Recall</span>
            <Zap size={18} color="var(--color-primary)" />
          </div>
          <div className="stat-value text-primary">
            {metricsReady ? `${demoPercent(metrics.precision)} / ${demoPercent(metrics.recall)}` : 'Not evaluated'}
          </div>
          <div className="stat-footer">{demoMetricsReady ? 'Demo precision / recall; synthetic labels only' : argoQcMetricsReady ? `F1: ${demoPercent(metrics.f1Score)} (vs. Argo QC flags)` : 'Precision, recall and F1 require ground-truth labels'}</div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">{demoMetricsReady ? 'Demo ROC-AUC' : 'ROC-AUC Index'}</span>
            <Cpu size={18} color="var(--color-info)" />
          </div>
          <div className="stat-value text-info">
            {metricsReady && Number.isFinite(metrics.rocAuc) ? metrics.rocAuc.toFixed(3) : 'Not available'}
          </div>
          <div className="stat-footer">{demoMetricsReady ? 'Demo fixture ranking check only' : argoQcMetricsReady ? (Number.isFinite(metrics.rocAuc) ? 'Ranked against Argo QC flags' : 'Requires both QC-normal and QC-flagged rows') : 'ROC-AUC requires labeled evaluation data'}</div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">{isDemoMode ? 'Demo Anomalies Flagged' : 'ARGO Anomalies Flagged'}</span>
            <ShieldAlert size={18} color="var(--color-warning)" />
          </div>
          <div className="stat-value text-warning">{detectedAnomalies.length}</div>
          <div className="stat-footer">{metrics.recordsScored || 0} scored · {metrics.recordsUnscored || 0} unscored of {metrics.totalRecordsAnalyzed || 0} observations</div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">Inference Data Source</span>
            <Activity size={18} color={dataSource.includes('ARGOVIS') ? 'var(--color-success)' : 'var(--color-primary)'} />
          </div>
          <div className="stat-value" style={{ fontSize: '16px', color: dataSource.includes('ARGOVIS') ? 'var(--color-success)' : 'var(--color-primary)', textTransform: 'uppercase' }}>
            {dataSource}
          </div>
          <div className="stat-footer">{isDemoMode ? 'Synthetic demo values; not real observations' : 'Real-world CTD observations & sampled depths'}</div>
        </div>
      </div>

      <section className="panel-card ml-benchmark-panel" aria-labelledby="ml-benchmark-title">
        <div className="panel-header">
          <div>
            <h3 id="ml-benchmark-title">Anomaly Screening Benchmark</h3>
            <p>Descriptive comparison on the same evaluated observations. No screen is treated as ground truth.</p>
          </div>
          <span className="status-tag tag-simulated">
            {isLoading ? 'Evaluating…' : !mlData ? 'Waiting for evaluation' : benchmarkReady ? 'Unsupervised comparison' : 'Comparison missing from backend response'}
          </span>
        </div>
        <div className="ml-benchmark-summary">
          <div><strong>{benchmark?.dataRows ?? metrics.totalRecordsAnalyzed ?? 0}</strong><span>dataset rows</span></div>
          <div><strong>{benchmark?.distinctProfiles ?? '—'}</strong><span>distinct profiles</span></div>
          <div><strong>{benchmark?.comparableRecords ?? '—'}</strong><span>records scored by both</span></div>
          <div><strong>{benchmark?.activeVsBaselineAgreementRate == null ? '—' : `${(benchmark.activeVsBaselineAgreementRate * 100).toFixed(1)}%`}</strong><span>screen agreement</span></div>
        </div>
        <div className="table-responsive">
          <table className="telemetry-table ml-benchmark-table">
            <thead><tr><th>Screen</th><th>Method</th><th>Scored</th><th>Flags</th><th>Flag rate</th><th>Inference time</th><th>Score quantiles (median / p95 / max)</th></tr></thead>
            <tbody>
              {(benchmark?.models || []).map(model => (
                <tr key={model.name}>
                  <td>{model.name}</td><td>{model.algorithm}</td><td>{model.recordsScored}</td><td>{model.detections}</td>
                  <td>{model.detectionRate == null ? '—' : `${(model.detectionRate * 100).toFixed(1)}%`}</td>
                  <td>{model.inferenceTimeMs == null ? '—' : `${model.inferenceTimeMs.toFixed(3)} ms`}</td>
                  <td>{model.scoreQuantiles ? `${model.scoreQuantiles.median ?? '—'} / ${model.scoreQuantiles.p95 ?? '—'} / ${model.scoreQuantiles.max ?? '—'}` : '—'}</td>
                </tr>
              ))}
              {!benchmarkReady && <tr><td colSpan="7">{!mlData ? 'Waiting for evaluation results.' : 'This response did not include both benchmark results. Use “Re-Evaluate ML Model (Live Argovis)” to request a new backend evaluation.'}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="ml-benchmark-metrics">
          {[
            ['Accuracy', '(TP + TN) / all labelled cases'], ['Precision', 'TP / (TP + FP)'],
            ['Recall', 'TP / (TP + FN)'], ['F1 score', 'harmonic mean of precision and recall'],
            ['ROC-AUC', 'area under the labelled true-positive/false-positive curve'],
            ['False-positive rate', 'FP / (FP + TN)'], ['False-negative rate', 'FN / (FN + TP)'],
            ['Confusion matrix', 'TP, FP, FN and TN counts']
          ].map(([label, definition]) => (
            <div key={label}>
              <strong>{label}</strong>
              <span>
                {metricsReady
                  ? `${demoMetricValues[label]}${demoMetricsReady ? '. Synthetic fixture smoke test only; not a production performance estimate.' : ' (evaluated against native Argo QC flags).'}`
                  : `${definition}. Not evaluated — independent expert-reviewed labels are unavailable.`}
              </span>
            </div>
          ))}
        </div>
        <p className="ml-benchmark-caveat">
          {isDemoMode
            ? 'The table compares two screens on the same synthetic sample. The classification metrics above use the demo fixture’s known injected label, in-sample, solely to smoke-test evaluation; they are not production performance estimates.'
            : `${benchmark?.proxyMeasureCaveat || 'Detection counts, score quantiles and agreement describe screening behavior only; they are not model performance metrics.'} Threshold: |robust z| ≥ 3.5. Regional baseline minimum: 12 profiles per variable and depth band. Dataset source: ${dataSource}; its rows are used for the descriptive comparison, with no independent train/test split or holdout claim. Evaluation method: ${benchmark?.evaluationMethod || 'same-data descriptive comparison'}.`}
        </p>
      </section>

      {/* Navigation Sub-Tabs */}
      <div className="subtabs-bar">
        <button 
          className={`subtab-btn ${activeTab === 'predictions' ? 'active' : ''}`}
          onClick={() => setActiveTab('predictions')}
        >
          <ShieldAlert size={16} />
          <span>Anomaly Predictions ({detectedAnomalies.length})</span>
        </button>

        <button 
          className={`subtab-btn ${activeTab === 'disasters' ? 'active' : ''}`}
          onClick={() => setActiveTab('disasters')}
        >
          <Radio size={16} color="var(--color-danger)" />
          <span>Tsunami & Flood Early Warning</span>
        </button>

        <button 
          className={`subtab-btn ${activeTab === 'forecasting' ? 'active' : ''}`}
          onClick={() => setActiveTab('forecasting')}
        >
          <Zap size={16} />
          <span>Predictive Ocean Intelligence</span>
        </button>

        <button 
          className={`subtab-btn ${activeTab === 'formulas' ? 'active' : ''}`}
          onClick={() => setActiveTab('formulas')}
        >
          <Cpu size={16} />
          <span>Algorithm & Formulas</span>
        </button>

        <button 
          className={`subtab-btn ${activeTab === 'report' ? 'active' : ''}`}
          onClick={() => setActiveTab('report')}
        >
          <FileText size={16} />
          <span>Accuracy Text Report</span>
        </button>
      </div>

      {/* TAB 1: ANOMALY PREDICTIONS */}
      {activeTab === 'predictions' && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3>Detected Anomalies in Telemetry Data ({detectedAnomalies.length})</h3>
              <p>Robust median/MAD screening within float and 100 m depth bands. The unitless score is not a probability or independently validated event.</p>
            </div>
            {metrics.confusionMatrix ? <div className="confusion-matrix-mini">
              <span>TP: {metrics.confusionMatrix.truePositives}</span>
              <span>FP: {metrics.confusionMatrix.falsePositives}</span>
              <span>FN: {metrics.confusionMatrix.falseNegatives}</span>
              <span>TN: {metrics.confusionMatrix.trueNegatives}</span>
            </div> : <div className="confusion-matrix-mini">Evaluation metrics: Not evaluated</div>}
          </div>

          {detectedAnomalies.length === 0 ? (
            <div className="empty-state">
              <AlertTriangle size={42} color="var(--color-warning)" />
              <p>No observations crossed the current screening threshold. Some records may be unscored because there is not enough same-depth baseline data; this does not establish that conditions are stable.</p>
            </div>
          ) : (
            <div className="table-responsive">
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Source</th>
                    <th>Station / Float ID</th>
                    <th>Observation Time</th>
                    <th>Depth / Pressure</th>
                    <th>Salinity (PSU)</th>
                    <th>O₂ Level</th>
                    <th>Temp (°C)</th>
                    <th>pH</th>
                    <th>Battery</th>
                    <th>Standardized Distance</th>
                    <th>Detected Anomaly Reason</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {detectedAnomalies.map((rec, idx) => {
                    const anomalyScore = Number.isFinite(rec.anomalyScore) ? rec.anomalyScore : rec.ensembleAnomalyScore;

                    return (
                      <tr key={idx} className={rec.severity === 'CRITICAL' ? 'row-critical' : 'row-warning'}>
                        <td>
                          <span className={`badge badge-${rec.severity.toLowerCase()}`}>
                            {rec.severity}
                          </span>
                        </td>
                        <td>
                          <span style={{
                            fontSize: '10px',
                            fontWeight: '700',
                            padding: '2px 6px',
                            borderRadius: '10px',
                            background: String(rec.retrievalSource || rec.source || dataSource).toUpperCase().includes('ARGO') ? 'rgba(0,180,100,0.12)' : 'var(--bg-page)',
                            color: String(rec.retrievalSource || rec.source || dataSource).toUpperCase().includes('ARGO') ? 'var(--color-success)' : 'var(--text-secondary)',
                            border: '1px solid var(--border)'
                          }}>
                            {rec.retrievalSource || String(rec.source || dataSource).toUpperCase()}
                          </span>
                        </td>
                        <td>
                          <strong>{rec.buoyName}</strong>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                            {rec.profileId ? `Profile: ${rec.profileId}` : (rec.cycleNumber !== undefined && rec.cycleNumber !== null ? `Cycle ${rec.cycleNumber}` : rec.buoyId)}
                          </div>
                        </td>
                        <td>{new Date(rec.timestamp).toLocaleString()}</td>
                        <td>{Number.isFinite(rec.depth) ? `${rec.depth} m` : 'N/A'} / {Number.isFinite(rec.pressure) ? `${rec.pressure} dbar` : 'N/A'}</td>
                        <td>{rec.salinity !== null && rec.salinity !== undefined ? `${rec.salinity} PSU` : 'N/A'}</td>
                        <td className={rec.oxygenContent !== null && rec.oxygenContent < 4.0 ? 'text-danger font-bold' : ''}>
                          {rec.oxygenContent !== null && rec.oxygenContent !== undefined ? `${rec.oxygenContent} mg/L` : 'N/A'}
                        </td>
                        <td className={rec.temperature !== null && rec.temperature > 15 && rec.depth > 500 ? 'text-warning font-bold' : ''}>
                          {rec.temperature !== null && rec.temperature !== undefined ? `${rec.temperature}°C` : 'N/A'}
                        </td>
                        <td>
                          {rec.ph !== null && rec.ph !== undefined ? rec.ph : 'N/A'}
                        </td>
                        <td className={rec.batteryLevel !== null && rec.batteryLevel < 25 ? 'text-danger font-bold' : ''}>
                          {rec.batteryLevel !== null && rec.batteryLevel !== undefined ? `${rec.batteryLevel}%` : <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>N/A (Argo)</span>}
                        </td>
                        <td>
                          <span className="risk-text" title="Combined robust standardized distance; not a probability">
                            {Number.isFinite(anomalyScore) ? anomalyScore.toFixed(2) : 'Score unavailable'}
                          </span>
                        </td>
                        <td>
                          <div className="tags-container" style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                              {rec.anomalyTypes && rec.anomalyTypes.length > 0 ? (
                                rec.anomalyTypes.map((tag, tIdx) => (
                                  <span key={tIdx} className="tag-pill">{tag}</span>
                                ))
                              ) : (
                                <span className="tag-pill">{rec.explanation || 'STATISTICAL_DISTRIBUTION_DRIFT'}</span>
                              )}
                            </div>
                            <span style={{ fontSize: '11px', color: 'var(--text-secondary)', lineHeight: '1.3' }}>
                              {rec.explanation || (rec.anomalyTypes && rec.anomalyTypes.length > 0
                                ? getAnomalyExplanation(rec.anomalyTypes[0])
                                : getAnomalyExplanation('STATISTICAL_DISTRIBUTION_DRIFT'))}
                            </span>
                          </div>
                        </td>
                        <td>
                          {rec.isSimulated || isDemoMode ? (
                            <span title="Synthetic demo data cannot trigger alerts">Demo only</span>
                          ) : (
                            <button
                              className="btn-xs btn-sms"
                              onClick={() => handleQuickSMSAlert(rec)}
                              disabled={isSendingSMS}
                              title="Dispatch Twilio SMS Alert"
                            >
                              <Send size={12} />
                              <span>SMS Alert</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'predictions' && evaluatedRecords.length > 0 && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3>{isDemoMode ? 'Synthetic demo observations evaluated' : 'Actual ARGO observations evaluated'}</h3>
              <p>Showing the latest {recentObservations.length} of {evaluatedRecords.length} evaluated records. {isDemoMode ? 'All values are synthetic and are only for checking the interface and detector path.' : 'Measurements and screening results below come from these same records.'}</p>
            </div>
          </div>
          <div className="table-responsive">
            <table className="telemetry-table">
              <thead><tr><th>Source</th><th>Float</th><th>Profile time</th><th>Depth (m)</th><th>Pressure (dbar)</th><th>Temperature (°C)</th><th>Salinity (PSU)</th><th>Oxygen (mg/L)</th><th>pH</th><th>QC provenance</th><th>Score</th><th>Screening</th></tr></thead>
              <tbody>{recentObservations.map((record, index) => (
                <tr key={`${record.buoyId}-${record.timestamp}-${record.depth}-${index}`}>
                  <td>{record.retrievalSource || 'ARGOVIS observation in SQLite cache'}</td>
                  <td>{record.buoyId || 'N/A'}</td>
                  <td>{record.timestamp ? new Date(record.timestamp).toLocaleString() : 'N/A'}</td>
                  <td>{Number.isFinite(record.depth) ? record.depth : 'N/A'}</td>
                  <td>{record.pressure !== null && record.pressure !== undefined ? record.pressure : 'N/A'}</td>
                  <td>{record.temperature !== null && record.temperature !== undefined ? record.temperature : 'N/A'}</td>
                  <td>{record.salinity !== null && record.salinity !== undefined ? record.salinity : 'N/A'}</td>
                  <td>{record.oxygenContent !== null && record.oxygenContent !== undefined ? record.oxygenContent : 'N/A'}</td>
                  <td>{record.ph !== null && record.ph !== undefined ? record.ph : 'N/A'}</td>
                  <td>{isDemoMode ? 'Synthetic demo sample' : record.qualityFlags ? 'Per-level QC available' : 'Not retained in SQLite cache'}</td>
                  <td>{Number.isFinite(record.anomalyScore) ? record.anomalyScore.toFixed(2) : 'N/A'}</td>
                  <td>{record.anomalyScore === null ? 'Unscored' : record.isAnomaly ? 'Flagged for review' : 'No threshold flag'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: TSUNAMI & COASTAL FLOOD EARLY WARNING CENTER */}
      {activeTab === 'disasters' && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Radio size={20} color="var(--color-danger)" />
                Tsunami &amp; Coastal Flood Hydrodynamic Indicators
              </h3>
              <p>Experimental hydrodynamic wave speed, coastal ETA, pressure deviation, and storm-surge thermal/salinity indicators derived from live ARGO float measurements. Official warnings are issued by INCOIS / PTWC.</p>
            </div>
          </div>

          <div className="predictions-cards-grid">
            {disasterForecasts.map((d, idx) => {
              const tsunamiPct = Number.isFinite(d.tsunamiRiskPercentage) ? d.tsunamiRiskPercentage : null;
              const floodPct = Number.isFinite(d.floodRiskPercentage) ? d.floodRiskPercentage : null;
              const tsunamiColor = tsunamiPct >= 65 ? 'var(--color-danger)' : tsunamiPct >= 35 ? 'var(--color-warning)' : 'var(--color-success)';
              const floodColor = floodPct >= 65 ? 'var(--color-danger)' : floodPct >= 35 ? 'var(--color-warning)' : 'var(--color-success)';
              const badgeClass = d.tsunamiThreatLevel === 'ELEVATED' || d.floodThreatLevel === 'ELEVATED'
                ? 'badge-critical'
                : d.tsunamiThreatLevel === 'MODERATE' || d.floodThreatLevel === 'MODERATE'
                  ? 'badge-warning'
                  : 'badge-normal';

              return (
                <div key={idx} className={`forecast-card glow-card ${tsunamiPct >= 65 ? 'border-critical' : ''}`}>
                  <div className="forecast-card-header">
                    <div>
                      <span className="buoy-badge">{d.buoyId}</span>
                      <h4 style={{ margin: '4px 0 0 0', fontSize: '16px' }}>{d.buoyName}</h4>
                      <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                        Profile depth: {Number.isFinite(d.oceanDepth) ? `${d.oceanDepth} m` : 'Unavailable'}
                        {d.nearestCoastName ? ` · Nearest: ${d.nearestCoastName}` : ''}
                      </span>
                    </div>
                    <div className={`badge ${badgeClass}`}>
                      {d.tsunamiThreatLevel}
                    </div>
                  </div>

                  <div className="disaster-gauges-row">
                    {/* Tsunami Hydrodynamic Indicator Gauge */}
                    <div className="disaster-gauge-box">
                      <div className="gauge-circle" style={{ borderColor: tsunamiColor }}>
                        <span className="gauge-num" style={{ color: tsunamiColor }}>
                          {tsunamiPct !== null ? `${tsunamiPct}%` : 'N/A'}
                        </span>
                        <span className="gauge-lbl">{d.tsunamiThreatLevel}</span>
                      </div>
                      <div className="gauge-meta">
                        <span>Wave Velocity: <strong>{Number.isFinite(d.waveVelocityKph) ? `${d.waveVelocityKph} km/h` : 'N/A'}</strong></span>
                        <span>Coastal ETA: <strong>{Number.isFinite(d.coastalEtaMinutes) ? `~${d.coastalEtaMinutes} min` : 'N/A'}</strong></span>
                      </div>
                    </div>

                    {/* Coastal Flood / Storm-Surge Indicator Gauge */}
                    <div className="disaster-gauge-box">
                      <div className="gauge-circle" style={{ borderColor: floodColor }}>
                        <span className="gauge-num" style={{ color: floodColor }}>
                          {floodPct !== null ? `${floodPct}%` : 'N/A'}
                        </span>
                        <span className="gauge-lbl">{d.floodThreatLevel}</span>
                      </div>
                      <div className="gauge-meta">
                        <span>Flood Risk: <strong>{d.floodThreatLevel}</strong></span>
                        <span>Pressure dev: <strong>{Number.isFinite(d.pressureZScore) ? `${d.pressureZScore} σ` : 'N/A'}</strong></span>
                      </div>
                    </div>
                  </div>

                  <div className="forecast-reasons" style={{ marginTop: '12px' }}>
                    <strong>Hydrodynamic Risk Indicators:</strong>
                    <ul>
                      {d.tsunamiReasons.concat(d.floodReasons).map((r, rIdx) => (
                        <li key={rIdx}>{r}</li>
                      ))}
                    </ul>
                  </div>

                  <button
                    className={`btn-primary ${tsunamiPct >= 65 ? 'btn-danger-active' : ''}`}
                    style={{ width: '100%', marginTop: '12px', fontSize: '13px' }}
                    disabled={isDemoMode || isSendingSMS}
                    onClick={() => handleQuickSMSAlert({
                      buoyId: d.buoyId,
                      buoyName: d.buoyName,
                      isSimulated: isDemoMode,
                      anomalyScore: d.tsunamiRiskScore,
                      anomalyTypes: [
                        `TSUNAMI_INDICATOR_${d.tsunamiThreatLevel} (${tsunamiPct}%)`,
                        `FLOOD_INDICATOR_${d.floodThreatLevel} (${floodPct}%)`
                      ]
                    })}
                    title={isDemoMode ? 'Static demo data cannot trigger SMS alerts.' : 'Dispatch hydrodynamic advisory SMS via Twilio'}
                  >
                    <Send size={14} />
                    <span>{isDemoMode ? 'Disabled for Static Demo' : 'Dispatch Hydrodynamic Advisory SMS'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: PREDICTIVE OCEAN INTELLIGENCE */}
      {activeTab === 'forecasting' && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3>Predictive Ocean Intelligence</h3>
              <p>Future ocean forecasts use QC-filtered live Argovis profiles. Historical trends and validation are shown separately; ARGO profiles do not support conventional weather forecasts.</p>
            </div>
          </div>
          <div className="forecast-reasons" aria-label="ARGO data coverage">
            <strong>ARGO Data Coverage · SQLite cache</strong>
            {coverage ? <p>{coverage.floats} cached floats · {coverage.distinctProfiles} profiles · {coverage.observations} unique observations · variables: {Object.entries(coverage.availableMeasurements || {}).filter(([, count]) => count > 0).map(([variable]) => variable).join(', ') || 'none'} · time span {coverage.firstObservation ? new Date(coverage.firstObservation).toLocaleDateString() : 'N/A'} – {coverage.lastObservation ? new Date(coverage.lastObservation).toLocaleDateString() : 'N/A'}. These figures describe SQLite cache history only; forecasts below retrieve live Argovis history.</p> : <p>SQLite cache coverage is unavailable. Forecasting still requires a live Argovis profile retrieval.</p>}
          </div>
        </div>
      )}

      {activeTab === 'forecasting' && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3>Selected float live Argovis analysis</h3>
              <p>Retrieves at most the 36 latest full profiles from the live Argovis API for the forecast and validation. This request is read-only and does not persist profile data.</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="input-field" value={selectedFloatId} onChange={event => { setSelectedFloatId(event.target.value); setFloatAnalysis(null); }} disabled={floatAnalysisLoading}>
              <option value="">Choose an ARGO float</option>
              {selectableFloats.map(([floatId, item]) => <option key={floatId} value={floatId.replace(/^ARGO-/, '')}>{floatId} · {item.distinctProfiles} SQLite cache profiles</option>)}
            </select>
            <button className="btn-primary" type="button" onClick={analyzeSelectedFloat} disabled={isDemoMode || !selectedFloatId || floatAnalysisLoading}>
              <Activity size={16} /> {isDemoMode ? 'Live history unavailable for demo data' : floatAnalysisLoading ? 'Retrieving Argovis history…' : 'Analyze live profile history'}
            </button>
          </div>
          {selectedCoverage && <p className="stat-footer">SQLite cache history: {selectedCoverage.distinctProfiles} profiles, {selectedCoverage.firstObservation ? new Date(selectedCoverage.firstObservation).toLocaleDateString() : 'N/A'} to {selectedCoverage.latestObservation ? new Date(selectedCoverage.latestObservation).toLocaleDateString() : 'N/A'}; median profile gap {selectedCoverage.medianProfileIntervalDays ?? 'N/A'} days. This cache count is separate from the live Argovis history retrieved below. Existing cached oxygen values are not rewritten or recalculated; future forecasts recompute oxygen from live profile inputs. {selectedCoverage.eligibilityNote}</p>}
          {floatAnalysisError && <div className="alert-banner banner-error" role="alert">{floatAnalysisError}</div>}
          {floatAnalysisLoading && <div className="empty-state"><Activity size={30} /><p>Fetching live profile metadata and full measurements. No cached or synthetic fallback is used.</p></div>}
          {selectedHistory && <>
            <div className="forecast-reasons">
              <strong>Source: {floatAnalysis.source} · retrieved {new Date(floatAnalysis.requestedAt).toLocaleString()}</strong>
              <p>Float {floatAnalysis.floatId}: {floatAnalysis.metadataProfilesAvailable} distinct profile records listed by Argovis; fetched {selectedHistory.distinctProfilesRetrieved} full profiles (up to {floatAnalysis.fullProfileLimit} most recent). Older profiles not fetched: {floatAnalysis.olderMetadataProfilesNotFetched}; failed full-profile requests: {floatAnalysis.profileFetchFailures}; duplicate profiles removed: {selectedHistory.duplicateProfilesRemoved}; duplicate pressure levels removed: {selectedHistory.duplicateLevelsRemoved}.</p>
              <p>Profile timestamp range: {selectedHistory.firstProfileTimestamp ? new Date(selectedHistory.firstProfileTimestamp).toLocaleString() : 'N/A'} to {selectedHistory.latestObservationTimestamp ? new Date(selectedHistory.latestObservationTimestamp).toLocaleString() : 'N/A'}. Median sampling gap: {selectedHistory.profileIntervalDays?.median ?? 'N/A'} days. Depth coverage: {selectedHistory.depthRangeMeters ? selectedHistory.depthRangeMeters.min + '–' + selectedHistory.depthRangeMeters.max + ' m' : 'N/A'}.</p>
              <p>Forecast quality control: only accepted flags {selectedHistory.qualityControl.acceptedFlags.join(', ')} are used. Bad, missing, estimated flag 8, and any value without an explicit variable QC flag are excluded from trends, validation and forecasts.</p>
                <p>Oxygen input handling: {Array.from(new Set(selectedHistory.profiles.map(profile => profile.oxygenSource ? `${profile.oxygenSource.parameter}: ${profile.oxygenSource.valueState} (mode ${profile.oxygenSource.mode})` : null).filter(Boolean))).join('; ') || 'no oxygen source metadata returned'}. DOXY is converted from µmol/kg to mg/L using EOS-80 seawater density; profiles without temperature/salinity use the documented 1025 kg/m³ reference density fallback.</p>
              <p>Trend estimates are descriptive: the float moves between coordinates and may sample different water masses or seasons. They do not establish a local climate trend or marine heatwave.</p>
              <p>Latest vertical profile: temperature gradient {selectedHistory.latestVerticalStructure?.temperatureCPer100m ?? 'N/A'} °C/100 m; salinity gradient {selectedHistory.latestVerticalStructure?.salinityPsuPer100m ?? 'N/A'} PSU/100 m; maximum absolute temperature-gradient stratification proxy {selectedHistory.latestVerticalStructure?.temperatureStratificationProxy ?? 'N/A'} °C/100 m. This is a vertical structure indicator, not a density-derived stability calculation.</p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '14px 0' }}>
              <label htmlFor="analysis-depth-band">Comparable depth band</label>
              <select id="analysis-depth-band" className="input-field" value={selectedDepthBand} onChange={event => setSelectedDepthBand(event.target.value)}>
                {selectedHistory.bands.map(band => <option key={band.depthBand.minMeters} value={String(band.depthBand.minMeters)}>{band.depthBand.minMeters}–{band.depthBand.maxMeters} m</option>)}
              </select>
            </div>
            <section aria-labelledby="future-ocean-forecast-title" style={{ marginTop: '20px' }}>
              <div className="panel-header"><div><h3 id="future-ocean-forecast-title">Future Ocean Forecast</h3><p>Data-driven estimates from live Argovis profile history for float {floatAnalysis.floatId}. Each horizon is labeled as a persistence reference, experimental projection, or a projection that beat persistence on independent final chronological evaluation.</p></div></div>
              <div className="forecast-reasons"><strong>Forecast run metadata</strong><p>Source: {floatAnalysis.source} · Float WMO ID: {floatAnalysis.floatId} · Latest observation: {selectedHistory.latestObservationTimestamp ? new Date(selectedHistory.latestObservationTimestamp).toLocaleString() : 'N/A'} · Forecast generated: {new Date(floatAnalysis.requestedAt).toLocaleString()} · Live profiles fetched: {selectedHistory.distinctProfilesRetrieved} (metadata listed: {floatAnalysis.metadataProfilesAvailable}; SQLite cache counts are reported separately above).</p><p>Linear projections require at least 3 QC-accepted timestamps. A 30-day trend projection additionally requires at least 5 observations across 60 days with adequate sampling. Model choice uses the earlier chronological segment; the later segment is reserved for final evaluation. A validated label requires at least 3 paired independent final cases and lower MAE than persistence. When trend limits are not met, the latest value is shown as a persistence reference. Oxygen is converted from Argovis DOXY µmol/kg to mg/L with seawater density; profile details identify whether the selected Argovis oxygen field was raw or adjusted. AR(1) is used only when stricter regular-cadence checks pass.</p></div>
              {currentBand?.fields?.length ? <div className="predictions-cards-grid" style={{ marginTop: '12px' }}>
              {currentBand.fields.map(field => <div className="forecast-card glow-card future-forecast-card" key={field.variable}>
                <div className="forecast-card-header"><div><h4>{field.label} · Float {floatAnalysis.floatId} · {field.depthBand.minMeters}–{field.depthBand.maxMeters} m</h4><span>{field.distinctProfiles} QC-accepted live timestamps · {field.algorithm}</span></div><span className="badge badge-warning">{field.forecasts.some(item => item.status === 'Validated projection') ? 'Validated projection' : 'Experimental / reference'}</span></div>
                <p className="forecast-latest">Latest observed: <strong>{field.latestValue === null ? 'N/A' : field.latestValue + (field.unit ? ' ' + field.unit : '')}</strong> · {field.latestTimestamp ? new Date(field.latestTimestamp).toLocaleString() : 'No QC-accepted observation'}.</p>
                {field.history.length > 0 && <div className="future-forecast-chart"><ResponsiveContainer><LineChart data={buildForecastChartData(field)} margin={{ top: 8, right: 12, left: 2, bottom: 18 }}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="timestamp" tickFormatter={value => new Date(value).toLocaleDateString()} minTickGap={28} /><YAxis width={58} /><Tooltip labelFormatter={value => new Date(value).toLocaleString()} formatter={(value, name) => [Number(value).toFixed(4) + (field.unit ? ' ' + field.unit : ''), name]} /><Line type="monotone" dataKey="observedValue" name="Observed history" stroke="var(--color-primary)" dot={props => props.payload?.isLatestObservation ? <circle cx={props.cx} cy={props.cy} r={5} fill="var(--color-primary)" stroke="var(--bg-card)" strokeWidth={2} /> : null} isAnimationActive={false} /><Line type="linear" dataKey="persistenceValue" name="Persistence reference" stroke="var(--color-warning)" strokeDasharray="2 4" connectNulls dot={false} isAnimationActive={false} /><Line type="linear" dataKey="forecastValue" name="Future estimate points" stroke="var(--color-success)" strokeDasharray="5 4" connectNulls dot={props => <circle cx={props.cx} cy={props.cy} r={5} fill={props.payload?.projectionType === 'persistence_reference' ? 'var(--color-warning)' : 'var(--color-success)'} stroke="var(--bg-card)" strokeWidth={2} />} isAnimationActive={false}><ErrorBar dataKey="intervalError" width={4} stroke="var(--color-warning)" direction="y" /></Line></LineChart></ResponsiveContainer><small>Observed history (solid) · future estimates (green dashed) · persistence reference (amber dotted) · amber error bars show descriptive empirical residual ranges when available.</small></div>}
                <div className="forecast-horizon-list">
                  <div className="forecast-horizon-row"><span>Current</span><strong>{field.latestValue === null ? 'Unavailable' : field.latestValue + (field.unit ? ' ' + field.unit : '')}</strong><span>Latest QC-accepted observation</span></div>
                  {field.forecasts.map(forecast => {
                    const model = forecast.validation.model;
                    const baseline = forecast.validation.persistencePaired ? forecast.validation.persistence : forecast.validation.persistenceOverall;
                    const hasEstimate = forecast.value !== null && Number.isFinite(Number(forecast.value));
                    const skillLabel = forecast.status || (hasEstimate ? 'Experimental projection' : 'Insufficient data');
                    return <div className="forecast-horizon-row" key={forecast.horizonDays}>
                      <span>+{forecast.horizonDays} days · {forecast.validAt ? new Date(forecast.validAt).toLocaleDateString() : 'N/A'}</span>
                      <strong>{hasEstimate ? forecast.value + (field.unit ? ' ' + field.unit : '') : 'Unavailable'}</strong>
                      <span>{forecast.algorithm || 'No forecast model'} · {skillLabel}</span>
                      <span>{forecast.interpretation || forecast.reason}</span>
                      <span>Persistence reference: {forecast.persistenceBaseline === null ? 'Unavailable' : forecast.persistenceBaseline + (field.unit ? ' ' + field.unit : '')} (latest accepted value carried forward)</span>
                      <span>Candidate MAE/RMSE: {model?.mae === null || model?.mae === undefined ? 'N/A' : model.mae.toFixed(4) + ' / ' + model.rmse.toFixed(4) + (field.unit ? ' ' + field.unit : '')} (n={model?.count ?? 0}) · persistence MAE/RMSE: {baseline?.mae === null || baseline?.mae === undefined ? 'N/A' : baseline.mae.toFixed(4) + ' / ' + baseline.rmse.toFixed(4) + (field.unit ? ' ' + field.unit : '')} (n={baseline?.count ?? 0}){forecast.validation.persistencePaired ? ' on identical cases' : ' (unpaired reference sample)'}</span>
                      {forecast.uncertainty && <span>Empirical holdout residual range: {forecast.uncertainty.lower} to {forecast.uncertainty.upper}{field.unit ? ' ' + field.unit : ''} (5th–95th percentiles, n={forecast.uncertainty.sampleCount}); descriptive, not calibrated coverage.</span>}
                      {forecast.projectionType === 'persistence_reference' && <span className="forecast-caution">Low confidence: no-change reference only. {forecast.reason}</span>}
                      {forecast.status === 'Experimental projection' && <span className="forecast-caution">Experimental estimate; predictive skill has not been demonstrated. {forecast.reason}</span>}
                    </div>;
                  })}
                </div>
              </div>)}
              </div> : <div className="empty-state"><AlertTriangle size={28} /><p>No valid live Argovis measurements are available in this depth band, so no forecast can be calculated.</p></div>}
            </section>
            {currentBand?.fields?.length ? <div className="predictions-cards-grid" style={{ marginTop: '20px' }}>
              {currentBand.fields.map(field => <div className="forecast-card glow-card" key={field.variable}>
                <div className="forecast-card-header"><div><h4>{field.label} · {field.depthBand.minMeters}–{field.depthBand.maxMeters} m historical analysis</h4><span>{field.distinctProfiles} valid profile timestamps · latest {field.latestTimestamp ? new Date(field.latestTimestamp).toLocaleDateString() : 'N/A'}</span></div><span className="badge badge-warning">{field.algorithm}</span></div>
                {field.history.length > 1 && <div style={{ width: '100%', height: 220, marginTop: '12px' }}><ResponsiveContainer><LineChart data={field.history} margin={{ top: 8, right: 12, left: 2, bottom: 18 }}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="timestamp" tickFormatter={value => new Date(value).toLocaleDateString()} minTickGap={28} /><YAxis width={52} /><Tooltip labelFormatter={value => new Date(value).toLocaleString()} formatter={value => [Number(value).toFixed(4) + ' ' + field.unit, field.label]} /><Line type="monotone" dataKey="value" name={field.label} stroke="var(--color-primary)" dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer></div>}
                <p>{field.trend ? 'Observed trend: ' + field.trend.direction + ', slope ' + field.trend.slopePerDay + ' ' + field.unit + '/day; first-to-latest change ' + field.trend.changeFirstToLatest + ' ' + field.unit + '.' : 'Trend unavailable: at least 3 valid distinct profile timestamps are required.'}</p>
                <p>Latest historical screen: {field.latestValue ?? 'N/A'} {field.unit} · {field.latestHistoricalStatus}{field.historicalRange ? ' (prior 5th–95th percentile: ' + field.historicalRange.lower5th + ' to ' + field.historicalRange.upper95th + ' ' + field.unit + ', n=' + field.historicalRange.sampleCount + ')' : ''}. This is a statistical range screen, not an event probability.</p>
                <div className="forecast-reasons"><strong>Chronological model selection and independent final evaluation</strong><p>The earlier 70% chronological segment selects the model; these MAE/RMSE values use the later 30% only and do not select it. A validated status requires at least 3 paired independent final cases and candidate MAE below persistence.</p><ul>{[7, 30].map(horizon => <li key={horizon}><strong>{horizon}-day</strong>: linear final MAE/RMSE {field.validation[horizon].linear.mae === null ? 'N/A' : field.validation[horizon].linear.mae.toFixed(4) + ' / ' + field.validation[horizon].linear.rmse.toFixed(4) + ' ' + field.unit + ' (n=' + field.validation[horizon].linear.count + ', persistence on same final cases ' + (field.validation[horizon].linear.persistence?.mae === null ? 'N/A' : field.validation[horizon].linear.persistence.mae.toFixed(4) + ' / ' + field.validation[horizon].linear.persistence.rmse.toFixed(4) + ' ' + field.unit + ' (n=' + field.validation[horizon].linear.persistence.count + ')') + ')'}; AR(1) final MAE/RMSE {field.validation[horizon].ar1.mae === null ? 'N/A' : field.validation[horizon].ar1.mae.toFixed(4) + ' / ' + field.validation[horizon].ar1.rmse.toFixed(4) + ' ' + field.unit + ' (n=' + field.validation[horizon].ar1.count + ', persistence on same final cases ' + (field.validation[horizon].ar1.persistence?.mae === null ? 'N/A' : field.validation[horizon].ar1.persistence.mae.toFixed(4) + ' / ' + field.validation[horizon].ar1.persistence.rmse.toFixed(4) + ' ' + field.unit + ' (n=' + field.validation[horizon].ar1.persistence.count + ')') + ')'}; selection segment MAE: linear {field.validation[horizon].linear.selection.mae === null ? 'N/A' : field.validation[horizon].linear.selection.mae.toFixed(4) + ' (n=' + field.validation[horizon].linear.selectionCount + ')'}, AR(1) {field.validation[horizon].ar1.selection.mae === null ? 'N/A' : field.validation[horizon].ar1.selection.mae.toFixed(4) + ' (n=' + field.validation[horizon].ar1.selectionCount + ')'}.</li>)}</ul></div>
              </div>)}
            </div> : <div className="empty-state"><AlertTriangle size={28} /><p>No QC-accepted measurements are available for this depth band.</p></div>}
            <details className="forecast-reasons"><summary>Recent Argovis profile identifiers and timestamps</summary><ul>{selectedHistory.profiles.slice(-12).reverse().map(profile => <li key={profile.profileId}>{profile.profileId} · cycle {profile.cycleNumber ?? 'N/A'} · observation {new Date(profile.timestamp).toLocaleString()} · Argovis updated {profile.argovisUpdatedAt ? new Date(profile.argovisUpdatedAt).toLocaleString() : 'N/A'} · location {profile.coordinates ? profile.coordinates[1] + '° lat, ' + profile.coordinates[0] + '° lon' : 'N/A'} · {profile.levels} unique levels · variables: {profile.variables.join(', ') || 'N/A'} · sources: {profile.source.join(', ') || 'N/A'} · QC arrays: {profile.qualityFlagsAvailable.join(', ') || 'unavailable'}</li>)}</ul></details>
          </>}
        </div>
      )}

      {/* TAB 4: ALGORITHM & MATHEMATICAL FORMULAS */}
      {activeTab === 'formulas' && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3>Mathematical Foundations & Disaster Physics</h3>
              <p>Formal equations governing FloatChat AI's ML Anomaly, Tsunami & Flood Engine</p>
            </div>
          </div>

          <div className="math-formulas-grid">
            <div className="formula-box">
              <div className="formula-title">1. Shallow Water Tsunami Wave Velocity Formula</div>
              <div className="formula-equation">
                {"v = sqrt( g * h )   ==>   v_km/h = sqrt( 9.81 * h ) * 3.6"}
              </div>
              <p className="formula-desc">
                The physics formula is valid when seafloor depth is known, but the app's ARGO profile depth is a sampled water-column level, not bathymetry. This engine does not calculate tsunami speed or coastal ETA.
              </p>
            </div>

            <div className="formula-box">
              <div className="formula-title">2. Hydrostatic Bottom Pressure Differential (Tsunami Triggering)</div>
              <div className="formula-equation">
                {"ΔP = ρ * g * Δh"}
              </div>
              <p className="formula-desc">
                This relation requires seafloor bottom-pressure time series. ARGO profile pressure is measured at changing depths and cannot be used here as a tsunami trigger.
              </p>
            </div>

            <div className="formula-box">
              <div className="formula-title">3. Robust depth-aware anomaly screen</div>
              <div className="formula-equation">
                {"z = (x - median) / (1.4826 × MAD)"}
              </div>
              <p className="formula-desc">
                Uses a float-specific 100 m depth band when it has at least 8 values, otherwise a same-depth regional band when it has at least 12. Insufficient baselines produce no score. The screening threshold has not been independently validated.
              </p>
            </div>

            <div className="formula-box">
              <div className="formula-title">4. Combined screening score</div>
              <div className="formula-equation">
                {"D = sqrt( sum_k z_k^2 ); flag if any |z_k| >= 3.5"}
              </div>
              <p className="formula-desc">
                Combines available feature deviations for ranking only; the decision threshold is per-feature robust z. No covariance matrix, Isolation Forest, calibrated probability, or independent performance estimate is implemented.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ACCURACY TEXT REPORT VIEW */}
      {activeTab === 'report' && (
        <div className="panel-card">
          <div className="panel-header">
            <div>
              <h3>Generated Technical Accuracy Report</h3>
              <p>{isDemoMode ? 'This report is for the latest live/cache evaluation; the static demo is never written to it.' : <>Exported automatically to <code>backend/data/ML_ANOMALY_ALGORITHM_ACCURACY_REPORT.txt</code></>}</p>
            </div>
            <button className="btn-primary" onClick={handleDownloadReport} disabled={isDemoMode} title={isDemoMode ? 'The report contains live/cache evaluation only.' : 'Download the latest live/cache evaluation report.'}>
              <Download size={16} />
              <span>{isDemoMode ? 'Live Report Only' : 'Download Text File'}</span>
            </button>
          </div>

          <div className="code-viewer">
            <pre>{reportText || 'Loading report content...'}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export default MLAnomalyCenter;
