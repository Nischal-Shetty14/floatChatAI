function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function depthBand(record) {
  if (record.depth === null || record.depth === undefined) return null;
  const depth = Number(record.depth);
  return Number.isFinite(depth) ? Math.floor(depth / 100) : null;
}
function robustStats(values) {
  const center = median(values);
  if (center === null) return { center: null, scale: null, count: 0 };
  const mad = median(values.filter(Number.isFinite).map(value => Math.abs(value - center)));
  return { center, scale: mad === null ? null : 1.4826 * mad, count: values.filter(Number.isFinite).length };
}

export const OCEAN_SCREEN_FIELDS = [
  { key: 'temperature', label: 'TEMPERATURE', unit: '°C' },
  { key: 'salinity', label: 'SALINITY', unit: ' PSU' },
  { key: 'oxygenContent', label: 'OXYGEN', unit: ' mg/L' },
  { key: 'ph', label: 'PH', unit: '' }
];

function buildDepthBaselines(dataset, fields) {
  const profileGroups = new Map();
  for (const record of dataset) {
    const band = depthBand(record);
    if (band === null) continue;
    const profileKey = `${record.buoyId || 'unknown'}|${record.timestamp}|${band}`;
    for (const field of fields) {
      const value = record[field.key] === null || record[field.key] === undefined ? NaN : Number(record[field.key]);
      if (!Number.isFinite(value)) continue;
      if (!profileGroups.has(profileKey)) profileGroups.set(profileKey, { buoyId: record.buoyId, band, values: new Map() });
      const group = profileGroups.get(profileKey);
      if (!group.values.has(field.key)) group.values.set(field.key, []);
      group.values.get(field.key).push(value);
    }
  }
  const groups = new Map();
  for (const profile of profileGroups.values()) for (const [fieldKey, values] of profile.values) {
    const profileValue = median(values);
    for (const key of [`float:${profile.buoyId}:${profile.band}:${fieldKey}`, `regional:${profile.band}:${fieldKey}`]) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(profileValue);
    }
  }
  const stats = new Map([...groups].map(([key, values]) => [key, robustStats(values)]));
  return (record, field) => {
    const band = depthBand(record);
    if (band === null) return null;
    const local = stats.get(`float:${record.buoyId}:${band}:${field.key}`);
    if (local?.count >= 8 && local.scale > 0) return { ...local, basis: 'profile-median baseline for this float and 100 m depth band' };
    const regional = stats.get(`regional:${band}:${field.key}`);
    if (regional?.count >= 12 && regional.scale > 0) return { ...regional, basis: 'profile-median baseline across floats in the same 100 m depth band' };
    return null;
  };
}

/** Existing robust detector, kept pure so the real calculation can be tested without importing DB code. */
export function screenFloatDepthMad(dataset, fields) {
  const started = performance.now();
  const baselineFor = buildDepthBaselines(dataset, fields);
  const records = dataset.map(record => {
    const components = [];
    for (const field of fields) {
      const value = record[field.key] === null || record[field.key] === undefined ? null : Number(record[field.key]);
      if (!Number.isFinite(value)) continue;
      const baseline = baselineFor(record, field);
      if (!baseline) continue;
      const z = (value - baseline.center) / baseline.scale;
      components.push({ ...field, value, z, baseline });
    }
    const score = components.length ? Math.sqrt(components.reduce((sum, item) => sum + item.z ** 2, 0)) : null;
    const strongest = components.slice().sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    const anomalous = strongest.filter(item => Math.abs(item.z) >= 3.5);
    const explanation = anomalous.map(item => `${item.label.toLowerCase()} ${item.value}${item.unit} is ${item.z.toFixed(1)} robust standard deviations from the ${item.baseline.basis} (median ${item.baseline.center.toFixed(3)}, n=${item.baseline.count})`).join('; ');
    return {
      ...record,
      isolationForestScore: null,
      standardizedEuclideanDist: score === null ? null : Number(score.toFixed(4)),
      mahalanobisDist: null,
      ensembleAnomalyScore: score === null ? null : Number(score.toFixed(4)),
      anomalyScore: score === null ? null : Number(score.toFixed(4)),
      riskPercentage: null,
      isAnomaly: anomalous.length > 0,
      groundTruth: typeof record.groundTruth === 'boolean' ? record.groundTruth : null,
      anomalyTypes: anomalous.map(item => `${item.label}_ROBUST_DEPTH_BASELINE`),
      explanation: explanation || (score === null ? 'Insufficient same-depth baseline data or no supported ocean measurements.' : 'No measured ocean variable exceeded the robust screening threshold.'),
      robustComponents: components.map(item => ({ feature: item.key, value: item.value, robustZ: Number(item.z.toFixed(3)), baseline: item.baseline.basis, baselineCount: item.baseline.count })),
      severity: anomalous.some(item => Math.abs(item.z) >= 5) ? 'CRITICAL' : (anomalous.length ? 'WARNING' : 'NORMAL')
    };
  });
  return { records, inferenceTimeMs: Number((performance.now() - started).toFixed(3)) };
}

/**
 * Compare the active screen with a regional-only robust MAD reference on the
 * same records. These are descriptive comparisons, not performance metrics:
 * neither screen is treated as ground truth.
 */
export function benchmarkRobustScreens(dataset, analyzedRecords, currentInferenceTimeMs = null) {
  const started = performance.now();
  const fields = ['temperature', 'salinity', 'oxygenContent', 'ph'];
  const profiles = new Map();
  for (const record of dataset) {
    const band = depthBand(record);
    if (band === null) continue;
    const key = `${record.buoyId || 'unknown'}|${record.timestamp}|${band}`;
    if (!profiles.has(key)) profiles.set(key, { band, values: new Map() });
    const profile = profiles.get(key);
    for (const field of fields) {
      const value = record[field] == null ? NaN : Number(record[field]);
      if (!Number.isFinite(value)) continue;
      if (!profile.values.has(field)) profile.values.set(field, []);
      profile.values.get(field).push(value);
    }
  }
  const regionalValues = new Map();
  for (const profile of profiles.values()) {
    for (const [field, values] of profile.values) {
      const key = `${profile.band}|${field}`;
      if (!regionalValues.has(key)) regionalValues.set(key, []);
      regionalValues.get(key).push(median(values));
    }
  }
  const regionalStats = new Map([...regionalValues].map(([key, values]) => [key, robustStats(values)]));
  const regionalResults = dataset.map((record, index) => {
    const components = [];
    const band = depthBand(record);
    if (band !== null) for (const field of fields) {
      const value = record[field] == null ? NaN : Number(record[field]);
      const stats = regionalStats.get(`${band}|${field}`);
      if (Number.isFinite(value) && stats?.count >= 12 && stats.scale > 0) {
        components.push((value - stats.center) / stats.scale);
      }
    }
    return { index, score: components.length ? Math.sqrt(components.reduce((sum, z) => sum + z ** 2, 0)) : null,
      flagged: components.some(z => Math.abs(z) >= 3.5) };
  });
  const baselineMs = Number((performance.now() - started).toFixed(3));
  const activeByIndex = analyzedRecords;
  const comparable = regionalResults.filter(result => result.score !== null && activeByIndex[result.index]?.anomalyScore !== null);
  const activeFlags = comparable.filter(result => activeByIndex[result.index].isAnomaly).length;
  const baselineFlags = comparable.filter(result => result.flagged).length;
  const agreements = comparable.filter(result => activeByIndex[result.index].isAnomaly === result.flagged).length;
  const quantiles = (values) => {
    const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
    const at = p => sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)].toFixed(4)) : null;
    return { median: at(.5), p90: at(.9), p95: at(.95), p99: at(.99), max: at(1) };
  };
  const activeScores = comparable.map(result => activeByIndex[result.index].anomalyScore);
  const baselineScores = comparable.map(result => result.score);
  const count = comparable.length;
  const model = (name, algorithm, flagged, elapsedMs, scores) => ({
    name, algorithm, recordsScored: count, detections: flagged,
    detectionRate: count ? Number((flagged / count).toFixed(4)) : null,
    inferenceTimeMs: elapsedMs === null ? null : Number(elapsedMs.toFixed(3)),
    scoreQuantiles: quantiles(scores),
    classificationMetrics: null,
    classificationMetricsStatus: 'NOT_EVALUATED_NO_INDEPENDENT_LABELS'
  });
  return {
    evaluationStatus: 'DESCRIPTIVE_UNSUPERVISED_COMPARISON',
    evaluationMethod: 'Both screens run on the same Argovis/cache observation rows and comparable scored subset. No anomaly labels are available; neither model output is treated as truth.',
    threshold: 'Flag a record when any measured variable has |robust z| >= 3.5.',
    comparableRecords: count,
    dataRows: dataset.length,
    distinctProfiles: new Set(dataset.map(row => `${row.buoyId}|${row.timestamp}`)).size,
    baselineMinimumProfilesPerDepthBand: 12,
    activeVsBaselineAgreementRate: count ? Number((agreements / count).toFixed(4)) : null,
    activeVsBaselineDisagreements: count - agreements,
    proxyMeasureCaveat: 'Score quantiles, detection rates and agreement describe screening behaviour only. They do not measure accuracy, precision, recall, ROC-AUC, false-positive rate, or predictive skill.',
    models: [
      model('Current float/depth robust MAD screen', 'Per-float and 100 m depth-band profile median/MAD; regional same-depth fallback; Euclidean combination of measured-variable robust z-scores.', activeFlags, currentInferenceTimeMs, activeScores),
      model('Regional depth-band MAD baseline', 'Regional profile median/MAD within each 100 m depth band; at least 12 distinct profiles for each variable; same |z| >= 3.5 threshold.', baselineFlags, baselineMs, baselineScores)
    ],
    unavailableMetrics: ['accuracy', 'precision', 'recall', 'F1', 'ROC-AUC', 'confusion matrix', 'false-positive rate'],
    unavailableMetricsReason: 'These require independent expert-reviewed anomaly labels, which are not present in this dataset.'
  };
}

