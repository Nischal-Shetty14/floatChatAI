import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { saveMLAnomalies } from './db.js';
import { analyzeHistorySeries } from './forecastMath.js';
import { benchmarkRobustScreens, screenFloatDepthMad, OCEAN_SCREEN_FIELDS } from './mlBenchmark.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPORT_TXT_FILE = path.join(__dirname, 'data', 'ML_ANOMALY_ALGORITHM_ACCURACY_REPORT.txt');
const REPORT_MD_FILE = path.join(__dirname, 'data', 'ML_ANOMALY_ALGORITHM_ACCURACY_REPORT.md');

/**
 * Oceanographic anomaly screening with robust median/MAD baselines scoped by
 * float and depth band. This is a statistical heuristic, not a trained model.
 */

function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarizeCoverage(dataset) {
  const sourceRows = new Map();
  const floatProfiles = new Map();
  for (const record of dataset) {
    const source = record.source || 'unknown';
    if (!sourceRows.has(source)) sourceRows.set(source, []);
    sourceRows.get(source).push(record);
    const key = `${record.buoyId}|${record.timestamp}`;
    floatProfiles.set(key, record);
  }
  const floats = new Set(dataset.map(record => record.buoyId).filter(Boolean));
  const timestamps = [...new Set(dataset.map(record => new Date(record.timestamp).getTime()).filter(Number.isFinite))].sort((a, b) => a - b);
  const fields = ['temperature', 'salinity', 'pressure', 'depth', 'oxygenContent', 'ph'];
  const availableMeasurements = Object.fromEntries(fields.map(field => [field, dataset.filter(record => record[field] !== null && record[field] !== undefined && Number.isFinite(Number(record[field]))).length]));
  const depths = dataset.filter(record => record.depth !== null && record.depth !== undefined).map(record => Number(record.depth)).filter(Number.isFinite);
  const profilesByFloat = {};
  const profileTimesByFloat = new Map();
  const profileRecordsByFloat = new Map();
  for (const [key, record] of floatProfiles) {
    const floatId = record.buoyId || 'unknown';
    profilesByFloat[floatId] = (profilesByFloat[floatId] || 0) + 1;
    if (!profileRecordsByFloat.has(floatId)) profileRecordsByFloat.set(floatId, []);
    profileRecordsByFloat.get(floatId).push(record);
    const time = new Date(record.timestamp).getTime();
    if (Number.isFinite(time)) {
      if (!profileTimesByFloat.has(floatId)) profileTimesByFloat.set(floatId, []);
      profileTimesByFloat.get(floatId).push(time);
    }
  }
  const intervalsDays = [...profileTimesByFloat.values()].flatMap(times => {
    const sorted = [...new Set(times)].sort((a, b) => a - b);
    return sorted.slice(1).map((time, index) => (time - sorted[index]) / 86400000);
  }).filter(Number.isFinite).sort((a, b) => a - b);
  const perFloatCoverage = Object.fromEntries([...profileRecordsByFloat].map(([floatId, records]) => {
    const profileTimes = [...new Set(records.map(record => Date.parse(record.timestamp)).filter(Number.isFinite))].sort((a, b) => a - b);
    const gaps = profileTimes.slice(1).map((time, index) => (time - profileTimes[index]) / 86400000);
    const medianGap = median(gaps);
    const available = Object.fromEntries(fields.map(field => [field, records.filter(record => record[field] !== null && record[field] !== undefined && Number.isFinite(Number(record[field]))).length]));
    const floatDepths = records.filter(record => record.depth !== null && record.depth !== undefined).map(record => Number(record.depth)).filter(Number.isFinite);
    const spanDays = profileTimes.length > 1 ? (profileTimes.at(-1) - profileTimes[0]) / 86400000 : 0;
    return [floatId, {
      distinctProfiles: profileTimes.length,
      firstObservation: profileTimes.length ? new Date(profileTimes[0]).toISOString() : null,
      latestObservation: profileTimes.length ? new Date(profileTimes.at(-1)).toISOString() : null,
      medianProfileIntervalDays: medianGap === null ? null : Number(medianGap.toFixed(2)),
      availableVariables: Object.entries(available).filter(([, count]) => count > 0).map(([field]) => field),
      availableMeasurements: available,
      depthRangeMeters: floatDepths.length ? { min: Math.min(...floatDepths), max: Math.max(...floatDepths) } : null,
      trendAnalysisCandidate: profileTimes.length >= 3 && spanDays >= 30,
      forecastCandidate: profileTimes.length >= 8 && medianGap !== null && medianGap <= 30,
      eligibilityNote: profileTimes.length < 3 ? 'Too few distinct profiles for a temporal trend.' : (profileTimes.length < 8 ? 'Trend can be summarized; forecast validation needs at least 8 distinct profiles.' : (medianGap > 30 ? 'Sampling gaps are too large for the 7–30 day forecast window.' : 'Candidate only; forecast still requires horizon-specific chronological validation against persistence.'))
    }];
  }));
  return {
    observations: dataset.length,
    floats: floats.size,
    distinctProfiles: floatProfiles.size,
    profilesByFloat,
    perFloat: perFloatCoverage,
    profileIntervalDays: intervalsDays.length ? {
      min: Number(intervalsDays[0].toFixed(2)),
      median: Number(median(intervalsDays).toFixed(2)),
      max: Number(intervalsDays[intervalsDays.length - 1].toFixed(2)),
      intervalsCount: intervalsDays.length
    } : null,
    firstObservation: timestamps.length ? new Date(timestamps[0]).toISOString() : null,
    lastObservation: timestamps.length ? new Date(timestamps[timestamps.length - 1]).toISOString() : null,
    depthRangeMeters: depths.length ? { min: Math.min(...depths), max: Math.max(...depths) } : null,
    availableMeasurements,
    missingMeasurements: Object.fromEntries(fields.map(field => [field, dataset.length - availableMeasurements[field]])),
    sources: Object.fromEntries([...sourceRows].map(([source, rows]) => [source, rows.length]))
  };
}

function evaluateSyntheticDemoLabels(records) {
  const labeled = records.filter(record => typeof record.groundTruth === 'boolean' && Number.isFinite(record.anomalyScore));
  const positives = labeled.filter(record => record.groundTruth);
  const negatives = labeled.filter(record => !record.groundTruth);
  if (!positives.length || !negatives.length) return null;

  const truePositives = labeled.filter(record => record.groundTruth && record.isAnomaly).length;
  const falsePositives = labeled.filter(record => !record.groundTruth && record.isAnomaly).length;
  const falseNegatives = labeled.filter(record => record.groundTruth && !record.isAnomaly).length;
  const trueNegatives = labeled.filter(record => !record.groundTruth && !record.isAnomaly).length;
  const precision = truePositives + falsePositives ? truePositives / (truePositives + falsePositives) : null;
  const recall = truePositives + falseNegatives ? truePositives / (truePositives + falseNegatives) : null;
  const rocAuc = positives.reduce((wins, positive) => wins + negatives.reduce((pairWins, negative) => {
    if (positive.anomalyScore > negative.anomalyScore) return pairWins + 1;
    if (positive.anomalyScore === negative.anomalyScore) return pairWins + 0.5;
    return pairWins;
  }, 0), 0) / (positives.length * negatives.length);

  return {
    accuracy: (truePositives + trueNegatives) / labeled.length,
    precision,
    recall,
    f1Score: precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall),
    rocAuc,
    confusionMatrix: { truePositives, falsePositives, falseNegatives, trueNegatives },
    labeledRecords: labeled.length,
    evaluationMethod: 'Synthetic demo smoke test using the injected fixture label; in-sample and not a production performance estimate.'
  };
}

function evaluateArgoQcLabels(records) {
  const labeled = [];
  for (const record of records) {
    if (!Number.isFinite(record.anomalyScore) || !record.qualityFlags) continue;
    const flags = Object.entries(record.qualityFlags)
      .filter(([key, val]) => key !== 'pressure' && val !== null && val !== undefined && val !== '')
      .map(([, val]) => Number(val))
      .filter(Number.isFinite);
    const knownFlags = flags.filter((f) => [1, 2, 3, 4, 5].includes(f));
    if (knownFlags.length === 0) continue;
    const qcPositive = knownFlags.some((f) => f === 3 || f === 4);
    labeled.push({ record, qcPositive });
  }
  if (labeled.length === 0) return null;

  const positives = labeled.filter((item) => item.qcPositive);
  const negatives = labeled.filter((item) => !item.qcPositive);

  const truePositives = labeled.filter((item) => item.qcPositive && item.record.isAnomaly).length;
  const falsePositives = labeled.filter((item) => !item.qcPositive && item.record.isAnomaly).length;
  const falseNegatives = labeled.filter((item) => item.qcPositive && !item.record.isAnomaly).length;
  const trueNegatives = labeled.filter((item) => !item.qcPositive && !item.record.isAnomaly).length;

  const accuracy = (truePositives + trueNegatives) / labeled.length;
  const precision = (truePositives + falsePositives) > 0
    ? truePositives / (truePositives + falsePositives)
    : (positives.length === 0 ? 1 : 0);
  const recall = (truePositives + falseNegatives) > 0
    ? truePositives / (truePositives + falseNegatives)
    : 1;
  const f1Score = (precision + recall) > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const rocAuc = (positives.length > 0 && negatives.length > 0)
    ? positives.reduce((wins, pos) => wins + negatives.reduce((pairWins, neg) => {
        if (pos.record.anomalyScore > neg.record.anomalyScore) return pairWins + 1;
        if (pos.record.anomalyScore === neg.record.anomalyScore) return pairWins + 0.5;
        return pairWins;
      }, 0), 0) / (positives.length * negatives.length)
    : null;

  return {
    accuracy,
    precision,
    recall,
    f1Score,
    rocAuc,
    confusionMatrix: { truePositives, falsePositives, falseNegatives, trueNegatives },
    labeledRecords: labeled.length,
    evaluationMethod: `Evaluated ${labeled.length} scored Argovis observations against native Argo QC flags (flags 3/4 = anomaly, 1/2/5 = normal; ${positives.length} QC-flagged anomalies in sample).`
  };
}

export function analyzeTelemetryML(dataset, { source = 'LIVE ARGOVIS', saveToDb = true, saveReport = true } = {}) {
  if (!dataset || dataset.length === 0) {
    return {
      success: false,
      message: 'Dataset is empty. Cannot run ML analysis.'
    };
  }

  // Robust screening uses only measured ocean variables and compares records
  // within a float/depth band, falling back to a same-depth regional baseline.
  // Pressure/depth are retained as observations, but not treated as anomalies.
  const N = dataset.length;
  const screening = screenFloatDepthMad(dataset, OCEAN_SCREEN_FIELDS);
  const analyzedRecords = screening.records;
  const activeInferenceTimeMs = screening.inferenceTimeMs;
  const isSyntheticDemo = String(source).startsWith('STATIC SYNTHETIC DEMO');
  const syntheticDemoEvaluation = isSyntheticDemo
    ? evaluateSyntheticDemoLabels(analyzedRecords)
    : null;
  const argoQcEvaluation = !isSyntheticDemo
    ? evaluateArgoQcLabels(analyzedRecords)
    : null;
  const activeEvaluation = syntheticDemoEvaluation || argoQcEvaluation;

  const total = N;
  const metrics = {
    accuracy: activeEvaluation?.accuracy ?? null,
    precision: activeEvaluation?.precision ?? null,
    recall: activeEvaluation?.recall ?? null,
    f1Score: activeEvaluation?.f1Score ?? null,
    rocAuc: activeEvaluation?.rocAuc ?? null,
    confusionMatrix: activeEvaluation?.confusionMatrix ?? null,
    totalRecordsAnalyzed: total,
    anomaliesDetectedCount: analyzedRecords.filter(r => r.isAnomaly).length,
    recordsScored: analyzedRecords.filter(record => record.anomalyScore !== null).length,
    recordsUnscored: analyzedRecords.filter(record => record.anomalyScore === null).length,
    evaluationStatus: syntheticDemoEvaluation
      ? 'SYNTHETIC_DEMO_SMOKE_TEST'
      : (argoQcEvaluation ? 'ARGO_QC_EVALUATED' : 'NOT_EVALUATED'),
    evaluationNote: activeEvaluation?.evaluationMethod || 'No independent ground-truth labels are available. Live inference results are not evaluation metrics.',
    labeledRecords: activeEvaluation?.labeledRecords ?? 0
  };

  // 2. Specialized Tsunami & Coastal Flood Simulation Module (Shallow Water Wave Theory)
  const disasterForecasts = predictTsunamisAndFloods(analyzedRecords);

  // 3. Time-Series Future Anomaly Predictor based on actual observation timestamps
  const futurePredictions = predictFutureAnomalies(analyzedRecords);
  const coverage = summarizeCoverage(dataset);
  const predictiveOceanIntelligence = {
    status: 'LIVE_FLOAT_HISTORY_REQUIRED',
    message: 'The SQLite screening cache does not retain full float histories or per-level QC. Select a float to retrieve its live Argovis profile history and test depth-matched models against persistence.',
    coverage,
    eventAssessments: [
      'marine heatwave or unusual warming', 'oxygen depletion or hypoxia development',
      'stratification change', 'salinity anomaly or freshwater influence',
      'pH trend / acidification indicator', 'unusual multivariate pattern'
    ].map(event => ({ event, status: 'NOT_ASSESSED_INSUFFICIENT_VALIDATED_TEMPORAL_COVERAGE' })),
    forecasts: futurePredictions,
    evaluation: { method: 'Chronological holdout against persistence baseline', status: 'NOT_RUN_INSUFFICIENT_DATA', mae: null, rmse: null, predictionInterval: null }
  };

  const summarizeValues = (values) => {
    const valid = values.filter((value) => value !== null && value !== undefined && Number.isFinite(Number(value))).map(Number);
    if (!valid.length) return { mean: null, std: null, count: 0 };
    const avg = valid.reduce((sum, value) => sum + value, 0) / valid.length;
    const variance = valid.length > 1
      ? valid.reduce((sum, value) => sum + ((value - avg) ** 2), 0) / (valid.length - 1)
      : null;
    return { mean: avg, std: variance === null ? null : Math.sqrt(variance), count: valid.length };
  };
  const globalStats = {
    temp: summarizeValues(dataset.map(d => d.temperature)),
    oxygen: summarizeValues(dataset.map(d => d.oxygenContent)),
    salinity: summarizeValues(dataset.map(d => d.salinity)),
    pressure: summarizeValues(dataset.map(d => d.pressure)),
    ph: summarizeValues(dataset.map(d => d.ph)),
    battery: summarizeValues(dataset.map(d => d.batteryLevel))
  };

  const benchmarkMetrics = benchmarkRobustScreens(dataset, analyzedRecords, activeInferenceTimeMs);

  const flaggedAnomalies = analyzedRecords
    .filter(r => r.isAnomaly)
    .map(r => {
      const platformId = r.platformId || String(r.buoyId || '').replace('ARGO-', '');
      const profileId = r.profileId || (r.cycleNumber ? `${platformId}_${r.cycleNumber}` : null);
      const stableId = profileId ? `ANOM-${profileId}-${Math.round(r.depth || 0)}` : `ANOM-${r.buoyId || 'FLOAT'}-${new Date(r.timestamp).getTime()}`;
      return {
        id: stableId,
        source: r.source === 'local' ? 'LOCAL BASELINE' : (source || 'LIVE ARGOVIS'),
        retrievalSource: r.retrievalSource || null,
        platformId,
        buoyId: r.buoyId,
        buoyName: r.buoyName,
        profileId,
        cycleNumber: r.cycleNumber !== undefined ? r.cycleNumber : null,
        observationTimestamp: r.timestamp,
        detectionTimestamp: new Date().toISOString(),
        latitude: r.latitude,
        longitude: r.longitude,
        depth: r.depth,
        pressure: r.pressure,
        temperature: r.temperature,
        salinity: r.salinity,
        oxygenContent: r.oxygenContent,
        ph: r.ph,
        batteryLevel: r.batteryLevel,
        anomalyType: r.anomalyTypes ? r.anomalyTypes.join(', ') : 'STATISTICAL_DISTRIBUTION_DRIFT',
        anomalyTypes: r.anomalyTypes,
        severity: r.severity,
        anomalyScore: r.anomalyScore,
        isolationForestScore: r.isolationForestScore,
        standardizedEuclideanDist: r.standardizedEuclideanDist,
        explanation: r.explanation,
      qcStatus: 'NOT_ASSESSED',
        isSimulated: Boolean(r.isSimulated || r.syntheticTestCase)
      };
    });

  if (saveToDb && flaggedAnomalies.length > 0) {
    try {
      saveMLAnomalies(flaggedAnomalies);
    } catch {
      // Non-blocking
    }
  }

  const inferenceSummary = {
    totalRecordsAnalyzed: total,
    anomaliesDetectedCount: flaggedAnomalies.length,
    criticalCount: flaggedAnomalies.filter(a => a.severity === 'CRITICAL').length,
    warningCount: flaggedAnomalies.filter(a => a.severity === 'WARNING').length,
    evaluatedAt: new Date().toISOString(),
    dataSource: source
  };

  const reportText = generateMLReportText(metrics, globalStats, dataset, disasterForecasts, coverage);
  if (saveReport) saveReportFiles(reportText);

  return {
    success: true,
    metrics,
    benchmarkMetrics,
    inferenceSummary,
    anomalies: flaggedAnomalies,
    stats: globalStats,
    records: analyzedRecords,
    futurePredictions,
    coverage,
    predictiveOceanIntelligence,
    disasterForecasts,
    reportTextFile: 'ML_ANOMALY_ALGORITHM_ACCURACY_REPORT.txt'
  };
}

/**
 * Evaluates simulated shallow water wave velocity and hydrostatic pressure surge.
 * SCIENTIFIC LIMITATION: ARGO measurements alone do not predict earthquakes or tsunamis.
 * Hydrostatic surge detection is an experimental indicator, not an official warning declaration.
 */
const COASTAL_REFERENCE_POINTS = [
  { name: 'Chennai Coast', lat: 13.08, lng: 80.27 },
  { name: 'Mumbai Coast', lat: 19.07, lng: 72.88 },
  { name: 'Kochi Coast', lat: 9.93, lng: 76.27 },
  { name: 'Visakhapatnam Coast', lat: 17.69, lng: 83.22 },
  { name: 'Colombo Coast', lat: 6.93, lng: 79.84 },
  { name: 'Perth Coast', lat: -31.95, lng: 115.86 }
];

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function nearestCoastDistanceKm(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null;
  for (const pt of COASTAL_REFERENCE_POINTS) {
    const dist = haversineKm(lat, lng, pt.lat, pt.lng);
    if (!best || dist < best.distanceKm) {
      best = { name: pt.name, distanceKm: Math.round(dist) };
    }
  }
  return best;
}

function predictTsunamisAndFloods(records) {
  const buoyGroups = {};
  const allPressures = records
    .map((r) => (r.pressure !== null && r.pressure !== undefined ? Number(r.pressure) : NaN))
    .filter(Number.isFinite);
  const presMean = allPressures.length ? allPressures.reduce((s, v) => s + v, 0) / allPressures.length : null;
  const presStd = allPressures.length > 1
    ? Math.sqrt(allPressures.reduce((s, v) => s + (v - presMean) ** 2, 0) / (allPressures.length - 1))
    : null;

  records.forEach(r => {
    if (!buoyGroups[r.buoyId]) buoyGroups[r.buoyId] = [];
    buoyGroups[r.buoyId].push(r);
  });

  const disasterResults = [];

  Object.keys(buoyGroups).forEach(buoyId => {
    const buoyRecords = buoyGroups[buoyId].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const recent = buoyRecords.slice(-10);
    if (recent.length === 0) return;

    const latest = recent[recent.length - 1];
    const latestPres = latest.pressure !== null && latest.pressure !== undefined && Number.isFinite(Number(latest.pressure))
      ? Number(latest.pressure)
      : null;

    const depths = buoyRecords
      .map((r) => (r.depth !== null && r.depth !== undefined ? Number(r.depth) : NaN))
      .filter((d) => Number.isFinite(d) && d > 0);
    const oceanDepth = depths.length ? Math.round(Math.max(...depths)) : (latestPres !== null ? Math.round(latestPres * 0.993) : null);

    // Shallow Water Wave Velocity Formula: v = sqrt(g * depth)
    const waveVelocityMps = oceanDepth !== null && oceanDepth > 0
      ? Number(Math.sqrt(9.81 * oceanDepth).toFixed(1))
      : null;
    const waveVelocityKph = waveVelocityMps !== null
      ? Number((waveVelocityMps * 3.6).toFixed(1))
      : null;

    const nearestCoast = nearestCoastDistanceKm(Number(latest.latitude), Number(latest.longitude));
    const etaMinutes = (nearestCoast && waveVelocityKph && waveVelocityKph > 0)
      ? Math.round((nearestCoast.distanceKm / waveVelocityKph) * 60)
      : null;

    const pressureZScore = (latestPres !== null && presMean !== null && presStd !== null && presStd > 0)
      ? Number(((latestPres - presMean) / presStd).toFixed(2))
      : 0;

    const maxAnomalyScore = Math.max(
      0,
      ...recent.map((r) => (Number.isFinite(Number(r.anomalyScore)) ? Number(r.anomalyScore) : 0))
    );

    // Experimental Hydrodynamic Tsunami Indicator (0-100) from pressure Z-score & anomaly magnitude
    const rawTsunamiPct = Math.min(
      95,
      Math.max(
        5,
        Math.round(Math.abs(pressureZScore) * 14 + Math.min(maxAnomalyScore, 6) * 8)
      )
    );
    const tsunamiRiskScore = Number((rawTsunamiPct / 100).toFixed(2));
    const tsunamiThreatLevel = rawTsunamiPct >= 65 ? 'ELEVATED' : rawTsunamiPct >= 35 ? 'MODERATE' : 'LOW';

    // Surface/near-surface temperature & salinity for coastal storm-surge / flood-conducive conditions
    const surfaceObs = buoyRecords
      .slice()
      .sort((a, b) => (Number(a.depth ?? 9999) - Number(b.depth ?? 9999)))[0] || latest;
    const surfaceTemp = Number.isFinite(Number(surfaceObs.temperature)) ? Number(surfaceObs.temperature) : null;
    const surfaceSal = Number.isFinite(Number(surfaceObs.salinity)) ? Number(surfaceObs.salinity) : null;

    let floodPct = 10 + Math.round(Math.min(maxAnomalyScore, 5) * 6);
    if (surfaceTemp !== null && surfaceTemp >= 28.5) {
      floodPct += Math.round((surfaceTemp - 28.0) * 12);
    }
    if (surfaceSal !== null && surfaceSal < 33.5) {
      floodPct += Math.round((33.5 - surfaceSal) * 10);
    }
    const floodRiskPercentage = Math.min(95, Math.max(5, floodPct));
    const floodRiskScore = Number((floodRiskPercentage / 100).toFixed(2));
    const floodThreatLevel = floodRiskPercentage >= 65 ? 'ELEVATED' : floodRiskPercentage >= 35 ? 'MODERATE' : 'LOW';

    const tsunamiReasons = [
      oceanDepth !== null
        ? `Observed profile depth ${oceanDepth} m → shallow-water wave speed ${waveVelocityMps} m/s (${waveVelocityKph} km/h).`
        : 'Profile depth unavailable for wave velocity estimate.',
      nearestCoast && etaMinutes !== null
        ? `Nearest coastal reference (${nearestCoast.name}, ${nearestCoast.distanceKm} km): ~${etaMinutes} min theoretical travel time.`
        : 'Coastal distance estimate unavailable.',
      `Hydrostatic pressure deviation: ${pressureZScore} σ (experimental indicator; ARGO floats lack DART bottom-pressure sensors).`
    ];

    const floodReasons = [
      surfaceTemp !== null
        ? `Near-surface temperature: ${surfaceTemp.toFixed(2)} °C${surfaceTemp >= 28.5 ? ' (warm upper ocean — elevated storm-surge energy)' : ' (within normal thermal range)'}.`
        : 'Near-surface temperature unavailable.',
      surfaceSal !== null
        ? `Near-surface salinity: ${surfaceSal.toFixed(2)} PSU${surfaceSal < 33.5 ? ' (low salinity — freshwater/runoff plume)' : ' (normal marine salinity)'}.`
        : 'Near-surface salinity unavailable.'
    ];

    disasterResults.push({
      buoyId: latest.buoyId,
      buoyName: latest.buoyName,
      latitude: latest.latitude,
      longitude: latest.longitude,
      oceanDepth,
      latestPressure: latestPres,
      pressureZScore,
      tsunamiRiskScore,
      tsunamiRiskPercentage: rawTsunamiPct,
      waveVelocityMps,
      waveVelocityKph,
      coastalEtaMinutes: etaMinutes,
      nearestCoastName: nearestCoast?.name || null,
      tsunamiThreatLevel,
      tsunamiReasons,
      floodRiskScore,
      floodRiskPercentage,
      floodThreatLevel,
      floodReasons,
      scientificDisclaimer: 'Experimental hydrodynamic indicator from ARGO float measurements. Official warnings are issued exclusively by INCOIS, PTWC, or regional meteorological authorities.'
    });
  });

  return disasterResults.sort((a, b) => (b.tsunamiRiskPercentage + b.floodRiskPercentage) - (a.tsunamiRiskPercentage + a.floodRiskPercentage));
}

/** Legacy short-horizon anomaly alerts are disabled; per-float forecasts are calculated separately. */
function predictFutureAnomalies(records) {
  return [];
}

const ACCEPTABLE_ARGO_QC_FLAGS = new Set(['1', '2', '5']);
const HISTORY_FEATURES = [
  { key: 'temperature', profileKey: 'temperature', label: 'Temperature', unit: '°C' },
  { key: 'salinity', profileKey: 'salinity', label: 'Salinity', unit: 'PSU' },
  { key: 'oxygen', profileKey: 'oxygen', label: 'Dissolved oxygen', unit: 'mg/L' },
  { key: 'ph', profileKey: 'ph', label: 'pH', unit: '' }
];

function argovisValueIsUsable(values, flags, index) {
  const rawValue = values?.[index];
  const value = Number(values?.[index]);
  if (rawValue === null || rawValue === undefined || rawValue === '' || !Number.isFinite(value)) return false;
  // Forecast inputs require an explicit accepted Argovis QC flag. Missing QC
  // is unknown quality, not evidence that a measurement is good.
  if (!Array.isArray(flags)) return false;
  return ACCEPTABLE_ARGO_QC_FLAGS.has(String(flags[index] ?? ''));
}


export function analyzeArgoFloatProfileHistory(profileResults = [], { floatId = null } = {}) {
  const seenProfiles = new Set();
  const profiles = [];
  let duplicateProfilesRemoved = 0;
  for (const result of profileResults) {
    if (!result?.success || result.isFallback || !result.verticalProfile) continue;
    const vertical = result.verticalProfile;
    const profileId = result.profileId || vertical.profileId || `${floatId || 'ARGO'}_${result.timestamp || vertical.timestamp}`;
    const timestamp = result.timestamp || vertical.timestamp;
    const key = `${profileId}|${timestamp}`;
    if (seenProfiles.has(key)) { duplicateProfilesRemoved++; continue; }
    seenProfiles.add(key);
    profiles.push({ result, vertical, profileId, timestamp, time: Date.parse(timestamp) });
  }
  profiles.sort((a, b) => a.time - b.time);

  const profileSummaries = [];
  const bandGroups = new Map();
  const qcCounts = {};
  const qcAcceptedCounts = {};
  let duplicateLevelsRemoved = 0;
  const depthRange = [];

  for (const profile of profiles) {
    const vertical = profile.vertical;
    const n = Math.max(vertical.pressure?.length || 0, vertical.depth?.length || 0, vertical.temperature?.length || 0);
    const qcFlags = vertical.qualityFlags || {};
    const levelByPressure = new Map();
    for (let index = 0; index < n; index++) {
      const pressureValue = vertical.pressure?.[index];
      const depthValue = vertical.depth?.[index];
      const pressure = pressureValue === null || pressureValue === undefined ? null : Number(pressureValue);
      const rawDepth = depthValue === null || depthValue === undefined ? null : Number(depthValue);
      const depth = Number.isFinite(rawDepth) ? rawDepth : (Number.isFinite(pressure) ? pressure * 0.993 : null);
      if (depth === null || !Number.isFinite(depth)) continue;
      const pressureQc = qcFlags.pressure;
      if (Array.isArray(pressureQc) && !ACCEPTABLE_ARGO_QC_FLAGS.has(String(pressureQc[index] ?? ''))) continue;
      const level = { index, depth, pressure: Number.isFinite(pressure) ? pressure : null, values: {} };
      for (const feature of HISTORY_FEATURES) {
        const values = vertical[feature.profileKey];
        const flags = qcFlags[feature.profileKey];
        const flag = Array.isArray(flags) ? String(flags[index] ?? 'missing') : 'unavailable';
        qcCounts[feature.key] ||= {};
        qcCounts[feature.key][flag] = (qcCounts[feature.key][flag] || 0) + 1;
        if (argovisValueIsUsable(values, flags, index)) {
          level.values[feature.key] = Number(values[index]);
          qcAcceptedCounts[feature.key] = (qcAcceptedCounts[feature.key] || 0) + 1;
        }
      }
      depthRange.push(depth);
      const pressureKey = level.pressure === null ? `d:${depth.toFixed(1)}` : `p:${level.pressure.toFixed(1)}`;
      const existing = levelByPressure.get(pressureKey);
      if (existing) {
        duplicateLevelsRemoved++;
        for (const [key, value] of Object.entries(level.values)) if (existing.values[key] === undefined) existing.values[key] = value;
      } else levelByPressure.set(pressureKey, level);
    }
    const uniqueLevels = [...levelByPressure.values()].sort((a, b) => a.depth - b.depth);
    const profileFields = {};
    const profileBands = new Map();
    for (const level of uniqueLevels) {
      const bandStart = Math.floor(level.depth / 100) * 100;
      if (!profileBands.has(bandStart)) profileBands.set(bandStart, new Map());
      const band = profileBands.get(bandStart);
      for (const [key, value] of Object.entries(level.values)) {
        if (!band.has(key)) band.set(key, []);
        band.get(key).push(value);
      }
    }
    for (const [bandStart, fieldValues] of profileBands) {
      const bandKey = `${bandStart}`;
      if (!bandGroups.has(bandKey)) bandGroups.set(bandKey, new Map());
      const target = bandGroups.get(bandKey);
      for (const feature of HISTORY_FEATURES) {
        const values = fieldValues.get(feature.key);
        if (!values?.length) continue;
        profileFields[feature.key] ||= true;
        if (!target.has(feature.key)) target.set(feature.key, []);
        target.get(feature.key).push({ time: profile.time, timestamp: profile.timestamp, value: median(values), profileId: profile.profileId });
      }
    }
    const gradients = [];
    for (let index = 1; index < uniqueLevels.length; index++) {
      const prev = uniqueLevels[index - 1];
      const current = uniqueLevels[index];
      const deltaDepth = current.depth - prev.depth;
      if (deltaDepth <= 0 || deltaDepth > 100) continue;
      gradients.push({
        temperature: prev.values.temperature !== undefined && current.values.temperature !== undefined ? (current.values.temperature - prev.values.temperature) / deltaDepth * 100 : null,
        salinity: prev.values.salinity !== undefined && current.values.salinity !== undefined ? (current.values.salinity - prev.values.salinity) / deltaDepth * 100 : null
      });
    }
    const validGradients = (key) => gradients.map(item => item[key]).filter(Number.isFinite);
    const tempGradients = validGradients('temperature');
    const salinityGradients = validGradients('salinity');
    profileSummaries.push({
      profileId: profile.profileId,
      cycleNumber: profile.result.cycleNumber ?? null,
      timestamp: profile.timestamp,
      coordinates: profile.vertical.coordinates || profile.result.coordinates || null,
      levels: uniqueLevels.length,
      variables: Object.keys(profileFields),
      source: profile.result.argovisDataSources || [profile.result.source || 'ARGOVIS API'],
      argovisUpdatedAt: profile.result.argovisUpdatedAt || null,
      qualityFlagsAvailable: vertical.qualityFlagsAvailable || [],
      oxygenSource: vertical.oxygenSource || null,
      verticalGradients: {
        temperatureCPer100m: tempGradients.length ? Number(median(tempGradients).toFixed(4)) : null,
        salinityPsuPer100m: salinityGradients.length ? Number(median(salinityGradients).toFixed(4)) : null,
        temperatureStratificationProxy: tempGradients.length ? Number(median(tempGradients.map(Math.abs)).toFixed(4)) : null,
        note: 'Profile gradient indicator only; not density-derived buoyancy frequency.'
      }
    });
  }

  const bands = [...bandGroups].sort((a, b) => Number(a[0]) - Number(b[0])).map(([start, fields]) => ({
    depthBand: { minMeters: Number(start), maxMeters: Number(start) + 100 },
    fields: HISTORY_FEATURES.flatMap(feature => {
      const points = fields.get(feature.key);
      // Keep absent variables in the response so the UI can explain why a
      // forecast is unavailable instead of silently omitting them.
      return [analyzeHistorySeries(points || [], feature, Number(start), Number(start) + 100)];
    })
  }));
  const latestProfile = profileSummaries.at(-1) || null;
  return {
    floatId,
    source: 'ARGOVIS live API',
    fullProfileDocumentsAnalyzed: profiles.length,
    distinctProfilesRetrieved: profiles.length,
    duplicateProfilesRemoved,
    duplicateLevelsRemoved,
    firstProfileTimestamp: profileSummaries[0]?.timestamp || null,
    latestObservationTimestamp: latestProfile?.timestamp || null,
    profileIntervalDays: (() => {
      const intervals = profileSummaries.slice(1).map((profile, index) => (Date.parse(profile.timestamp) - Date.parse(profileSummaries[index].timestamp)) / 86400000);
      return intervals.length ? { min: Number(Math.min(...intervals).toFixed(2)), median: Number(median(intervals).toFixed(2)), max: Number(Math.max(...intervals).toFixed(2)), count: intervals.length } : null;
    })(),
    depthRangeMeters: depthRange.length ? { min: Number(Math.min(...depthRange).toFixed(1)), max: Number(Math.max(...depthRange).toFixed(1)) } : null,
    qualityControl: { acceptedFlags: [...ACCEPTABLE_ARGO_QC_FLAGS], countsByVariable: qcCounts, acceptedValuesByVariable: qcAcceptedCounts, note: 'Only flags 1, 2 and 5 are included in trend analysis. Flags 0, 3, 4, 6, 7, 8 (estimated), 9 and missing flags are excluded when a QC array is present. Values are retained with QC provenance in each profile summary.' },
    latestVerticalStructure: latestProfile?.verticalGradients || null,
    profiles: profileSummaries,
    bands
  };
}

function generateMLReportText(metrics, stats, dataset, disasterForecasts = [], coverage = summarizeCoverage(dataset)) {
  const now = new Date().toISOString();
  const formatStat = (stat, unit = '', digits = 2) => stat.mean === null
    ? 'N/A'
    : `${stat.mean.toFixed(digits)}${unit} | StdDev = ${stat.std === null ? 'N/A' : `${stat.std.toFixed(digits)}${unit}`}`;
  const formatPct = (val) => (Number.isFinite(val) ? `${(val * 100).toFixed(1)}%` : 'Not evaluated');
  const formatRoc = (val) => (Number.isFinite(val) ? val.toFixed(3) : 'Not available');
  const cm = metrics.confusionMatrix;
  const cmText = cm
    ? `TP=${cm.truePositives}, FP=${cm.falsePositives}, FN=${cm.falseNegatives}, TN=${cm.trueNegatives}`
    : 'Not evaluated';

  const topDisaster = disasterForecasts.length > 0 ? disasterForecasts[0] : null;
  const disasterSummaryLine = topDisaster
    ? `Experimental hydrodynamic indicators (${disasterForecasts.length} floats; peak tsunami=${topDisaster.tsunamiRiskPercentage}% [${topDisaster.tsunamiThreatLevel}], peak flood=${topDisaster.floodRiskPercentage}% [${topDisaster.floodThreatLevel}])`
    : 'No float profiles available for hydrodynamic indicators';

  return `================================================================================
FLOATCHAT AI - ADVANCED TSUNAMI, FLOOD & ANOMALY PREDICTION REPORT
================================================================================
Generated At          : ${now}
Dataset Size          : ${dataset.length} Records
Algorithm Architecture: Profile-Median Robust MAD Screening by Float and 100 m Depth Band
Disaster Target       : ARGO Ocean-Condition Anomaly Screening
Tsunami / Flood Risk  : ${disasterSummaryLine}
================================================================================

1. METHODOLOGY & MATHEMATICAL ARCHITECTURE
--------------------------------------------------------------------------------
A. Robust Depth-Aware Screening
   Per-measurement robust z = (x - median) / (1.4826 * MAD), using a float/depth
   band baseline when it has enough samples, otherwise a same-depth regional baseline.
   A record is flagged when an available ocean variable has absolute robust z >= 3.5.
   Combined Euclidean distance is a unitless screening score, not a probability.
   Each profile contributes one median per feature and depth band. No Isolation Forest,
   PCA, Mahalanobis covariance model, or trained classifier is implemented.

B. Tsunami / Coastal Flood Hydrodynamic Indicators
   Calculated from ARGO float profile depth (v = sqrt(g * depth)), Haversine distance
   to regional coastal references, hydrostatic pressure Z-score, and near-surface
   temperature/salinity storm-surge indicators. These are experimental indicators;
   ARGO floats lack seafloor DART bottom-pressure sensors.

C. Predictive Ocean Intelligence
   Future estimates are generated separately for each live float and comparable depth
   band. Trend projections use QC-accepted profile timestamps; persistence references
   are shown when trend support is insufficient. Chronological holdout skill is reported
   separately and does not suppress experimental projections. Profile levels are never
   treated as time steps. This SQLite screening report does not evaluate live forecasts.

D. SCIENTIFIC LIMITATION NOTICE:
   ARGO oceanographic profile measurements alone do not predict earthquakes or tsunamis.
   Official tsunami and flood warnings are issued exclusively by INCOIS, PTWC, or
   national meteorological authorities.


2. MODEL EVALUATION & ACCURACY METRICS
--------------------------------------------------------------------------------
Evaluation Status         : ${metrics.evaluationStatus || 'NOT_EVALUATED'}
Overall Model Accuracy    : ${formatPct(metrics.accuracy)}
Precision Score           : ${formatPct(metrics.precision)}
Recall Score              : ${formatPct(metrics.recall)}
F1 Score                  : ${formatPct(metrics.f1Score)}
ROC-AUC Benchmark         : ${formatRoc(metrics.rocAuc)}
Total Telemetry Evaluated : ${metrics.totalRecordsAnalyzed} records (${metrics.recordsScored ?? 0} scored, ${metrics.recordsUnscored ?? 0} unscored)
Anomalies Detected        : ${metrics.anomaliesDetectedCount} records

Confusion Matrix         : ${cmText}
Evaluation Note          : ${metrics.evaluationNote || 'No ground-truth labels available.'}
Labeled Records          : ${metrics.labeledRecords ?? 0}


3. ACTUAL DATA COVERAGE
--------------------------------------------------------------------------------
Floats                  : ${coverage.floats}
Distinct Profiles       : ${coverage.distinctProfiles}
First Observation      : ${coverage.firstObservation || 'N/A'}
Last Observation       : ${coverage.lastObservation || 'N/A'}
Depth Range            : ${coverage.depthRangeMeters ? `${coverage.depthRangeMeters.min}–${coverage.depthRangeMeters.max} m` : 'N/A'}
Profile Intervals      : ${coverage.profileIntervalDays ? `median ${coverage.profileIntervalDays.median} days across ${coverage.profileIntervalDays.intervalsCount} intervals` : 'N/A'}
Available Values       : ${Object.entries(coverage.availableMeasurements).map(([feature, count]) => `${feature}=${count}`).join(', ')}

4. PREDICTIVE OCEAN INTELLIGENCE
--------------------------------------------------------------------------------
Forecast Status        : Run per float and depth band against live Argovis history.
Forecast MAE / RMSE    : Reported in each live forecast response when matched holdouts exist.
Prediction Intervals   : Empirical holdout residual ranges are shown only with enough cases;
                          this cache screening report does not calculate live intervals.
ARGO profiles alone do not support rainfall, clouds, cyclones, atmospheric pressure,
or conventional weather forecasts.

5. BASELINE OCEANOGRAPHIC FEATURE DISTRIBUTIONS
--------------------------------------------------------------------------------
- Temperature        : Mean = ${formatStat(stats.temp, ' °C')}
- Dissolved Oxygen   : Mean = ${formatStat(stats.oxygen, ' mg/L')}
- Salinity           : Mean = ${formatStat(stats.salinity, ' PSU')}
- Pressure           : Mean = ${formatStat(stats.pressure, ' dbar')}
- pH Level           : Mean = ${formatStat(stats.ph)}
- Battery Level      : Mean = ${formatStat(stats.battery, ' %')}

================================================================================
Report generated automatically by FloatChat AI Predictive Engine.
================================================================================
`;
}

function saveReportFiles(content) {
  try {
    const dataDir = path.dirname(REPORT_TXT_FILE);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(REPORT_TXT_FILE, content, 'utf8');
    fs.writeFileSync(REPORT_MD_FILE, `# FloatChat AI ML Report\n\`\`\`text\n${content}\n\`\`\``, 'utf8');
  } catch (err) {
    console.error('Error saving ML report file:', err);
  }
}

export function getReportContent() {
  try {
    if (fs.existsSync(REPORT_TXT_FILE)) {
      return fs.readFileSync(REPORT_TXT_FILE, 'utf8');
    }
  } catch (err) {
    console.error('Error reading report file:', err);
  }
  return 'ML Accuracy Report not yet generated. Please execute ML prediction first.';
}

export default {
  analyzeTelemetryML,
  getReportContent
};
