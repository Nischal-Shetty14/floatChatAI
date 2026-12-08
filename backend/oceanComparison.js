import { discoverArgoProfiles, getArgoProfileById, parseDataInfo } from './argovisService.js';

export const OCEAN_BASINS = {
  indian: {
    id: 'indian',
    name: 'Indian Ocean',
    boxes: ['[[20,-55],[120,30]]']
  },
  atlantic: {
    id: 'atlantic',
    name: 'Atlantic Ocean',
    boxes: ['[[-70,-55],[20,65]]']
  },
  pacific: {
    id: 'pacific',
    name: 'Pacific Ocean',
    boxes: ['[[120,-55],[180,60]]', '[[-180,-55],[-70,60]]']
  },
  southern: {
    id: 'southern',
    name: 'Southern Ocean',
    boxes: ['[[-180,-78],[0,-55]]', '[[0,-78],[180,-55]]']
  },
  arctic: {
    id: 'arctic',
    name: 'Arctic Ocean',
    boxes: ['[[-180,65],[0,89]]', '[[0,65],[180,89]]']
  }
};

export const METRIC_UNITS = {
  temperature: '°C',
  salinity: 'PSU',
  dissolvedOxygen: 'mg/L'
};

const DEFAULT_DAYS = 30;
const MAX_PROFILES_PER_OCEAN = 12;

export function listOceanBasins() {
  return Object.values(OCEAN_BASINS).map(({ id, name }) => ({ id, name }));
}

function parseDateInput(value, isEnd) {
  if (!value) return null;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return new Date(`${raw}T${isEnd ? '23:59:59.999' : '00:00:00.000'}Z`);
  }
  return new Date(raw);
}

export function resolveDateRange({ startDate, endDate, now = new Date() } = {}) {
  const end = endDate ? parseDateInput(endDate, true) : new Date(now);
  const start = startDate
    ? parseDateInput(startDate, false)
    : new Date(end.getTime() - DEFAULT_DAYS * 24 * 60 * 60 * 1000);

  if (!start || Number.isNaN(start.getTime()) || !end || Number.isNaN(end.getTime())) {
    throw new Error('Invalid date range. Provide valid ISO dates (YYYY-MM-DD).');
  }
  if (start > end) {
    throw new Error('startDate must be on or before endDate.');
  }

  return {
    startDate: start.toISOString(),
    endDate: end.toISOString()
  };
}

function profileHasDoxy(doc) {
  const { varNames } = parseDataInfo(doc?.data_info);
  return varNames.some((name) => {
    const lower = String(name).toLowerCase();
    return lower === 'doxy' || lower === 'doxy_adjusted';
  });
}

export function selectRepresentativeProfiles(profiles = [], maxProfiles = MAX_PROFILES_PER_OCEAN) {
  const deduped = Array.from(
    new Map(
      profiles
        .filter((doc) => doc && doc._id)
        .map((doc) => [String(doc._id), doc])
    ).values()
  ).sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));

  if (deduped.length <= maxProfiles) {
    return deduped;
  }

  const selectedIndices = new Set();
  for (let i = 0; i < maxProfiles; i++) {
    const idx = Math.round((i * (deduped.length - 1)) / (maxProfiles - 1));
    selectedIndices.add(idx);
  }

  // Ensure BGC oxygen profiles are represented when available without losing chronological spread
  const selectedIds = new Set(Array.from(selectedIndices).map((idx) => String(deduped[idx]._id)));
  const bgcProfiles = deduped.filter((doc) => profileHasDoxy(doc) && !selectedIds.has(String(doc._id)));

  const resultIndices = Array.from(selectedIndices).sort((a, b) => a - b);
  if (bgcProfiles.length > 0) {
    const desiredBgcCount = Math.min(4, bgcProfiles.length);
    let replaced = 0;
    for (let i = 0; i < desiredBgcCount; i++) {
      const bgcDoc = bgcProfiles[Math.floor((i * bgcProfiles.length) / desiredBgcCount)];
      const bgcIdx = deduped.findIndex((d) => String(d._id) === String(bgcDoc._id));
      if (bgcIdx === -1) continue;
      // Replace a non-BGC interior slot
      const replacePos = resultIndices.findIndex(
        (idx, pos) => pos > 0 && pos < resultIndices.length - 1 && !profileHasDoxy(deduped[idx])
      );
      if (replacePos !== -1) {
        resultIndices[replacePos] = bgcIdx;
        replaced++;
      }
      if (replaced >= desiredBgcCount) break;
    }
  }

  return Array.from(new Set(resultIndices))
    .sort((a, b) => a - b)
    .map((idx) => deduped[idx]);
}

function computeMetricStats(values, unit) {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) {
    return { average: null, count: 0, unit };
  }
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return {
    average: Number((sum / valid.length).toFixed(2)),
    count: valid.length,
    unit
  };
}

function emptyAverages() {
  return {
    temperature: { average: null, count: 0, unit: METRIC_UNITS.temperature },
    salinity: { average: null, count: 0, unit: METRIC_UNITS.salinity },
    dissolvedOxygen: { average: null, count: 0, unit: METRIC_UNITS.dissolvedOxygen }
  };
}

export async function fetchOceanSummary(
  oceanId,
  { startDate, endDate, forceRefresh = false, maxProfiles = MAX_PROFILES_PER_OCEAN },
  deps = {}
) {
  const basin = OCEAN_BASINS[oceanId];
  if (!basin) {
    throw new Error(`Unknown ocean selection: ${oceanId}`);
  }

  const discover = deps.discoverProfiles || discoverArgoProfiles;
  const fetchProfile = deps.fetchProfileById || getArgoProfileById;

  const discoveryResults = await Promise.all(
    basin.boxes.map((box) =>
      discover({
        startDate,
        endDate,
        box,
        limit: 5000,
        forceRefresh,
        allowFallback: false
      })
    )
  );

  const successfulDiscoveries = discoveryResults.filter((res) => res && res.success && !res.isFallback);
  if (successfulDiscoveries.length === 0) {
    const firstError = discoveryResults.find((res) => res?.error)?.error || 'Argovis data unavailable.';
    return {
      oceanId: basin.id,
      oceanName: basin.name,
      status: 'unavailable',
      hasData: false,
      message: 'No observations available',
      error: firstError,
      profileCount: 0,
      totalDiscoveredProfiles: 0,
      observationCount: 0,
      averages: emptyAverages(),
      observations: []
    };
  }

  const allDiscoveredProfiles = successfulDiscoveries.flatMap((res) => res.profiles || []);
  const sampledProfiles = selectRepresentativeProfiles(allDiscoveredProfiles, maxProfiles);

  if (sampledProfiles.length === 0) {
    return {
      oceanId: basin.id,
      oceanName: basin.name,
      status: 'no_data',
      hasData: false,
      message: 'No observations available',
      profileCount: 0,
      totalDiscoveredProfiles: 0,
      observationCount: 0,
      averages: emptyAverages(),
      observations: []
    };
  }

  const profileResponses = await Promise.all(
    sampledProfiles.map((doc) =>
      fetchProfile(doc._id, {
        dataVars: ['all'],
        forceRefresh,
        persist: false,
        allowFallback: false
      })
    )
  );

  const liveProfiles = profileResponses.filter((res) => res && res.success && !res.isFallback);
  const observations = liveProfiles
    .flatMap((res) => res.observations || [])
    .filter((obs) => {
      const hasTemp = typeof obs.temperature === 'number' && Number.isFinite(obs.temperature);
      const hasSal = typeof obs.salinity === 'number' && Number.isFinite(obs.salinity);
      const hasOx = typeof obs.oxygenContent === 'number' && Number.isFinite(obs.oxygenContent);
      return hasTemp || hasSal || hasOx;
    });

  const averages = {
    temperature: computeMetricStats(observations.map((o) => o.temperature), METRIC_UNITS.temperature),
    salinity: computeMetricStats(observations.map((o) => o.salinity), METRIC_UNITS.salinity),
    dissolvedOxygen: computeMetricStats(observations.map((o) => o.oxygenContent), METRIC_UNITS.dissolvedOxygen)
  };

  const hasData = observations.length > 0;

  return {
    oceanId: basin.id,
    oceanName: basin.name,
    status: hasData ? 'ok' : 'no_data',
    hasData,
    message: hasData ? null : 'No observations available',
    profileCount: liveProfiles.length,
    totalDiscoveredProfiles: allDiscoveredProfiles.length,
    observationCount: observations.length,
    averages,
    observations
  };
}

export function buildDailyTrend(observationsA = [], observationsB = []) {
  const buckets = new Map();

  const addObs = (obs, side) => {
    if (!obs?.timestamp) return;
    const parsed = new Date(obs.timestamp);
    if (Number.isNaN(parsed.getTime())) return;
    const dateKey = parsed.toISOString().slice(0, 10);

    if (!buckets.has(dateKey)) {
      buckets.set(dateKey, {
        date: dateKey,
        A: { temp: [], sal: [], oxy: [] },
        B: { temp: [], sal: [], oxy: [] }
      });
    }

    const entry = buckets.get(dateKey)[side];
    if (typeof obs.temperature === 'number' && Number.isFinite(obs.temperature)) {
      entry.temp.push(obs.temperature);
    }
    if (typeof obs.salinity === 'number' && Number.isFinite(obs.salinity)) {
      entry.sal.push(obs.salinity);
    }
    if (typeof obs.oxygenContent === 'number' && Number.isFinite(obs.oxygenContent)) {
      entry.oxy.push(obs.oxygenContent);
    }
  };

  observationsA.forEach((obs) => addObs(obs, 'A'));
  observationsB.forEach((obs) => addObs(obs, 'B'));

  const avgOrNull = (arr) =>
    arr.length > 0 ? Number((arr.reduce((sum, v) => sum + v, 0) / arr.length).toFixed(2)) : null;

  return Array.from(buckets.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((bucket) => ({
      date: bucket.date,
      tempA: avgOrNull(bucket.A.temp),
      tempB: avgOrNull(bucket.B.temp),
      salinityA: avgOrNull(bucket.A.sal),
      salinityB: avgOrNull(bucket.B.sal),
      oxygenA: avgOrNull(bucket.A.oxy),
      oxygenB: avgOrNull(bucket.B.oxy)
    }));
}

export async function compareOceans(
  { oceanA = 'indian', oceanB = 'atlantic', startDate, endDate, forceRefresh = false } = {},
  deps = {}
) {
  if (!OCEAN_BASINS[oceanA]) {
    throw new Error(`Invalid oceanA selection: ${oceanA}`);
  }
  if (!OCEAN_BASINS[oceanB]) {
    throw new Error(`Invalid oceanB selection: ${oceanB}`);
  }

  const range = resolveDateRange({ startDate, endDate, now: deps.now });

  const [summaryA, summaryB] = await Promise.all([
    fetchOceanSummary(oceanA, { ...range, forceRefresh }, deps),
    oceanA === oceanB
      ? null
      : fetchOceanSummary(oceanB, { ...range, forceRefresh }, deps)
  ]);

  const resolvedB = oceanA === oceanB ? { ...summaryA } : summaryB;
  const trend = buildDailyTrend(summaryA.observations, resolvedB.observations);

  // Strip raw observation arrays from API response to keep payload compact
  const stripObs = ({ observations, ...rest }) => rest;

  return {
    success: true,
    source: 'argovis_live',
    dateRange: range,
    oceanA: stripObs(summaryA),
    oceanB: stripObs(resolvedB),
    trend,
    units: METRIC_UNITS
  };
}
