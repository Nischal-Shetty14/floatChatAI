import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTelemetryML } from '../mlEngine.js';
import { createAnomalyDemoDataset } from '../mlDemoData.js';

test('static anomaly demo scores its sample and flags the labeled synthetic outlier without persistence', () => {
  const dataset = createAnomalyDemoDataset();
  const result = analyzeTelemetryML(dataset, {
    source: 'STATIC SYNTHETIC DEMO',
    saveToDb: false,
    saveReport: false
  });

  const injected = result.records.find(record => record.syntheticTestCase);
  assert.equal(result.metrics.totalRecordsAnalyzed, 16);
  assert.equal(result.metrics.recordsScored, 16);
  assert.ok(injected?.isAnomaly);
  assert.ok(Number.isFinite(injected.anomalyScore));
  assert.equal(injected.isSimulated, true);
  assert.equal(injected.groundTruth, true);
  assert.equal(result.metrics.evaluationStatus, 'SYNTHETIC_DEMO_SMOKE_TEST');
  assert.equal(result.metrics.labeledRecords, 16);
  assert.equal(result.metrics.accuracy, 1);
  assert.equal(result.metrics.precision, 1);
  assert.equal(result.metrics.recall, 1);
  assert.equal(result.metrics.rocAuc, 1);
  assert.equal(result.metrics.confusionMatrix.truePositives, 1);
  assert.equal(result.metrics.confusionMatrix.falsePositives, 0);
  assert.equal(result.metrics.confusionMatrix.falseNegatives, 0);
  assert.equal(result.metrics.confusionMatrix.trueNegatives, 15);
  assert.ok(result.anomalies.every(anomaly => anomaly.isSimulated));
});
