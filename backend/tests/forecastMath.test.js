import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHistorySeries, empiricalResidualRange } from '../forecastMath.js';

const DAY = 86400000;
const feature = { key: 'temperature', label: 'Temperature', unit: '°C' };

function series(values, offsets = values.map((_, index) => index * 7)) {
  const start = Date.UTC(2024, 0, 1);
  return values.map((value, index) => ({ time: start + offsets[index] * DAY, value, profileId: `profile-${index}` }));
}

test('linear trend generates numerical estimates even when it does not beat persistence', () => {
  const result = analyzeHistorySeries(series(Array(40).fill(28.02)), feature, 0, 100);
  for (const forecast of result.forecasts) {
    assert.equal(forecast.status, 'Experimental projection');
    assert.equal(forecast.algorithm, 'Linear regression');
    assert.equal(forecast.value, 28.02);
    assert.equal(forecast.skillStatus, 'does_not_beat_persistence');
  }
});

test('linear trend that beats persistence returns validated numerical estimates', () => {
  const result = analyzeHistorySeries(series(Array.from({ length: 40 }, (_, index) => 20 + index)), feature, 0, 100);
  const sevenDay = result.forecasts.find(item => item.horizonDays === 7);
  assert.equal(sevenDay.status, 'Validated projection');
  assert.equal(sevenDay.algorithm, 'Linear regression');
  assert.ok(Number.isFinite(sevenDay.value));
  assert.ok(sevenDay.validation.model.mae < sevenDay.validation.persistence.mae);
});

test('zero matched holdouts leave validation unavailable but do not suppress a supported estimate', () => {
  const result = analyzeHistorySeries(series([1, 2, 3]), feature, 0, 100);
  const sevenDay = result.forecasts.find(item => item.horizonDays === 7);
  assert.equal(sevenDay.status, 'Experimental projection');
  assert.equal(sevenDay.validation.model.count, 0);
  assert.equal(sevenDay.validation.model.mae, null);
  assert.ok(Number.isFinite(sevenDay.value));
  const serializedForecast = JSON.parse(JSON.stringify(sevenDay));
  assert.equal(serializedForecast.status, 'Experimental projection');
  assert.equal(serializedForecast.value, sevenDay.value);
});

test('sparse irregular history uses persistence references rather than a trend extrapolation', () => {
  const result = analyzeHistorySeries(series([1, 2, 3, 4, 5, 6], [0, 7, 14, 120, 127, 134]), feature, 0, 100);
  for (const forecast of result.forecasts) {
    assert.equal(forecast.status, 'Persistence reference');
    assert.equal(forecast.algorithm, 'Persistence reference (latest value carried forward)');
    assert.equal(forecast.value, 6);
    assert.match(forecast.reason, /irregular|sparse/i);
  }
});

test('7-day and 30-day trend eligibility are independent', () => {
  const result = analyzeHistorySeries(series([10, 11, 12, 13, 14]), feature, 0, 100);
  const sevenDay = result.forecasts.find(item => item.horizonDays === 7);
  const thirtyDay = result.forecasts.find(item => item.horizonDays === 30);
  assert.equal(sevenDay.status, 'Experimental projection');
  assert.ok(Number.isFinite(sevenDay.value));
  assert.equal(thirtyDay.status, 'Persistence reference');
  assert.equal(thirtyDay.value, 14);
  assert.match(thirtyDay.reason, /60 days/);
});

test('no QC-accepted measurements returns insufficient-data status without inventing values', () => {
  const result = analyzeHistorySeries([], feature, 0, 100);
  for (const forecast of result.forecasts) {
    assert.equal(forecast.status, 'Insufficient data');
    assert.equal(forecast.value, null);
  }
});

test('empirical residual range reverses prediction-minus-actual residuals', () => {
  const interval = empiricalResidualRange(10, [-2, 1, 3]);
  assert.deepEqual(interval, { lower: 7.2, upper: 11.7 });
});

test('model selection and final evaluation use disjoint chronological targets', () => {
  const offsets = Array.from({ length: 40 }, (_, index) => index * 7);
  const base = series(offsets.map((_, index) => 10 + Math.sin(index / 3)), offsets);
  const changedFinal = base.map(point => ({ ...point }));
  for (let index = 29; index < changedFinal.length; index++) changedFinal[index].value += 100 + index;
  const originalResult = analyzeHistorySeries(base, feature, 0, 100);
  const changedResult = analyzeHistorySeries(changedFinal, feature, 0, 100);
  const original = originalResult.validation[7];
  const changed = changedResult.validation[7];
  assert.equal(original.design.type, 'nested chronological holdout');
  assert.ok(original.design.finalEvaluationOriginFromIndex > 0);
  assert.deepEqual(original.linear.selection, changed.linear.selection);
  assert.notDeepEqual(original.linear, changed.linear);
});

test('irregular cadence withholds AR(1) while retaining a supported linear projection', () => {
  const offsets = [0];
  for (let index = 1; index < 25; index++) offsets.push(offsets[index - 1] + (index % 3 === 0 ? 14 : 7));
  const result = analyzeHistorySeries(series(offsets.map((_, index) => 20 + index * 0.1), offsets), feature, 0, 100);
  const forecast = result.forecasts.find(item => item.horizonDays === 7);
  assert.equal(forecast.algorithm, 'Linear regression');
  assert.ok(Number.isFinite(forecast.value));
  assert.equal(result.validation[7].ar1.count, 0);
});

test('forecast values retain feature units and expose persistence beside the candidate', () => {
  const oxygenFeature = { key: 'oxygen', label: 'Dissolved oxygen', unit: 'mg/L' };
  const points = series([2, 2.07, 2.14, 2.21, 2.28, 2.35]);
  const result = analyzeHistorySeries(points, oxygenFeature, 0, 100);
  const forecast = result.forecasts.find(item => item.horizonDays === 7);
  assert.equal(forecast.unit, 'mg/L');
  assert.equal(forecast.value, 2.42);
  assert.equal(forecast.persistenceBaseline, 2.35);
  assert.equal(forecast.validation.model.mae, null);
  assert.equal(forecast.status, 'Experimental projection');
});
