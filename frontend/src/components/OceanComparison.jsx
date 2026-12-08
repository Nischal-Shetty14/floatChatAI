import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import { Globe, RefreshCw, Calendar, Thermometer, Droplets, Wind, AlertCircle } from 'lucide-react';

const DEFAULT_OCEANS = [
  { id: 'indian', name: 'Indian Ocean' },
  { id: 'atlantic', name: 'Atlantic Ocean' },
  { id: 'pacific', name: 'Pacific Ocean' },
  { id: 'southern', name: 'Southern Ocean' },
  { id: 'arctic', name: 'Arctic Ocean' }
];

const TREND_METRICS = [
  { key: 'temperature', label: 'Temperature', unit: '°C', fieldA: 'tempA', fieldB: 'tempB' },
  { key: 'salinity', label: 'Salinity', unit: 'PSU', fieldA: 'salinityA', fieldB: 'salinityB' },
  { key: 'dissolvedOxygen', label: 'Dissolved Oxygen', unit: 'mg/L', fieldA: 'oxygenA', fieldB: 'oxygenB' }
];

function formatDateInput(date) {
  return date.toISOString().slice(0, 10);
}

function getDefaultDateRange() {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  return {
    startDate: formatDateInput(start),
    endDate: formatDateInput(end)
  };
}

function MetricRow({ icon: Icon, label, stat }) {
  const hasValue = stat && stat.average !== null && stat.average !== undefined && stat.count > 0;
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '10px 12px',
      borderRadius: 'var(--radius-sm)',
      background: 'var(--bg-app)',
      border: '1px solid var(--border)'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)', fontSize: '13px', fontWeight: '500' }}>
        <Icon size={15} color="var(--color-primary)" />
        <span>{label}</span>
      </div>
      <div style={{ textAlign: 'right' }}>
        {hasValue ? (
          <>
            <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)' }}>
              {stat.average} <span style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>{stat.unit}</span>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              {stat.count} obs
            </div>
          </>
        ) : (
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
            Unavailable
          </div>
        )}
      </div>
    </div>
  );
}

function OceanSummaryCard({ summary, accentColor }) {
  if (!summary) return null;

  return (
    <div style={{
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderTop: `3px solid ${accentColor}`,
      borderRadius: 'var(--radius-md)',
      padding: '16px',
      boxShadow: 'var(--shadow-card)',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
        <div>
          <h3 style={{ fontSize: '16px', fontWeight: '700', color: 'var(--text-primary)' }}>
            {summary.oceanName}
          </h3>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
            {summary.hasData
              ? `${summary.observationCount} observations across ${summary.profileCount} live profiles`
              : 'Live Argovis query'}
          </div>
        </div>
        <span style={{
          fontSize: '11px',
          fontWeight: '600',
          padding: '3px 8px',
          borderRadius: '999px',
          background: summary.hasData ? 'var(--color-success-bg)' : 'var(--color-warning-bg)',
          color: summary.hasData ? 'var(--color-success)' : 'var(--color-warning)',
          border: `1px solid ${summary.hasData ? 'var(--color-success-border)' : 'var(--color-warning-border)'}`
        }}>
          {summary.hasData ? 'Live Argovis' : 'No Data'}
        </span>
      </div>

      {!summary.hasData ? (
        <div style={{
          padding: '20px 14px',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--bg-app)',
          border: '1px dashed var(--border-strong)',
          textAlign: 'center',
          color: 'var(--text-secondary)',
          fontSize: '13px'
        }}>
          <div style={{ fontWeight: '600', color: 'var(--text-primary)', marginBottom: '4px' }}>
            No observations available
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {summary.error || 'No Argovis observations were found for this ocean and date range.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <MetricRow icon={Thermometer} label="Temperature" stat={summary.averages?.temperature} />
          <MetricRow icon={Droplets} label="Salinity" stat={summary.averages?.salinity} />
          <MetricRow icon={Wind} label="Dissolved Oxygen" stat={summary.averages?.dissolvedOxygen} />
        </div>
      )}
    </div>
  );
}

export default function OceanComparison() {
  const defaults = useMemo(() => getDefaultDateRange(), []);
  const [oceans, setOceans] = useState(DEFAULT_OCEANS);
  const [oceanA, setOceanA] = useState('indian');
  const [oceanB, setOceanB] = useState('atlantic');
  const [startDate, setStartDate] = useState(defaults.startDate);
  const [endDate, setEndDate] = useState(defaults.endDate);
  const [trendMetric, setTrendMetric] = useState('temperature');
  const [comparison, setComparison] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef(null);

  useEffect(() => {
    let active = true;
    fetch('/api/argo/oceans')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.oceans) && data.oceans.length > 0) {
          setOceans(data.oceans);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const runComparison = useCallback(async (forceRefresh = false) => {
    if (!startDate || !endDate || startDate > endDate) {
      setError('Start date must be on or before end date.');
      return;
    }
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        oceanA,
        oceanB,
        startDate,
        endDate
      });
      if (forceRefresh) params.set('refresh', 'true');

      const res = await fetch(`/api/argo/compare-oceans?${params.toString()}`, {
        signal: controller.signal
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load ocean comparison.');
      }
      setComparison(data);
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Unable to fetch live Argovis comparison.');
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
      }
    }
  }, [oceanA, oceanB, startDate, endDate]);

  useEffect(() => {
    runComparison(false);
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
    // Run only once on mount with default selections; subsequent calls are triggered by Confirm / Refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeMetricConfig = TREND_METRICS.find((m) => m.key === trendMetric) || TREND_METRICS[0];
  const hasTrendPoints = useMemo(() => {
    if (!comparison?.trend?.length) return false;
    return comparison.trend.some(
      (pt) => pt[activeMetricConfig.fieldA] !== null || pt[activeMetricConfig.fieldB] !== null
    );
  }, [comparison, activeMetricConfig]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', paddingBottom: '24px' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Globe size={20} color="var(--color-primary)" />
            <h1 className="page-title">Ocean Comparison</h1>
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>
            Compare live Argovis float observations across two ocean basins.
          </p>
        </div>

        <button
          onClick={() => runComparison(true)}
          disabled={isLoading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 14px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            fontSize: '13px',
            fontWeight: '600',
            cursor: isLoading ? 'not-allowed' : 'pointer',
            opacity: isLoading ? 0.65 : 1
          }}
        >
          <RefreshCw size={14} className={isLoading ? 'spin' : ''} />
          <span>{isLoading ? 'Loading…' : 'Refresh Live Data'}</span>
        </button>
      </div>

      {/* Controls */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        padding: '14px 16px',
        boxShadow: 'var(--shadow-card)',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        gap: '12px',
        alignItems: 'end'
      }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>
          <span>Ocean A</span>
          <select
            value={oceanA}
            onChange={(e) => setOceanA(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '13px'
            }}
          >
            {oceans.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>
          <span>Ocean B</span>
          <select
            value={oceanB}
            onChange={(e) => setOceanB(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '13px'
            }}
          >
            {oceans.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Calendar size={12} /> Start Date
          </span>
          <input
            type="date"
            value={startDate}
            max={endDate}
            onChange={(e) => setStartDate(e.target.value)}
            style={{
              padding: '7px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '13px'
            }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Calendar size={12} /> End Date
          </span>
          <input
            type="date"
            value={endDate}
            min={startDate}
            onChange={(e) => setEndDate(e.target.value)}
            style={{
              padding: '7px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-app)',
              color: 'var(--text-primary)',
              fontSize: '13px'
            }}
          />
        </label>

        <button
          type="button"
          onClick={() => runComparison(false)}
          disabled={isLoading}
          style={{
            padding: '8px 16px',
            borderRadius: 'var(--radius-sm)',
            border: 'none',
            background: 'var(--color-primary)',
            color: 'var(--text-on-primary)',
            fontSize: '13px',
            fontWeight: '600',
            cursor: isLoading ? 'not-allowed' : 'pointer',
            opacity: isLoading ? 0.7 : 1,
            height: '34px'
          }}
        >
          {isLoading ? 'Loading…' : 'Confirm'}
        </button>
      </div>

      {error && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 14px',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--color-danger-bg)',
          border: '1px solid var(--color-danger-border)',
          color: 'var(--color-danger)',
          fontSize: '13px'
        }}>
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {/* Side-by-side summary cards */}
      {comparison && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: '14px'
        }}>
          <OceanSummaryCard summary={comparison.oceanA} accentColor="#168AAD" />
          <OceanSummaryCard summary={comparison.oceanB} accentColor="#C97A18" />
        </div>
      )}

      {/* Single Trend Chart */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-md)',
        padding: '16px',
        boxShadow: 'var(--shadow-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)' }}>
              Daily Average Trend ({activeMetricConfig.label}, {activeMetricConfig.unit})
            </h3>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {comparison?.dateRange?.startDate ? comparison.dateRange.startDate.slice(0, 10) : startDate} to {comparison?.dateRange?.endDate ? comparison.dateRange.endDate.slice(0, 10) : endDate}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {TREND_METRICS.map((m) => {
              const active = m.key === trendMetric;
              return (
                <button
                  key={m.key}
                  onClick={() => setTrendMetric(m.key)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: `1px solid ${active ? 'var(--color-primary)' : 'var(--border)'}`,
                    background: active ? 'var(--color-primary-light)' : 'var(--bg-app)',
                    color: active ? 'var(--color-primary)' : 'var(--text-secondary)',
                    fontSize: '12px',
                    fontWeight: '600',
                    cursor: 'pointer'
                  }}
                >
                  {m.label} ({m.unit})
                </button>
              );
            })}
          </div>
        </div>

        {hasTrendPoints ? (
          <div style={{ width: '100%', height: '260px' }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={comparison.trend} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#668092' }} />
                <YAxis tick={{ fontSize: 11, fill: '#668092' }} unit={` ${activeMetricConfig.unit}`} width={68} />
                <Tooltip
                  formatter={(value) => (value !== null && value !== undefined ? `${value} ${activeMetricConfig.unit}` : 'Unavailable')}
                />
                <Legend />
                <Line
                  type="monotone"
                  dataKey={activeMetricConfig.fieldA}
                  name={comparison.oceanA.oceanName}
                  stroke="#168AAD"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey={activeMetricConfig.fieldB}
                  name={comparison.oceanB.oceanName}
                  stroke="#C97A18"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div style={{
            height: '180px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-app)',
            border: '1px dashed var(--border-strong)',
            color: 'var(--text-secondary)',
            fontSize: '13px'
          }}>
            {isLoading ? 'Loading live Argovis observations…' : 'No observations available for this trend metric.'}
          </div>
        )}
      </div>
    </div>
  );
}
