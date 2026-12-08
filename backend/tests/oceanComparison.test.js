import test from 'node:test';
import assert from 'node:assert/strict';
import { compareOceans, resolveDateRange, OCEAN_BASINS } from '../oceanComparison.js';

test('resolveDateRange defaults to the last 30 days and validates order', () => {
  const now = new Date('2026-12-06T12:00:00.000Z');
  const range = resolveDateRange({ now });
  assert.equal(range.endDate, '2026-12-06T12:00:00.000Z');
  assert.equal(range.startDate, '2026-11-06T12:00:00.000Z');

  assert.throws(
    () => resolveDateRange({ startDate: '2026-12-05', endDate: '2026-11-01' }),
    /startDate must be on or before endDate/
  );
});

test('compareOceans computes side-by-side averages, units, counts, and daily trend without inventing missing oxygen', async () => {
  const discoveryCalls = [];
  const profileCalls = [];

  const discoverProfiles = async (opts) => {
    discoveryCalls.push(opts);
    assert.equal(opts.allowFallback, false);
    if (opts.box === OCEAN_BASINS.indian.boxes[0]) {
      return {
        success: true,
        isFallback: false,
        profiles: [
          { _id: 'ind_1', timestamp: '2026-12-01T06:00:00Z', data_info: [['temperature', 'salinity', 'doxy']] }
        ]
      };
    }
    return {
      success: true,
      isFallback: false,
      profiles: [
        { _id: 'atl_1', timestamp: '2026-12-01T12:00:00Z', data_info: [['temperature', 'salinity']] }
      ]
    };
  };

  const fetchProfileById = async (id, opts) => {
    profileCalls.push({ id, opts });
    assert.equal(opts.allowFallback, false);
    assert.equal(opts.persist, false);

    if (id === 'ind_1') {
      return {
        success: true,
        isFallback: false,
        observations: [
          { timestamp: '2026-12-01T06:00:00Z', temperature: 28.0, salinity: 35.0, oxygenContent: 6.2 },
          { timestamp: '2026-12-01T06:00:00Z', temperature: 24.0, salinity: 35.4, oxygenContent: null }
        ]
      };
    }
    return {
      success: true,
      isFallback: false,
      observations: [
        { timestamp: '2026-12-01T12:00:00Z', temperature: 18.0, salinity: 36.2, oxygenContent: null }
      ]
    };
  };

  const result = await compareOceans(
    { oceanA: 'indian', oceanB: 'atlantic', startDate: '2026-11-10', endDate: '2026-12-06' },
    { discoverProfiles, fetchProfileById }
  );

  assert.equal(result.success, true);
  assert.equal(result.oceanA.hasData, true);
  assert.equal(result.oceanA.observationCount, 2);
  assert.deepEqual(result.oceanA.averages.temperature, { average: 26, count: 2, unit: '°C' });
  assert.deepEqual(result.oceanA.averages.salinity, { average: 35.2, count: 2, unit: 'PSU' });
  assert.deepEqual(result.oceanA.averages.dissolvedOxygen, { average: 6.2, count: 1, unit: 'mg/L' });

  assert.equal(result.oceanB.hasData, true);
  assert.equal(result.oceanB.observationCount, 1);
  assert.deepEqual(result.oceanB.averages.temperature, { average: 18, count: 1, unit: '°C' });
  assert.deepEqual(result.oceanB.averages.dissolvedOxygen, { average: null, count: 0, unit: 'mg/L' });

  assert.equal(result.trend.length, 1);
  assert.deepEqual(result.trend[0], {
    date: '2026-12-01',
    tempA: 26,
    tempB: 18,
    salinityA: 35.2,
    salinityB: 36.2,
    oxygenA: 6.2,
    oxygenB: null
  });
  assert.equal(discoveryCalls.length, 2);
  assert.equal(profileCalls.length, 2);
});

test('compareOceans reports No observations available when one ocean has no live Argovis data', async () => {
  const discoverProfiles = async (opts) => {
    if (opts.box === OCEAN_BASINS.indian.boxes[0]) {
      return {
        success: true,
        isFallback: false,
        profiles: [{ _id: 'ind_1', timestamp: '2026-12-02T00:00:00Z' }]
      };
    }
    return {
      success: true,
      isFallback: false,
      profiles: []
    };
  };

  const fetchProfileById = async () => ({
    success: true,
    isFallback: false,
    observations: [{ timestamp: '2026-12-02T00:00:00Z', temperature: 27.5, salinity: 34.8, oxygenContent: 5.9 }]
  });

  const result = await compareOceans(
    { oceanA: 'indian', oceanB: 'arctic', startDate: '2026-11-10', endDate: '2026-12-06' },
    { discoverProfiles, fetchProfileById }
  );

  assert.equal(result.oceanA.hasData, true);
  assert.equal(result.oceanB.hasData, false);
  assert.equal(result.oceanB.observationCount, 0);
  assert.equal(result.oceanB.message, 'No observations available');
  assert.equal(result.oceanB.averages.temperature.average, null);
});

test('compareOceans merges multi-box queries for Pacific Ocean', async () => {
  const queriedBoxes = [];
  const discoverProfiles = async (opts) => {
    queriedBoxes.push(opts.box);
    if (opts.box === OCEAN_BASINS.pacific.boxes[0]) {
      return { success: true, isFallback: false, profiles: [{ _id: 'pac_w', timestamp: '2026-12-03T00:00:00Z' }] };
    }
    if (opts.box === OCEAN_BASINS.pacific.boxes[1]) {
      return { success: true, isFallback: false, profiles: [{ _id: 'pac_e', timestamp: '2026-12-04T00:00:00Z' }] };
    }
    return { success: false, isFallback: false, error: 'offline', profiles: [] };
  };

  const fetchProfileById = async (id) => ({
    success: true,
    isFallback: false,
    observations: [
      {
        timestamp: id === 'pac_w' ? '2026-12-03T00:00:00Z' : '2026-12-04T00:00:00Z',
        temperature: id === 'pac_w' ? 22 : 20,
        salinity: 34.5,
        oxygenContent: null
      }
    ]
  });

  const result = await compareOceans(
    { oceanA: 'pacific', oceanB: 'southern', startDate: '2026-12-01', endDate: '2026-12-06' },
    { discoverProfiles, fetchProfileById }
  );

  assert.deepEqual(queriedBoxes.slice(0, 2), OCEAN_BASINS.pacific.boxes);
  assert.equal(result.oceanA.hasData, true);
  assert.equal(result.oceanA.observationCount, 2);
  assert.equal(result.oceanA.averages.temperature.average, 21);
  assert.equal(result.oceanB.hasData, false);
  assert.equal(result.oceanB.message, 'No observations available');
});
