"""FastAPI wrapper around forecaster.forecast().

Run:  uv run uvicorn server:app --host 0.0.0.0 --port 8008
"""
from __future__ import annotations

import hmac
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.concurrency import run_in_threadpool

import forecaster

log = logging.getLogger("kronos-service")
API_KEY = os.environ.get("KRONOS_API_KEY", "").strip()
PRELOAD = os.environ.get("KRONOS_PRELOAD", "1").strip() not in ("0", "false", "no")

FORECAST_FIELDS = ("timeframe_minutes", "pred_len", "samples", "target_pct", "stop_pct",
                   "fee_pct", "temperature", "top_p")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if PRELOAD:
        await run_in_threadpool(forecaster.load_model)
    yield


app = FastAPI(title="kronos-service", version="0.1.0", lifespan=lifespan)


def _err(status: int, msg: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"ok": False, "error": msg})


@app.exception_handler(StarletteHTTPException)
async def _http_exc(_req: Request, exc: StarletteHTTPException):
    return _err(exc.status_code, str(exc.detail))


@app.exception_handler(RequestValidationError)
async def _validation_exc(_req: Request, exc: RequestValidationError):
    return _err(400, f"invalid request: {exc.errors()[:3]}")


@app.exception_handler(Exception)
async def _unhandled(_req: Request, exc: Exception):
    log.exception("unhandled error")
    return _err(500, f"internal error: {type(exc).__name__}: {exc}")


@app.get("/health")
def health():
    return {"ok": True, **forecaster.info()}


@app.post("/forecast")
async def forecast(request: Request):
    if API_KEY:
        given = request.headers.get("x-kronos-key", "")
        if not hmac.compare_digest(given.encode(), API_KEY.encode()):
            return _err(401, "unauthorized")
    try:
        body = await request.json()
    except Exception:
        return _err(400, "body must be valid JSON")
    if not isinstance(body, dict):
        return _err(400, "body must be a JSON object")
    if "candles" not in body:
        return _err(400, "candles is required")
    kwargs = {k: body[k] for k in FORECAST_FIELDS if k in body and body[k] is not None}
    try:
        return await run_in_threadpool(forecaster.forecast, body["candles"], **kwargs)
    except ValueError as exc:
        return _err(400, str(exc))
