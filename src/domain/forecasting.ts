/**
 * Pharmaceutical demand forecasting (statistical, not machine-learned).
 *
 * Input is a daily consumption series (units dispensed per day, oldest first, zeros included).
 * Candidate methods are evaluated on a 14-day holdout and the most accurate is used:
 *   - 28-day moving average
 *   - Simple exponential smoothing (alpha chosen by one-step-ahead error)
 *   - Holt's damped linear trend (alpha, beta chosen by one-step-ahead error, phi = 0.9)
 * With >= 84 days of history, each method is also tried on day-of-week adjusted data
 * (multiplicative weekly seasonal indices).
 *
 * Uncertainty: an approximate 95% interval of total ± 1.96·σ·√h, where σ is the standard
 * deviation of one-step-ahead errors. It is an approximation and is labelled as such in the UI.
 *
 * The same algorithm is implemented in forecast-service/app/forecasting.py; tests keep them aligned.
 */
import { FORECAST_FULL_HISTORY_DAYS, FORECAST_MIN_HISTORY_DAYS } from './constants';

export type ForecastMethod = 'moving_average_28' | 'simple_exponential_smoothing' | 'holt_damped_trend';
export type ForecastStatusValue = 'ok' | 'preliminary' | 'insufficient_data';

export interface HorizonForecast {
  horizon: number;
  predicted: number;
  lower: number;
  upper: number;
}

export interface ForecastResult {
  status: ForecastStatusValue;
  method: string | null;
  seasonal: boolean;
  historyDays: number;
  avgDaily: number;
  holdoutMae: number | null;
  sigma: number | null;
  daily: number[]; // 90-day daily path
  horizons: HorizonForecast[];
  message: string;
}

const HOLDOUT = 14;
const HORIZONS = [7, 30, 90];
const MAX_PATH = 90;

const round2 = (n: number) => Math.round(n * 100) / 100;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

interface Fit {
  oneStep: number[]; // one-step-ahead predictions aligned with series[1..]
  forecast: (h: number) => number[];
}

function movingAverage(series: number[], window = 28): Fit {
  const oneStep: number[] = [];
  for (let t = 1; t < series.length; t++) {
    const start = Math.max(0, t - window);
    oneStep.push(mean(series.slice(start, t)));
  }
  const level = mean(series.slice(-window));
  return { oneStep, forecast: (h) => Array(h).fill(level) };
}

function sesRun(series: number[], alpha: number) {
  let level = series[0];
  const oneStep: number[] = [];
  for (let t = 1; t < series.length; t++) {
    oneStep.push(level);
    level = alpha * series[t] + (1 - alpha) * level;
  }
  return { oneStep, level };
}

function ses(series: number[]): Fit & { alpha: number } {
  let best = { alpha: 0.3, sse: Infinity };
  for (let a = 0.05; a <= 0.951; a += 0.05) {
    const { oneStep } = sesRun(series, a);
    const sse = oneStep.reduce((s, p, i) => s + (series[i + 1] - p) ** 2, 0);
    if (sse < best.sse) best = { alpha: a, sse };
  }
  const { oneStep, level } = sesRun(series, best.alpha);
  return { alpha: best.alpha, oneStep, forecast: (h) => Array(h).fill(Math.max(0, level)) };
}

function holtRun(series: number[], alpha: number, beta: number, phi: number) {
  let level = series[0];
  let trend = series.length > 1 ? series[1] - series[0] : 0;
  const oneStep: number[] = [];
  for (let t = 1; t < series.length; t++) {
    oneStep.push(level + phi * trend);
    const prevLevel = level;
    level = alpha * series[t] + (1 - alpha) * (level + phi * trend);
    trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
  }
  return { oneStep, level, trend };
}

function holt(series: number[], phi = 0.9): Fit {
  let best = { a: 0.3, b: 0.1, sse: Infinity };
  for (let a = 0.05; a <= 0.951; a += 0.1) {
    for (let b = 0.05; b <= 0.551; b += 0.1) {
      const { oneStep } = holtRun(series, a, b, phi);
      const sse = oneStep.reduce((s, p, i) => s + (series[i + 1] - p) ** 2, 0);
      if (sse < best.sse) best = { a, b, sse };
    }
  }
  const { oneStep, level, trend } = holtRun(series, best.a, best.b, phi);
  return {
    oneStep,
    forecast: (h) => {
      const out: number[] = [];
      let damp = 0;
      for (let i = 1; i <= h; i++) {
        damp += phi ** i;
        out.push(Math.max(0, level + damp * trend));
      }
      return out;
    },
  };
}

/** Multiplicative day-of-week indices (period 7) aligned so index[i % 7] applies to series[i]. */
export function weeklyIndices(series: number[]): number[] {
  const overall = mean(series);
  if (overall <= 0) return Array(7).fill(1);
  const sums = Array(7).fill(0);
  const counts = Array(7).fill(0);
  series.forEach((v, i) => {
    sums[i % 7] += v;
    counts[i % 7] += 1;
  });
  return sums.map((s, i) => (counts[i] ? s / counts[i] / overall : 1) || 1);
}

type Builder = (s: number[]) => Fit;
const BUILDERS: { method: ForecastMethod; build: Builder }[] = [
  { method: 'moving_average_28', build: (s) => movingAverage(s) },
  { method: 'simple_exponential_smoothing', build: ses },
  { method: 'holt_damped_trend', build: (s) => holt(s) },
];

function forecastWith(series: number[], build: Builder, seasonal: boolean, h: number): { path: number[]; oneStep: number[] } {
  if (!seasonal) {
    const fit = build(series);
    return { path: fit.forecast(h), oneStep: fit.oneStep };
  }
  const idx = weeklyIndices(series);
  const adjusted = series.map((v, i) => v / (idx[i % 7] || 1));
  const fit = build(adjusted);
  const n = series.length;
  return {
    path: fit.forecast(h).map((v, k) => Math.max(0, v * idx[(n + k) % 7])),
    oneStep: fit.oneStep.map((v, i) => v * idx[(i + 1) % 7]),
  };
}

export function forecastDemand(series: number[]): ForecastResult {
  const historyDays = series.length;
  const avgDaily = round2(mean(series.slice(-28)));

  if (historyDays < FORECAST_MIN_HISTORY_DAYS) {
    return {
      status: 'insufficient_data', method: null, seasonal: false, historyDays, avgDaily, holdoutMae: null, sigma: null,
      daily: [], horizons: [],
      message: `Forecast unavailable: ${historyDays} days of consumption history recorded; at least ${FORECAST_MIN_HISTORY_DAYS} are needed.`,
    };
  }
  if (series.every((v) => v === 0)) {
    return {
      status: 'preliminary', method: 'no_recorded_consumption', seasonal: false, historyDays, avgDaily: 0, holdoutMae: 0, sigma: 0,
      daily: Array(MAX_PATH).fill(0), horizons: HORIZONS.map((h) => ({ horizon: h, predicted: 0, lower: 0, upper: 0 })),
      message: 'No dispensing recorded in the history window, so predicted demand is zero. Confirm that dispensing is being recorded.',
    };
  }

  const train = series.slice(0, -HOLDOUT);
  const test = series.slice(-HOLDOUT);
  const allowSeasonal = historyDays >= FORECAST_FULL_HISTORY_DAYS;

  let best: { method: ForecastMethod; seasonal: boolean; mae: number; build: Builder } | null = null;
  for (const { method, build } of BUILDERS) {
    for (const seasonal of allowSeasonal ? [false, true] : [false]) {
      const { path } = forecastWith(train, build, seasonal, HOLDOUT);
      const mae = mean(test.map((v, i) => Math.abs(v - path[i])));
      if (!best || mae < best.mae - 1e-9) best = { method, seasonal, mae, build };
    }
  }
  const chosen = best!;
  const { path, oneStep } = forecastWith(series, chosen.build, chosen.seasonal, MAX_PATH);
  const errors = oneStep.map((p, i) => series[i + 1] - p).slice(-56);
  const errMean = mean(errors);
  const sigma = Math.sqrt(mean(errors.map((e) => (e - errMean) ** 2)));

  const horizons = HORIZONS.map((h) => {
    const predicted = path.slice(0, h).reduce((a, b) => a + b, 0);
    const margin = 1.96 * sigma * Math.sqrt(h);
    return { horizon: h, predicted: round2(predicted), lower: round2(Math.max(0, predicted - margin)), upper: round2(predicted + margin) };
  });

  const status: ForecastStatusValue = historyDays < FORECAST_FULL_HISTORY_DAYS ? 'preliminary' : 'ok';
  return {
    status,
    method: chosen.method,
    seasonal: chosen.seasonal,
    historyDays,
    avgDaily,
    holdoutMae: round2(chosen.mae),
    sigma: round2(sigma),
    daily: path.map(round2),
    horizons,
    message:
      status === 'preliminary'
        ? `Preliminary: based on ${historyDays} days of history. Forecasts firm up after ${FORECAST_FULL_HISTORY_DAYS} days.`
        : `Based on ${historyDays} days of recorded dispensing.`,
  };
}

export const METHOD_LABELS: Record<string, string> = {
  moving_average_28: '28-day moving average',
  simple_exponential_smoothing: 'Simple exponential smoothing',
  holt_damped_trend: "Holt's damped trend",
  no_recorded_consumption: 'No recorded consumption',
};

export type ReviewPriority = 'critical' | 'high' | 'medium' | 'low';

/**
 * Compare forecast demand with usable stock to produce a review priority.
 * `usableByHorizon[h]` = usable units that will still be in date at day h.
 */
export function assessSupply(
  result: ForecastResult,
  usableStock: number,
  stockExpiringWithin90: number,
): { shortfall: Record<number, number>; overstockAtRisk: number; priority: ReviewPriority; summary: string } {
  const shortfall: Record<number, number> = {};
  for (const h of result.horizons) shortfall[h.horizon] = round2(Math.max(0, h.predicted - usableStock));
  const d90 = result.horizons.find((h) => h.horizon === 90)?.predicted ?? 0;
  const overstockAtRisk = Math.max(0, Math.round(stockExpiringWithin90 - d90));

  let priority: ReviewPriority = 'low';
  let summary = 'Stock appears adequate for the next 90 days.';
  if (result.status === 'insufficient_data') {
    return { shortfall, overstockAtRisk: 0, priority: 'low', summary: 'Not enough history to assess supply.' };
  }
  if ((shortfall[7] ?? 0) > 0) {
    priority = 'critical';
    summary = 'Predicted demand exceeds usable stock within 7 days.';
  } else if ((shortfall[30] ?? 0) > 0) {
    priority = 'high';
    summary = 'Predicted shortage within 30 days.';
  } else if ((shortfall[90] ?? 0) > 0 || overstockAtRisk > 0) {
    priority = 'medium';
    summary = overstockAtRisk > 0
      ? `About ${overstockAtRisk} units may expire before use — consider redistribution.`
      : 'Predicted shortage within 90 days.';
  }
  return { shortfall, overstockAtRisk, priority, summary };
}
