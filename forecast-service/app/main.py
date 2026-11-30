"""ReMedi Health forecasting service (FastAPI).

The service is stateless: it receives an anonymous daily consumption series (numbers only — no
facility, medicine or patient identifiers) and returns a forecast. It never touches the database,
so it needs no Supabase credentials.
"""
from __future__ import annotations

import os
from dataclasses import asdict
from typing import List

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

from .forecasting import forecast_demand

app = FastAPI(title="ReMedi Health Forecasting Service", version="0.1.0")

origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["POST", "GET"], allow_headers=["Content-Type"])


class ForecastRequest(BaseModel):
    series: List[float] = Field(..., description="Units dispensed per day, oldest first, including zeros", max_length=730)

    @field_validator("series")
    @classmethod
    def non_negative(cls, v: List[float]) -> List[float]:
        if any(x < 0 or x != x for x in v):
            raise ValueError("series values must be non-negative numbers")
        return v


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.post("/forecast")
def forecast(req: ForecastRequest) -> dict:
    return asdict(forecast_demand(req.series))
