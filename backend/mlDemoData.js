const PROFILE_COUNT = 16;
const INJECTED_OUTLIER_INDEX = PROFILE_COUNT - 1;

export function createAnomalyDemoDataset() {
  return Array.from({ length: PROFILE_COUNT }, (_, index) => {
    const isInjectedOutlier = index === INJECTED_OUTLIER_INDEX;
    const timestamp = new Date(Date.UTC(2025, 0, 1 + index * 3)).toISOString();
    const depth = 25 + (index % 6) * 12;

    return {
      buoyId: 'DEMO-FLOAT-01',
      buoyName: 'Synthetic Demo Float',
      platformId: 'DEMO-001',
      profileId: `DEMO-001-${String(index + 1).padStart(2, '0')}`,
      cycleNumber: index + 1,
      timestamp,
      latitude: 12.5 + index * 0.01,
      longitude: 73.2 + index * 0.01,
      depth,
      pressure: depth,
      temperature: isInjectedOutlier ? 32.4 : 20 + (index % 5) * 0.08 + Math.floor(index / 5) * 0.03,
      salinity: 34.2 + ((index * 3) % 7) * 0.03,
      oxygenContent: 5.4 + ((index * 5) % 9) * 0.07,
      ph: 8.05 + ((index * 4) % 6) * 0.008,
      batteryLevel: Number((82 - index * 0.3).toFixed(1)),
      source: 'synthetic_demo',
      retrievalSource: 'STATIC SYNTHETIC DEMO — NOT REAL DATA',
      isSimulated: true,
      syntheticTestCase: isInjectedOutlier,
      groundTruth: isInjectedOutlier,
      testCaseLabel: isInjectedOutlier
        ? 'DELIBERATE SYNTHETIC TEMPERATURE OUTLIER; NOT AN OCEAN EVENT'
        : 'Synthetic baseline observation; not real telemetry'
    };
  });
}
