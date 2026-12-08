import test from 'node:test';
import assert from 'node:assert/strict';
import { oxygenMicromolKgToMgL, seawaterDensityKgM3, selectArgovisDoxySource } from '../oxygenUnits.js';

test('µmol/kg oxygen converts to mg/L using EOS-80 seawater density', () => {
  const density = seawaterDensityKgM3({ temperatureC: 10, salinityPsu: 35, pressureDbar: 0 });
  assert.ok(density > 1020 && density < 1035);
  const oxygen = oxygenMicromolKgToMgL(200, density);
  assert.ok(Math.abs(oxygen - (200 * 31.998 * density / 1e6)) < 1e-12);
  assert.ok(oxygen > 6.5 && oxygen < 6.7);
});

test('pressure raises calculated seawater density and converted concentration', () => {
  const surfaceDensity = seawaterDensityKgM3({ temperatureC: 10, salinityPsu: 35, pressureDbar: 0 });
  const deepDensity = seawaterDensityKgM3({ temperatureC: 10, salinityPsu: 35, pressureDbar: 2000 });
  assert.ok(deepDensity > surfaceDensity);
  assert.ok(oxygenMicromolKgToMgL(200, deepDensity) > oxygenMicromolKgToMgL(200, surfaceDensity));
});

test('invalid oxygen measurements do not produce numeric output', () => {
  assert.equal(oxygenMicromolKgToMgL(null, 1025), null);
  assert.equal(oxygenMicromolKgToMgL(200, 0), null);
});

test('Argovis oxygen source prefers adjusted DOXY and reports per-variable mode', () => {
  assert.deepEqual(selectArgovisDoxySource({ doxy: 2 }, { doxy: 'R' }), {
    parameter: 'doxy', index: 2, mode: 'R', valueState: 'raw'
  });
  assert.deepEqual(selectArgovisDoxySource({ doxy: 2, doxy_adjusted: 4 }, { doxy: 'R', doxy_adjusted: 'D' }), {
    parameter: 'doxy_adjusted', index: 4, mode: 'D', valueState: 'adjusted'
  });
});
