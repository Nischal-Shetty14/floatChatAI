// Pure, database-independent ocean profile forecasting and validation helpers.
function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function fitLinearSeries(points) {
  if (points.length < 2) return null;
  const origin = points[0].time;
  const xs = points.map(point => (point.time - origin) / 86400000);
  const ys = points.map(point => point.value);
  const xMean = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const yMean = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  const denominator = xs.reduce((sum, x) => sum + (x - xMean) ** 2, 0);
  if (!denominator) return null;
  const slopePerDay = xs.reduce((sum, x, index) => sum + (x - xMean) * (ys[index] - yMean), 0) / denominator;
  const intercept = yMean - slopePerDay * xMean;
  return {
    slopePerDay,
    predict: (time) => intercept + slopePerDay * ((time - origin) / 86400000)
  };
}

function fitArOneSeries(points, medianIntervalDays) {
  if (points.length < 8 || !medianIntervalDays) return null;
  const intervals = points.slice(1).map((point, index) => (point.time - points[index].time) / 86400000);
  const meanGap = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  const gapCv = meanGap > 0
    ? Math.sqrt(intervals.reduce((sum, value) => sum + (value - meanGap) ** 2, 0) / intervals.length) / meanGap
    : Infinity;
  const maxGap = Math.max(...intervals);
  // Keep the regular-step approximation only for genuinely tight cadence.
  if (gapCv > 0.15 || maxGap > medianIntervalDays * 1.5 || Math.min(...intervals) < medianIntervalDays * 0.5) return null;

  const previous = points.slice(0, -1).map(point => point.value);
  const next = points.slice(1).map(point => point.value);
  const xMean = previous.reduce((sum, value) => sum + value, 0) / previous.length;
  const yMean = next.reduce((sum, value) => sum + value, 0) / next.length;
  const denominator = previous.reduce((sum, value) => sum + (value - xMean) ** 2, 0);
  if (!denominator) return null;
  const phi = previous.reduce((sum, value, index) => sum + (value - xMean) * (next[index] - yMean), 0) / denominator;
  if (!Number.isFinite(phi) || phi < 0 || phi >= 1) return null;
  const intercept = yMean - phi * xMean;
  const longRunMean = intercept / (1 - phi);
  return {
    phi,
    longRunMean,
    predict: (lastValue, horizonDays) => longRunMean + (lastValue - longRunMean) * (phi ** (horizonDays / medianIntervalDays))
  };
}

function summarizeError(predictions) {
  if (!predictions.length) return { mae: null, rmse: null, count: 0 };
  const errors = predictions.map(item => item.prediction - item.actual);
  return {
    mae: errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length,
    rmse: Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length),
    count: errors.length
  };
}

function quantile(values, probability) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function empiricalResidualRange(forecastValue, residuals) {
  if (!Number.isFinite(forecastValue) || !Array.isArray(residuals) || residuals.length < 1) return null;
  const lowerResidual = quantile(residuals, 0.05);
  const upperResidual = quantile(residuals, 0.95);
  if (!Number.isFinite(lowerResidual) || !Number.isFinite(upperResidual)) return null;
  return {
    lower: Number((forecastValue - upperResidual).toFixed(4)),
    upper: Number((forecastValue - lowerResidual).toFixed(4))
  };
}

function backtestAtHorizon(points, horizonDays, medianIntervalDays, method, originFilter = () => true) {
  const predictions = [];
  // Give every model and persistence the same minimum training history so the
  // validation samples can be paired without selection or timing leakage.
  const minimumTrainingCount = 8;
  const fallbackToleranceDays = Math.max(3, (medianIntervalDays || 0) * 0.55);
  for (let originIndex = minimumTrainingCount - 1; originIndex < points.length - 1; originIndex++) {
    const origin = points[originIndex];
    const training = points.slice(0, originIndex + 1);
    const trainingIntervals = training.slice(1).map((point, index) => (point.time - training[index].time) / 86400000).filter(value => value > 0);
    const trainingMedianIntervalDays = median(trainingIntervals);
    const toleranceDays = trainingMedianIntervalDays ? Math.max(3, trainingMedianIntervalDays * 0.55) : fallbackToleranceDays;
    const targetTime = origin.time + horizonDays * 86400000;
    let targetIndex = -1;
    let nearestDistance = Infinity;
    for (let index = originIndex + 1; index < points.length; index++) {
      const distance = Math.abs(points[index].time - targetTime) / 86400000;
      if (distance < nearestDistance) { nearestDistance = distance; targetIndex = index; }
      if (points[index].time > targetTime + toleranceDays) break;
    }
    if (targetIndex < 0 || nearestDistance > toleranceDays) continue;
    if (!originFilter(originIndex, targetIndex)) continue;
    let prediction = origin.value;
    if (method === 'linear') {
      const model = fitLinearSeries(training);
      if (!model) continue;
      prediction = model.predict(targetTime);
    } else if (method === 'ar1') {
      const model = fitArOneSeries(training, trainingMedianIntervalDays);
      if (!model) continue;
      prediction = model.predict(origin.value, horizonDays);
    }
    predictions.push({
      prediction,
      actual: points[targetIndex].value,
      originIndex,
      targetIndex,
      targetOffsetDays: (points[targetIndex].time - targetTime) / 86400000
    });
  }
  return { ...summarizeError(predictions), predictions, toleranceDays: fallbackToleranceDays };
}

function pairErrors(candidate, baseline) {
  const baselineByCase = new Map(baseline.predictions.map(item => [`${item.originIndex}:${item.targetIndex}`, item]));
  const pairs = candidate.predictions
    .map(item => ({ item, ref: baselineByCase.get(`${item.originIndex}:${item.targetIndex}`) }))
    .filter(pair => pair.ref);
  return {
    count: pairs.length,
    candidate: summarizeError(pairs.map(({ item }) => ({ prediction: item.prediction, actual: item.actual }))),
    persistence: summarizeError(pairs.map(({ item, ref }) => ({ prediction: ref.prediction, actual: item.actual })))
  };
}

export function analyzeHistorySeries(points, feature, bandStart, bandEnd) {
  const sorted = points.slice().sort((a, b) => a.time - b.time);
  const distinct = [];
  for (const point of sorted) {
    const previous = distinct[distinct.length - 1];
    if (previous && previous.time === point.time) previous.value = (previous.value + point.value) / 2;
    else distinct.push({ ...point });
  }
  const intervalDays = distinct.slice(1).map((point, index) => (point.time - distinct[index].time) / 86400000).filter(value => value > 0);
  const medianIntervalDays = median(intervalDays);
  const linear = fitLinearSeries(distinct);
  const ar1 = fitArOneSeries(distinct, medianIntervalDays);
  const validation = {};
  for (const horizon of [7, 30]) {
    const firstOrigin = 7;
    const lastOrigin = distinct.length - 2;
    const originCount = Math.max(0, lastOrigin - firstOrigin + 1);
    const cutoff = firstOrigin + Math.floor(originCount * 0.7);
    const selectionFilter = (originIndex, targetIndex) => originIndex < cutoff && targetIndex < cutoff;
    const finalFilter = index => index >= cutoff;
    const baselineSelection = backtestAtHorizon(distinct, horizon, medianIntervalDays, 'persistence', selectionFilter);
    const baselineFinal = backtestAtHorizon(distinct, horizon, medianIntervalDays, 'persistence', finalFilter);
    const scores = method => {
      const selection = backtestAtHorizon(distinct, horizon, medianIntervalDays, method, selectionFilter);
      const final = backtestAtHorizon(distinct, horizon, medianIntervalDays, method, finalFilter);
      return { selection: pairErrors(selection, baselineSelection), final: pairErrors(final, baselineFinal), finalPredictions: final };
    };
    const linearScores = distinct.length >= 8 ? scores('linear') : null;
    const ar1Scores = distinct.length >= 8 ? scores('ar1') : null;
    const formatScores = value => value ? {
      ...value.final.candidate,
      persistence: value.final.persistence,
      selection: value.selection.candidate,
      selectionPersistence: value.selection.persistence,
      selectionCount: value.selection.count,
      persistencePaired: value.final.candidate.count === value.final.count,
      toleranceDays: value.finalPredictions.toleranceDays
    } : {
      mae: null, rmse: null, count: 0,
      persistence: { mae: null, rmse: null, count: 0 },
      selection: { mae: null, rmse: null, count: 0 },
      selectionPersistence: { mae: null, rmse: null, count: 0 },
      selectionCount: 0, persistencePaired: false, toleranceDays: baselineFinal.toleranceDays
    };
    validation[horizon] = {
      design: { type: 'nested chronological holdout', selectionShare: 0.7, selectionOriginBeforeIndex: cutoff, finalEvaluationOriginFromIndex: cutoff, minimumFinalEvaluationCasesForSkill: 3 },
      persistence: { ...summarizeError(baselineFinal.predictions), toleranceDays: baselineFinal.toleranceDays, selectionCount: baselineSelection.count },
      linear: formatScores(linearScores),
      ar1: formatScores(ar1Scores)
    };
  }
  const methodLabels = { linear: 'Linear regression', ar1: 'AR(1) (strict regular-cadence approximation)' };
  const latest = distinct.at(-1) || null;
  const first = distinct[0] || null;
  const spanDays = first && latest ? (latest.time - first.time) / 86400000 : 0;
  const maxIntervalDays = intervalDays.length ? Math.max(...intervalDays) : null;
  const horizonDataSupport = (horizonDays) => {
    if (distinct.length < 3) return `Only ${distinct.length} QC-accepted timestamps are available; at least 3 are required for a trend estimate.`;
    const requiredCount = horizonDays === 30 ? 5 : 3;
    const requiredSpan = horizonDays === 30 ? 60 : 14;
    if (distinct.length < requiredCount) return `${horizonDays}-day trend estimate requires at least ${requiredCount} distinct observations; ${distinct.length} are available.`;
    if (spanDays < requiredSpan) return `${horizonDays}-day trend estimate requires at least ${requiredSpan} days of history; this series spans ${spanDays.toFixed(1)} days.`;
    if (!medianIntervalDays || medianIntervalDays > 30) return `Profile cadence is too sparse for a ${horizonDays}-day trend estimate (median gap ${medianIntervalDays ?? 'unknown'} days).`;
    const maxGapLimit = horizonDays === 30 ? medianIntervalDays * 2.5 : Math.max(45, medianIntervalDays * 3);
    if (maxIntervalDays > maxGapLimit) return `Sampling is too irregular for a ${horizonDays}-day trend estimate (largest gap ${maxIntervalDays.toFixed(1)} days; allowed ${maxGapLimit.toFixed(1)}).`;
    return null;
  };
  const historicalValues = distinct.slice(0, -1).map(point => point.value);
  const historicalRange = historicalValues.length >= 8
    ? { lower5th: quantile(historicalValues, 0.05), upper95th: quantile(historicalValues, 0.95), sampleCount: historicalValues.length }
    : null;
  const latestHistoricalStatus = latest && historicalRange
    ? (latest.value < historicalRange.lower5th ? 'below historical 5th percentile'
      : latest.value > historicalRange.upper95th ? 'above historical 95th percentile' : 'within prior historical 5th–95th percentile range')
    : 'historical quantile screen unavailable';
  const supportedHorizons = [];
  const selectedMethods = {};
  const forecasts = [7, 30].map(horizonDays => {
    const checks = validation[horizonDays];
    const dataLimit = horizonDataSupport(horizonDays);
    const candidateMethods = [];
    if (!dataLimit && linear) candidateMethods.push('linear');
    if (!dataLimit && ar1) candidateMethods.push('ar1');
    const hasSelectionEvidence = (method) => checks[method].selectionCount >= 3 &&
      Number.isFinite(checks[method].selection.mae) && Number.isFinite(checks[method].selectionPersistence.mae);
    const hasIndependentEvaluation = (method) => checks[method].count >= checks.design.minimumFinalEvaluationCasesForSkill &&
      checks[method].persistence.count === checks[method].count &&
      Number.isFinite(checks[method].mae) && Number.isFinite(checks[method].rmse) &&
      Number.isFinite(checks[method].persistence.mae);
    // Candidate selection uses only the earlier chronological segment.
    const selectableMethods = candidateMethods.filter(hasSelectionEvidence);
    const rankedMethods = (selectableMethods.length ? selectableMethods : candidateMethods)
      .slice().sort((a, b) => {
        const aHasSelection = hasSelectionEvidence(a);
        const bHasSelection = hasSelectionEvidence(b);
        if (aHasSelection !== bHasSelection) return aHasSelection ? -1 : 1;
        if (aHasSelection && checks[a].selection.mae !== checks[b].selection.mae) return checks[a].selection.mae - checks[b].selection.mae;
        if (aHasSelection && checks[a].selection.rmse !== checks[b].selection.rmse) return checks[a].selection.rmse - checks[b].selection.rmse;
        return a === 'linear' ? -1 : 1;
      });
    const selectedMethod = rankedMethods[0] || null;
    const candidateValidation = selectedMethod ? checks[selectedMethod] : null;
    let forecastValue = latest ? latest.value : null;
    let projectionType = latest ? 'persistence_reference' : null;
    let algorithm = latest ? 'Persistence reference (latest value carried forward)' : null;
    let skillStatus = latest ? 'reference_only' : 'unavailable';
    let reason = latest ? (dataLimit || 'A persistence reference assumes no change and is shown only for comparison.') : 'No QC-accepted value is available for this variable and depth band.';
    if (selectedMethod && latest) {
      const targetTime = latest.time + horizonDays * 86400000;
      const candidateValue = selectedMethod === 'linear' ? linear.predict(targetTime) : ar1.predict(latest.value, horizonDays);
      if (Number.isFinite(candidateValue)) {
        forecastValue = candidateValue;
        projectionType = 'experimental_projection';
        algorithm = methodLabels[selectedMethod];
        if (hasIndependentEvaluation(selectedMethod)) {
          const beatsPersistence = candidateValidation.mae < candidateValidation.persistence.mae;
          skillStatus = beatsPersistence ? 'beats_persistence' : 'does_not_beat_persistence';
          projectionType = beatsPersistence ? 'validated_projection' : 'experimental_projection';
          reason = beatsPersistence
            ? `Candidate had lower MAE than persistence on ${candidateValidation.count} independent final chronological cases (minimum ${checks.design.minimumFinalEvaluationCasesForSkill}).`
            : 'Experimental projection shown although it did not outperform persistence on independent final chronological cases.';
        } else {
          skillStatus = 'insufficient_validation';
          reason = candidateValidation.count < checks.design.minimumFinalEvaluationCasesForSkill
            ? `Experimental projection shown; independent final chronological evaluation has ${candidateValidation.count} matched cases, fewer than the ${checks.design.minimumFinalEvaluationCasesForSkill} required to assess skill.`
            : 'Experimental projection shown, but persistence could not be compared on exactly the same final evaluation cases.';
        }
      } else {
        reason = 'Candidate model returned a non-finite estimate; using the latest-value persistence reference instead.';
      }
    } else if (latest && !dataLimit) {
      reason = !linear
        ? 'A trend model could not be fit to these observations; showing persistence reference only.'
        : 'A candidate trend estimate is unavailable; showing persistence reference only.';
    }
    const holdoutErrors = selectedMethod && candidateValidation.count >= checks.design.minimumFinalEvaluationCasesForSkill
      ? backtestAtHorizon(distinct, horizonDays, medianIntervalDays, selectedMethod, index => index >= checks.design.finalEvaluationOriginFromIndex).predictions.map(item => item.prediction - item.actual)
      : [];
    const residualInterval = projectionType !== 'persistence_reference' && forecastValue !== null && holdoutErrors.length >= 10
      ? empiricalResidualRange(forecastValue, holdoutErrors)
      : null;
    if (algorithm) selectedMethods[horizonDays] = algorithm;
    if (forecastValue !== null) supportedHorizons.push(horizonDays);
    const matchedBaseline = candidateValidation?.persistence || checks.persistence;
    const interpretation = projectionType === 'persistence_reference'
      ? 'No change is assumed; this is a simple reference, not a trend forecast.'
      : forecastValue !== null && latest
        ? `The ${methodLabels[selectedMethod]} estimate is ${Math.abs(forecastValue - latest.value) < 0.00005 ? 'approximately unchanged' : forecastValue > latest.value ? 'higher' : 'lower'} than the latest observation by ${Math.abs(forecastValue - latest.value).toFixed(4)}${feature.unit ? ' ' + feature.unit : ''} over ${horizonDays} days.`
        : null;
    const status = projectionType === 'persistence_reference'
      ? 'Persistence reference'
      : projectionType === 'validated_projection'
        ? 'Validated projection'
        : forecastValue !== null ? 'Experimental projection' : 'Insufficient data';
    return {
      horizonDays,
      supported: forecastValue !== null,
      value: forecastValue === null ? null : Number(forecastValue.toFixed(4)),
      unit: feature.unit,
      algorithm,
      projectionType,
      status,
      skillStatus,
      validAt: latest ? new Date(latest.time + horizonDays * 86400000).toISOString() : null,
      persistenceBaseline: latest ? Number(latest.value.toFixed(4)) : null,
      validation: {
        model: candidateValidation ? { mae: candidateValidation.mae, rmse: candidateValidation.rmse, count: candidateValidation.count } : null,
        persistence: matchedBaseline,
        persistenceOverall: checks.persistence,
        persistencePaired: Boolean(candidateValidation && candidateValidation.count >= checks.design.minimumFinalEvaluationCasesForSkill && matchedBaseline?.count === candidateValidation.count),
        targetToleranceDays: candidateValidation?.toleranceDays ?? checks.persistence.toleranceDays ?? null
      },
      uncertainty: projectionType !== 'persistence_reference' && residualInterval
        ? { type: 'empirical chronological holdout residual range (5th–95th percentiles; descriptive, not calibrated)', ...residualInterval, sampleCount: holdoutErrors.length }
        : null,
      interpretation,
      reason
    };
  });
  const selectedAlgorithm = [...new Set(Object.values(selectedMethods))].join(' / ') || 'No usable observation';
  return {
    variable: feature.key,
    label: feature.label,
    unit: feature.unit,
    depthBand: { minMeters: bandStart, maxMeters: bandEnd },
    distinctProfiles: distinct.length,
    history: distinct.map(point => ({ timestamp: new Date(point.time).toISOString(), profileId: point.profileId, value: Number(point.value.toFixed(5)) })),
    firstTimestamp: first ? new Date(first.time).toISOString() : null,
    latestTimestamp: latest ? new Date(latest.time).toISOString() : null,
    latestValue: latest ? Number(latest.value.toFixed(5)) : null,
    historicalRange: historicalRange ? { lower5th: Number(historicalRange.lower5th.toFixed(5)), upper95th: Number(historicalRange.upper95th.toFixed(5)), sampleCount: historicalRange.sampleCount } : null,
    latestHistoricalStatus,
    medianProfileIntervalDays: medianIntervalDays,
    trend: distinct.length >= 3 && linear ? { slopePerDay: Number(linear.slopePerDay.toFixed(7)), changeFirstToLatest: Number((latest.value - first.value).toFixed(4)), direction: linear.slopePerDay > 0 ? 'increasing' : linear.slopePerDay < 0 ? 'decreasing' : 'flat' } : null,
    algorithm: selectedAlgorithm,
    modelSelection: 'Candidate choice uses only the earlier 70% chronological selection segment. The later 30% is reserved for final evaluation and never selects the displayed model. The existing minimum of 3 paired chronological cases is retained; a forecast is labeled validated only when those independent final cases also show lower MAE than persistence. Experimental projections remain displayable when evaluation is insufficient. AR(1) is withheld unless interval CV is at most 0.15, maximum gap is at most 1.5×median, and no interval is below 0.5×median.',
    validation,
    forecasts,
    supportedHorizons,
    observationSpanDays: Number(spanDays.toFixed(1)),
    maximumSamplingGapDays: maxIntervalDays
  };
}

