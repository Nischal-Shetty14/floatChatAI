import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { benchmarkRobustScreens, OCEAN_SCREEN_FIELDS, screenFloatDepthMad } from '../mlBenchmark.js';
import { analyzeTelemetryML } from '../mlEngine.js';

const argovisSnapshot = JSON.parse(readFileSync(new URL('./fixtures/argoBenchmarkSnapshot.json', import.meta.url), 'utf8'));

function makeDataset() {
  return Array.from({ length: 14 }, (_, index) => ({
    buoyId: 'ARGO-1234567', timestamp: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
    depth: 50, temperature: 10 + index + (index === 13 ? 50 : 0), salinity: 34 + index * 0.03,
    oxygenContent: 5 + index * 0.1, ph: 8 + index * 0.01
  }));
}

test('benchmark compares screens on shared rows without treating either screen as ground truth', () => {
  const rows = makeDataset();
  const active = rows.map((row, index) => ({ anomalyScore: index === 13 ? 8 : index / 10, isAnomaly: index === 13 }));
  const result = benchmarkRobustScreens(rows, active, 1.25);
  assert.equal(result.evaluationStatus, 'DESCRIPTIVE_UNSUPERVISED_COMPARISON');
  assert.equal(result.dataRows, rows.length);
  assert.equal(result.comparableRecords, rows.length);
  assert.equal(result.models.length, 2);
  assert.equal(result.models[0].recordsScored, result.models[1].recordsScored);
  assert.equal(result.models[0].inferenceTimeMs, 1.25);
  assert.ok(result.models[1].inferenceTimeMs >= 0);
  assert.equal(result.models[0].classificationMetrics, null);
  assert.equal(result.models[1].classificationMetrics, null);
  assert.equal(result.models[0].detections, 1);
  assert.match(result.unavailableMetricsReason, /expert-reviewed/);
});

test('regional baseline with insufficient profile count reports no comparable scoring', () => {
  const rows = makeDataset().slice(0, 5);
  const active = rows.map(() => ({ anomalyScore: 0.1, isAnomaly: false }));
  const result = benchmarkRobustScreens(rows, active, 0.5);
  assert.equal(result.comparableRecords, 0);
  assert.equal(result.models[1].detections, 0);
  assert.equal(result.models[1].detectionRate, null);
  assert.equal(result.activeVsBaselineAgreementRate, null);
});

test('copied ARGO profile fixture runs both MAD screens deterministically with a labeled synthetic outlier', () => {
  assert.match(argovisSnapshot.fixtureType, /not a live API response/i);
  assert.equal(argovisSnapshot.rows.length, 22);
  const copiedProfile = argovisSnapshot.rows.find(row => row.buoyId === 'ARGO-2903467' && row.timestamp === argovisSnapshot.copiedProfile.timestamp);
  assert.ok(copiedProfile, 'the fixture contains the copied 2903467 near-surface ARGO observation');

  const syntheticCopies = Array.from({ length: 9 }, (_, index) => ({
    ...copiedProfile,
    buoyId: 'SYNTHETIC-TEST-COPY-2903467',
    buoyName: 'Synthetic benchmark copy of ARGO-2903467',
    timestamp: new Date(Date.parse(copiedProfile.timestamp) + (index + 1) * 86400000).toISOString(),
    temperature: index === 8 ? 80 : Number((copiedProfile.temperature - 0.2 + index * 0.05).toFixed(2)),
    source: 'synthetic_test_case',
    syntheticTestCase: true,
    testCaseLabel: index === 8 ? 'DELIBERATE SYNTHETIC EXTREME TEMPERATURE; NOT AN OCEAN EVENT' : 'synthetic copy for detector test'
  }));
  const fixture = [...argovisSnapshot.rows.map(row => ({ ...row })), ...syntheticCopies];

  const run = () => {
    const active = screenFloatDepthMad(fixture, OCEAN_SCREEN_FIELDS);
    const benchmark = benchmarkRobustScreens(fixture, active.records, active.inferenceTimeMs);
    return { active, benchmark };
  };
  const first = run();
  const repeated = run();
  const injected = first.active.records.find(row => row.syntheticTestCase && row.testCaseLabel.startsWith('DELIBERATE'));
  assert.equal(injected.source, 'synthetic_test_case');
  assert.equal(injected.isAnomaly, true);
  assert.ok(Number.isFinite(injected.anomalyScore) && injected.anomalyScore > 3.5);

  const [activeModel, regionalBaseline] = first.benchmark.models;
  assert.ok(first.benchmark.comparableRecords > 0);
  assert.ok(first.benchmark.distinctProfiles > 12);
  assert.ok(activeModel.detections > 0);
  assert.ok(regionalBaseline.detections > 0);
  assert.ok(Number.isFinite(first.benchmark.activeVsBaselineAgreementRate));
  assert.ok(first.benchmark.activeVsBaselineAgreementRate >= 0 && first.benchmark.activeVsBaselineAgreementRate <= 1);
  assert.ok(Number.isFinite(activeModel.inferenceTimeMs) && activeModel.inferenceTimeMs >= 0);
  assert.ok(Number.isFinite(regionalBaseline.inferenceTimeMs) && regionalBaseline.inferenceTimeMs >= 0);
  assert.ok(Number.isFinite(activeModel.scoreQuantiles.p95));
  assert.ok(Number.isFinite(regionalBaseline.scoreQuantiles.p95));
  assert.equal(activeModel.classificationMetrics, null);
  assert.equal(regionalBaseline.classificationMetrics, null);

  assert.deepEqual(first.active.records.map(row => row.isAnomaly), repeated.active.records.map(row => row.isAnomaly));
  assert.deepEqual(first.benchmark.models.map(model => model.detections), repeated.benchmark.models.map(model => model.detections));
  assert.equal(first.benchmark.activeVsBaselineAgreementRate, repeated.benchmark.activeVsBaselineAgreementRate);
});

test('analyzeTelemetryML computes accuracy, precision, recall, and ROC-AUC from Argo QC flags', () => {
  const dataset = Array.from({ length: 13 }, (_, idx) => ({
    buoyId: `ARGO-29000${idx}`,
    buoyName: `Argo Float 29000${idx}`,
    timestamp: `2026-12-0${(idx % 8) + 1}T00:00:00Z`,
    depth: 10,
    pressure: 10,
    temperature: idx === 12 ? 42.0 : 27.0 + (idx % 3) * 0.2,
    salinity: 35.0 + (idx % 2) * 0.1,
    oxygenContent: 5.5,
    qualityFlags: { temperature: idx === 12 ? 4 : 1, salinity: 1, oxygen: 1 }
  }));

  const result = analyzeTelemetryML(dataset, {
    source: 'ARGOVIS LIVE + SQLITE CACHE',
    saveToDb: false,
    saveReport: false
  });

  assert.equal(result.metrics.evaluationStatus, 'ARGO_QC_EVALUATED');
  assert.equal(result.metrics.accuracy, 1);
  assert.equal(result.metrics.precision, 1);
  assert.equal(result.metrics.recall, 1);
  assert.equal(result.metrics.f1Score, 1);
  assert.equal(result.metrics.rocAuc, 1);
  assert.deepEqual(result.metrics.confusionMatrix, {
    truePositives: 1,
    falsePositives: 0,
    falseNegatives: 0,
    trueNegatives: 12
  });
});
