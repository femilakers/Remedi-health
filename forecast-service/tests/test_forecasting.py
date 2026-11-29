import json
import math
import os
import subprocess

import pytest
from pathlib import Path

from fastapi.testclient import TestClient

from app.forecasting import forecast_demand, weekly_indices
from app.main import app

ROOT = Path(__file__).resolve().parents[2]


def test_insufficient_history():
    r = forecast_demand([5] * 20)
    assert r.status == "insufficient_data"
    assert r.horizons == []


def test_preliminary_and_constant():
    assert forecast_demand([5] * 40).status == "preliminary"
    r = forecast_demand([10] * 120)
    assert r.status == "ok"
    h30 = next(h for h in r.horizons if h.horizon == 30)
    assert abs(h30.predicted - 300) < 1
    assert h30.upper - h30.lower < 1


def test_non_negative_and_path_length():
    r = forecast_demand([max(0, 50 - i) for i in range(100)])
    assert len(r.daily) == 90
    assert min(r.daily) >= 0
    assert all(h.lower >= 0 for h in r.horizons)


def test_weekly_indices():
    idx = weekly_indices([2 if i % 7 == 0 else 12 for i in range(84)])
    assert idx[0] < 0.3 and idx[1] > 1


def test_api_validates_and_forecasts():
    c = TestClient(app)
    assert c.get("/health").json() == {"status": "ok"}
    assert c.post("/forecast", json={"series": [1, -1]}).status_code == 422
    res = c.post("/forecast", json={"series": [10] * 60})
    assert res.status_code == 200
    assert res.json()["status"] == "preliminary"


def test_matches_typescript_engine():
    """The Python service and the in-browser engine must agree on the same input."""
    series = [round(20 + 8 * math.sin(i / 3) + (i % 7 == 0) * -10 + i * 0.05, 2) for i in range(110)]
    tsx = ROOT / "node_modules" / ".bin" / ("tsx.cmd" if os.name == "nt" else "tsx")
    if not tsx.exists():
        pytest.skip("Run `npm install` in the project root to enable the cross-engine check")
    out = subprocess.run(
        [str(tsx), "--tsconfig", "tsconfig.scripts.json", "scripts/forecast-cli.ts"],
        cwd=ROOT, input=json.dumps(series), capture_output=True, text=True, timeout=120, shell=os.name == "nt",
    )
    assert out.returncode == 0, out.stderr
    ts = json.loads(out.stdout)
    py = forecast_demand(series)
    assert ts["method"] == py.method and ts["seasonal"] == py.seasonal and ts["status"] == py.status
    for a, b in zip(ts["horizons"], py.horizons):
        assert abs(a["predicted"] - b.predicted) < 0.05, (a, b)
        assert abs(a["upper"] - b.upper) < 0.05, (a, b)
