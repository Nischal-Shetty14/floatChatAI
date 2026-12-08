// EOS-80 seawater density and oxygen unit conversion helpers.
// Input DOXY follows the Argo convention of micromole O2 per kilogram seawater.
const O2_MOLAR_MASS_MG_PER_MOL = 31998;
const REFERENCE_DENSITY_KG_M3 = 1025;

export function seawaterDensityKgM3({ temperatureC, salinityPsu, pressureDbar = 0 }) {
  const t = Number(temperatureC);
  const s = Number(salinityPsu);
  const p = Number(pressureDbar);
  if (![t, s, p].every(Number.isFinite) || s < 0 || p < 0) return REFERENCE_DENSITY_KG_M3;

  const sRoot = Math.sqrt(s);
  const rhoW = 999.842594 + 6.793952e-2 * t - 9.095290e-3 * t ** 2
    + 1.001685e-4 * t ** 3 - 1.120083e-6 * t ** 4 + 6.536332e-9 * t ** 5;
  const A = 0.824493 - 4.0899e-3 * t + 7.6438e-5 * t ** 2
    - 8.2467e-7 * t ** 3 + 5.3875e-9 * t ** 4;
  const B = -5.72466e-3 + 1.0227e-4 * t - 1.6546e-6 * t ** 2;
  const C = 4.8314e-4;
  const rho0 = rhoW + A * s + B * s * sRoot + C * s ** 2;

  // UNESCO EOS-80 secant bulk modulus; pressure converted from dbar to bar.
  const pBar = p / 10;
  const Kw = 19652.21 + 148.4206 * t - 2.327105 * t ** 2
    + 1.360477e-2 * t ** 3 - 5.155288e-5 * t ** 4;
  const K0 = Kw + (54.6746 - 0.603459 * t + 1.09987e-2 * t ** 2 - 6.1670e-5 * t ** 3) * s
    + (7.944e-2 + 1.6483e-2 * t - 5.3009e-4 * t ** 2) * sRoot * s;
  const K = K0 + pBar * (3.239908 + 1.43713e-3 * t + 1.16092e-4 * t ** 2
    - 5.77905e-7 * t ** 3 + (2.2838e-3 - 1.0981e-5 * t - 1.6078e-6 * t ** 2) * s
    + 1.91075e-4 * sRoot) + pBar ** 2 * (8.50935e-5 - 6.12293e-6 * t
    + 5.2787e-8 * t ** 2 + (-9.9348e-7 + 2.0816e-8 * t + 9.1697e-10 * t ** 2) * s);
  const density = rho0 / (1 - pBar / K);
  return Number.isFinite(density) && density > 0 ? density : REFERENCE_DENSITY_KG_M3;
}

export function oxygenMicromolKgToMgL(valueMicromolKg, densityKgM3 = REFERENCE_DENSITY_KG_M3) {
  if (valueMicromolKg === null || valueMicromolKg === undefined || valueMicromolKg === '') return null;
  const value = Number(valueMicromolKg);
  const density = Number(densityKgM3);
  if (!Number.isFinite(value) || !Number.isFinite(density) || density <= 0) return null;
  // µmol/kg × 31.998 mg/mmol × 1 mmol/1000 µmol × kg/L.
  return value * O2_MOLAR_MASS_MG_PER_MOL / 1e6 * (density / 1000);
}

export const REFERENCE_SEAWATER_DENSITY_KG_M3 = REFERENCE_DENSITY_KG_M3;

export function selectArgovisDoxySource(columnMap, modes = {}) {
  const adjustedIndex = columnMap?.doxy_adjusted;
  const rawIndex = columnMap?.doxy;
  const parameter = adjustedIndex !== undefined ? 'doxy_adjusted' : (rawIndex !== undefined ? 'doxy' : 'oxygen');
  const mode = modes[parameter] || modes.doxy || 'unspecified';
  const normalizedMode = String(mode).toUpperCase();
  return {
    parameter,
    index: adjustedIndex !== undefined ? adjustedIndex : (rawIndex !== undefined ? rawIndex : columnMap?.oxygen),
    mode,
    valueState: parameter.includes('adjusted') || ['A', 'D'].includes(normalizedMode)
      ? 'adjusted'
      : normalizedMode === 'R' ? 'raw' : 'mode unspecified'
  };
}
