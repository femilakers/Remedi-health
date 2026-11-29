"""Pharmaceutical demand forecasting — Python implementation.

Mirrors src/domain/forecasting.ts exactly (same methods, holdout selection, interval and
thresholds) so the browser engine and this service give the same answers. Pure Python, no
heavy numeric dependencies, so it runs on any free hosting tier.

Methods (statistical, not machine-learned):
  * 28-day moving average
  * simple exponential smoothing (alpha by one-step-ahead SSE)
  * Holt's damped linear trend (alpha, beta by one-step-ahead SSE; phi = 0.9)
With >= 84 days of history each is also tried on day-of-week adjusted data.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, List, Optional, Tuple

FORECAST_MIN_HISTORY_DAYS = 28
FORECAST_FULL_HISTORY_DAYS = 84
HOLDOUT = 14
HORIZONS = (7, 30, 90)
MAX_PATH = 90


def _mean(xs: List[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _round2(x: float) -> float:
    # Match JavaScript Math.round(x * 100) / 100 (round half up)
    return math.floor(x * 100 + 0.5) / 100


def _frange(start: float, stop: float, step: float):
    x = start
    while x <= stop:
        yield x
        x += step


@dataclass
class Fit:
    one_step: List[float]
    forecast: Callable[[int], List[float]]


def moving_average(series: List[float], window: int = 28) -> Fit:
    one_step = [_mean(series[max(0, t - window):t]) for t in range(1, len(series))]
    level = _mean(series[-window:])
    return Fit(one_step, lambda h: [level] * h)


def _ses_run(series: List[float], alpha: float) -> Tuple[List[float], float]:
    level = series[0]
    one_step = []
    for t in range(1, len(series)):
        one_step.append(level)
        level = alpha * series[t] + (1 - alpha) * level
    return one_step, level


def ses(series: List[float]) -> Fit:
    best_alpha, best_sse = 0.3, math.inf
    for a in _frange(0.05, 0.951, 0.05):
        one_step, _ = _ses_run(series, a)
        sse = sum((series[i + 1] - p) ** 2 for i, p in enumerate(one_step))
        if sse < best_sse:
            best_alpha, best_sse = a, sse
    one_step, level = _ses_run(series, best_alpha)
    return Fit(one_step, lambda h: [max(0.0, level)] * h)


def _holt_run(series: List[float], alpha: float, beta: float, phi: float):
    level = series[0]
    trend = series[1] - series[0] if len(series) > 1 else 0.0
    one_step = []
    for t in range(1, len(series)):
        one_step.append(level + phi * trend)
        prev = level
        level = alpha * series[t] + (1 - alpha) * (level + phi * trend)
        trend = beta * (level - prev) + (1 - beta) * phi * trend
    return one_step, level, trend


def holt(series: List[float], phi: float = 0.9) -> Fit:
    best = (0.3, 0.1, math.inf)
    for a in _frange(0.05, 0.951, 0.1):
        for b in _frange(0.05, 0.551, 0.1):
            one_step, _, _ = _holt_run(series, a, b, phi)
            sse = sum((series[i + 1] - p) ** 2 for i, p in enumerate(one_step))
            if sse < best[2]:
                best = (a, b, sse)
    one_step, level, trend = _holt_run(series, best[0], best[1], phi)

    def fc(h: int) -> List[float]:
        out, damp = [], 0.0
        for i in range(1, h + 1):
            damp += phi ** i
            out.append(max(0.0, level + damp * trend))
        return out

    return Fit(one_step, fc)


def weekly_indices(series: List[float]) -> List[float]:
    overall = _mean(series)
    if overall <= 0:
        return [1.0] * 7
    sums, counts = [0.0] * 7, [0] * 7
    for i, v in enumerate(series):
        sums[i % 7] += v
        counts[i % 7] += 1
    return [((sums[i] / counts[i] / overall) if counts[i] else 1.0) or 1.0 for i in range(7)]


BUILDERS: List[Tuple[str, Callable[[List[float]], Fit]]] = [
    ("moving_average_28", moving_average),
    ("simple_exponential_smoothing", ses),
    ("holt_damped_trend", holt),
]


def _forecast_with(series: List[float], build, seasonal: bool, h: int):
    if not seasonal:
        fit = build(series)
        return fit.forecast(h), fit.one_step
    idx = weekly_indices(series)
    adjusted = [v / (idx[i % 7] or 1) for i, v in enumerate(series)]
    fit = build(adjusted)
    n = len(series)
    path = [max(0.0, v * idx[(n + k) % 7]) for k, v in enumerate(fit.forecast(h))]
    one_step = [v * idx[(i + 1) % 7] for i, v in enumerate(fit.one_step)]
    return path, one_step


@dataclass
class Horizon:
    horizon: int
    predicted: float
    lower: float
    upper: float


@dataclass
class ForecastResult:
    status: str
    method: Optional[str]
    seasonal: bool
    historyDays: int
    avgDaily: float
    holdoutMae: Optional[float]
    sigma: Optional[float]
    daily: List[float] = field(default_factory=list)
    horizons: List[Horizon] = field(default_factory=list)
    message: str = ""


def forecast_demand(series: List[float]) -> ForecastResult:
    series = [float(max(0.0, v)) for v in series]
    history = len(series)
    avg = _round2(_mean(series[-28:]))

    if history < FORECAST_MIN_HISTORY_DAYS:
        return ForecastResult(
            "insufficient_data", None, False, history, avg, None, None,
            message=f"Forecast unavailable: {history} days of consumption history recorded; at least {FORECAST_MIN_HISTORY_DAYS} are needed.",
        )
    if all(v == 0 for v in series):
        return ForecastResult(
            "preliminary", "no_recorded_consumption", False, history, 0.0, 0.0, 0.0, [0.0] * MAX_PATH,
            [Horizon(h, 0.0, 0.0, 0.0) for h in HORIZONS],
            "No dispensing recorded in the history window, so predicted demand is zero. Confirm that dispensing is being recorded.",
        )

    train, test = series[:-HOLDOUT], series[-HOLDOUT:]
    allow_seasonal = history >= FORECAST_FULL_HISTORY_DAYS
    best = None
    for method, build in BUILDERS:
        for seasonal in ((False, True) if allow_seasonal else (False,)):
            path, _ = _forecast_with(train, build, seasonal, HOLDOUT)
            mae = _mean([abs(v - path[i]) for i, v in enumerate(test)])
            if best is None or mae < best[2] - 1e-9:
                best = (method, seasonal, mae, build)

    method, seasonal, mae, build = best
    path, one_step = _forecast_with(series, build, seasonal, MAX_PATH)
    errors = [series[i + 1] - p for i, p in enumerate(one_step)][-56:]
    em = _mean(errors)
    sigma = math.sqrt(_mean([(e - em) ** 2 for e in errors]))

    horizons = []
    for h in HORIZONS:
        predicted = sum(path[:h])
        margin = 1.96 * sigma * math.sqrt(h)
        horizons.append(Horizon(h, _round2(predicted), _round2(max(0.0, predicted - margin)), _round2(predicted + margin)))

    status = "preliminary" if history < FORECAST_FULL_HISTORY_DAYS else "ok"
    message = (
        f"Preliminary: based on {history} days of history. Forecasts firm up after {FORECAST_FULL_HISTORY_DAYS} days."
        if status == "preliminary" else f"Based on {history} days of recorded dispensing."
    )
    return ForecastResult(status, method, seasonal, history, avg, _round2(mae), _round2(sigma),
                          [_round2(v) for v in path], horizons, message)
