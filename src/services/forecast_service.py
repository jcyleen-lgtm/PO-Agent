"""Forecast orchestration: run + save, cached reads (full and light), headline numbers, forecast endpoints."""

import json
import traceback

from fastapi import HTTPException

from forecast import run_forecast, save_forecast_to_db
from src.core.logging import get_logger
from src.core.database import get_engine
from src.core.state import forecast_cache
from src.repositories import app_state, forecast as forecast_repo
from src.repositories.forecast import load_forecast_from_db
import replenishment as rp


log = get_logger("forecast")


def _db_stamp(engine):
    """Latest calculated_at in forecast_results (ISO string), or None if unreadable / empty."""
    try:
        with engine.connect() as conn:
            calc = forecast_repo.max_calculated_at(conn)
        return calc.isoformat() if calc else None
    except Exception:
        return None


def _sync_cache(engine):
    """Vercel runs several instances, each with its own memory cache. A refresh on one instance
    cannot clear the others, so before every cached read compare the cache with the newest
    forecast in the database (one tiny query) and drop it when the database is newer."""
    stamp = _db_stamp(engine)
    if stamp is None:
        return
    if forecast_cache.get("stamp") != stamp:
        forecast_cache.clear()
        forecast_cache["stamp"] = stamp
        forecast_cache["light_calc_at"] = stamp


def _after_save(engine, result):
    """Cache the fresh result on this instance and tag it with the new database stamp."""
    forecast_cache.clear()
    forecast_cache["latest"] = result
    stamp = _db_stamp(engine)
    if stamp:
        forecast_cache["stamp"] = stamp
        forecast_cache["light_calc_at"] = stamp


def _refresh_locked(engine):
    """Run + save the forecast while holding the shared refresh lock (one refresh at a time across all
    instances). The forecast itself (run_forecast / save_forecast_to_db) is unchanged.
    Returns the run result; raises RuntimeError('running') when another refresh holds the lock."""
    if not app_state.try_lock(engine):
        raise RuntimeError("running")
    error = None
    try:
        result = run_forecast(engine, forecast_periods=12)
        if "error" in result:
            error = result["error"]
            return result
        result["_saved"] = save_forecast_to_db(engine, result)
        _after_save(engine, result)
        # best sellers without a forecast (and why), for the warnings on Replenishment / Overview
        app_state.put(engine, "forecast:excluded", json.dumps(result.get("excluded", [])))
        return result
    except Exception as e:
        error = f"{type(e).__name__}: {e}"
        raise
    finally:
        app_state.release(engine, error)


def _run_auto_forecast(engine):
    """Internal: run forecast + save to DB + cache after a sales import. Skipped (not queued) when a
    refresh is already running; a failure is recorded so the Data page shows 'Refresh failed'."""
    try:
        result = _refresh_locked(engine)
        if "error" not in result:
            log.info(f"{result['summary']['total_skus_forecasted']} SKUs forecasted, saved={result['_saved']}")
            return "done"
        log.warning(f"skipped: {result['error']}")
        return "failed"
    except RuntimeError as e:
        if str(e) != "running":
            raise
        log.warning("skipped: another forecast refresh is running")
        return "skipped_running"
    except Exception as e:
        log.warning(f"error: {e}")
        traceback.print_exc()
        return "failed"


def get_forecast_light(engine):
    """Only the forecast fields the dashboard tables need (no full actual/fitted history).
    ~10x smaller than the full forecast, so it is cheap to load on a fresh Vercel instance.
    Also carries the relative trend and the holdout WMAPE so every page reads the same values."""
    def slim(r, actual8, holdout, ptype, method="holt", method_reason=None, scope=None):
        q = r["forecast_data"].get("quantities", [])
        tp, tc = rp.relative_trend(actual8, q)
        h = holdout or {}
        ha, hf = h.get("holdout_actual") or [], h.get("holdout_forecast") or []
        return {
            # same rounding as the "Forecast/Wk" column (avg of next 8 forecast weeks)
            "fc_avg_8w": round(sum(q[:8]) / min(len(q), 8), 1) if q else 0,
            "sku": r["sku"], "product_name": r.get("product_name", r["sku"]),
            "product_type": ptype or "import",
            "mape": r["mape"], "trend": r.get("trend", 0),
            "trend_direction": r.get("trend_direction", "stable"),   # legacy (beta-based), kept for comparison
            "trend_pct": tp, "trend_class": tc,
            "actual_8w": [round(float(x), 1) for x in (actual8 or [])[-8:]],
            "holdout_wmape": h.get("wmape"), "holdout_reason": h.get("reason") if h else "not_computed",
            "holdout_abs_err": round(sum(abs(a - f) for a, f in zip(ha, hf)), 1) if h.get("wmape") is not None else None,
            "holdout_actual_sum": round(sum(ha), 1) if h.get("wmape") is not None else None,
            "avg_weekly_demand": r.get("avg_weekly_demand", 0),
            "forecast_data": {"weeks": r["forecast_data"].get("weeks", []),
                              "quantities": q},
            "method": method or "holt", "method_reason": method_reason,
            "scope": scope or {"source": "pareto", "pareto": True, "hero": False},
        }
    _sync_cache(engine)
    if "light" in forecast_cache:
        return forecast_cache["light"]
    with engine.connect() as conn:
        rows = forecast_repo.light_rows(conn)
    light = []
    for sku, name, mape, fc, trend, tdir, avg, actual, holdout, ptype, method, mreason, scope in rows:
        scope = scope if isinstance(scope, dict) or scope is None else json.loads(scope)
        fc = fc if isinstance(fc, dict) else json.loads(fc or "{}")
        actual = actual if isinstance(actual, list) else json.loads(actual or "[]")
        holdout = holdout if isinstance(holdout, dict) or holdout is None else json.loads(holdout)
        light.append(slim({
            "sku": sku, "product_name": name,
            "mape": float(mape) if mape is not None else 999,
            "trend": float(trend) if trend is not None else 0,
            "trend_direction": tdir or "stable",
            "avg_weekly_demand": float(avg) if avg is not None else 0,
            "forecast_data": fc or {"weeks": [], "quantities": []},
        }, actual[-8:], holdout, ptype, method, mreason, scope))
    if light:
        forecast_cache["light"] = light
    return light


def _horizon(light):
    """First and last forecast week (Monday) across SKUs, from the latest sales week onward."""
    weeks = [r["forecast_data"]["weeks"] for r in light if r.get("forecast_data", {}).get("weeks")]
    if not weeks:
        return {"horizon_start": None, "horizon_end": None, "horizon_weeks": 0}
    start = max(w[0] for w in weeks)
    run = max((w for w in weeks if w[0] == start), key=len)
    return {"horizon_start": start, "horizon_end": run[-1], "horizon_weeks": len(run)}


def forecast_summary_fast(engine, product_type="all"):
    """Headline forecast numbers for the Overview, from the light forecast (one cached query)."""
    light = get_forecast_light(engine)
    if product_type in ("import", "food"):
        light = [r for r in light if r["product_type"] == product_type]
    if not light:
        return None
    holt = [r for r in light if r.get("method", "holt") == "holt"]
    mapes = [r["mape"] for r in holt if r["mape"] < 999]
    ev = [r for r in holt if r["holdout_wmape"] is not None]
    act = sum(r["holdout_actual_sum"] for r in ev)
    calc = forecast_cache.get("light_calc_at")
    if calc is None:
        try:
            with engine.connect() as conn:
                calc = forecast_repo.max_calculated_at(conn)
            calc = calc.isoformat() if calc else None
            forecast_cache["light_calc_at"] = calc
        except Exception:
            calc = None
    return {
        "total_forecasted": len(light),
        "avg_mape": round(sum(mapes) / len(mapes), 2) if mapes else 0,
        "mape_basis": "in_sample",
        "holdout_wmape": round(sum(r["holdout_abs_err"] for r in ev) / act * 100, 2) if act else None,
        "holdout_evaluated": len(ev), "holdout_not_evaluated": len(holt) - len(ev),
        "holt_skus": len(holt), "naive_skus": len(light) - len(holt),
        "hero_skus": sum(1 for r in light if (r.get("scope") or {}).get("hero")),
        "forecast_demand_8w": round(sum(sum(r["forecast_data"]["quantities"][:8]) for r in light)),
        "trending_up": len([r for r in light if r["trend_class"] == "increasing"]),
        "trending_down": len([r for r in light if r["trend_class"] == "decreasing"]),
        "trend_basis": "relative_8w_10pct",
        "calculated_at": calc,
        # forecast period: weeks (Monday starts) after the latest week of sales data
        **_horizon(light),
    }


def get_latest_forecast(engine, compute_if_missing=True):
    """Forecast lookup order: memory cache → forecast_results table → full recompute (slow).
    On Vercel every new instance starts with an empty cache, so the table read avoids
    re-running the grid search on almost every page load."""
    _sync_cache(engine)
    if "latest" in forecast_cache:
        return forecast_cache["latest"]
    try:
        data = load_forecast_from_db(engine)
    except Exception as e:
        log.warning(f"could not read saved results: {e}")
        data = None
    if data:
        forecast_cache["latest"] = data
        return data
    if not compute_if_missing:
        return None
    data = run_forecast(engine, forecast_periods=12)
    if "error" not in data:
        try:
            save_forecast_to_db(engine, data)
        except Exception as e:
            log.warning(f"could not save results: {e}")
        forecast_cache["latest"] = data
    return data


async def forecast_run():
    """On-demand forecast refresh. Also called automatically after ETL."""
    engine = get_engine()
    try:
        result = _refresh_locked(engine)
    except RuntimeError as e:
        if str(e) != "running":
            raise
        raise HTTPException(409, detail={
            "code": "refresh_running", "message": "A forecast refresh is already running.",
            "fix": "Wait until it finishes; the status on the Data page updates by itself."})
    if "error" in result:
        raise HTTPException(400, detail={"code": "refresh_failed", "message": result["error"],
                                         "fix": "Upload sales data first, then refresh again."})
    return {"status": "success", "summary": result["summary"], "saved_to_db": result["_saved"],
            "refreshed_at": _db_stamp(engine)}


def get_excluded(engine):
    """Best-seller SKUs the last refresh could not forecast: list, or None when no refresh has recorded
    them yet (forecasts saved before this feature)."""
    try:
        with engine.begin() as conn:
            at, note = app_state.get(conn, "forecast:excluded")
        return json.loads(note) if note else None
    except Exception:
        return None


LABELS = {"sales": "Sales Data", "food": "Food SKU List", "master": "Master SKU", "stock": "Stock Snapshot",
          "po": "Purchase Orders"}


async def forecast_status():
    """Data page: is the forecast in line with the uploaded data?
    state: running | failed | never | outdated | up_to_date.
    'outdated' = Sales / Food list / Master SKU uploaded after the last saved forecast."""
    engine = get_engine()
    with engine.begin() as conn:
        st = app_state.read_all(conn)
        last = forecast_repo.max_calculated_at(conn)
        n = forecast_repo.count_rows(conn)
    iso = lambda d: d.isoformat() if d else None
    uploads = {k.split(":", 1)[1]: v for k, v in st.items() if k.startswith("upload:") and v["at"]}
    changed = sorted(([k, v["at"]] for k, v in uploads.items()
                      if k in app_state.FORECAST_INPUTS and (last is None or v["at"] > last)),
                     key=lambda x: x[1])
    run, fail = st.get("forecast:running"), st.get("forecast:failed")
    failed = bool(fail and fail["at"] and (last is None or fail["at"] > last))
    if run and run["live"]:
        state = "running"
    elif failed:
        state = "failed"
    elif not n:
        state = "never"
    elif changed:
        state = "outdated"
    else:
        state = "up_to_date"
    return {
        "state": state, "last_refresh": iso(last), "forecast_skus": n,
        "running_since": iso(run["at"]) if run and run["live"] else None,
        "failed_at": iso(fail["at"]) if failed else None, "error": fail["note"] if failed else None,
        "changed_since": [{"kind": k, "label": LABELS.get(k, k), "at": iso(a)} for k, a in changed],
        "uploads": {k: {"label": LABELS.get(k, k), "at": iso(v["at"]), "note": v["note"]} for k, v in uploads.items()},
        "inputs": list(app_state.FORECAST_INPUTS),
    }


async def forecast_results(limit: int = 200, sort: str = "volume", fields: str = "full"):
    """fields=light returns only what the dashboard tables need (~10x smaller payload)."""
    engine = get_engine()
    if fields == "light":
        results = get_forecast_light(engine)
        if not results:  # nothing saved yet -> compute once (slow path)
            results = get_forecast_light(engine) if get_latest_forecast(engine).get("results") else []
        data = {"summary": forecast_summary_fast(engine) or {}}
    else:
        data = get_latest_forecast(engine)
        results = data.get("results", [])
    if sort == "mape":
        results = sorted(results, key=lambda x: x["mape"])
    elif sort == "trend":
        results = sorted(results, key=lambda x: abs(x["trend"]), reverse=True)
    return {"summary": data.get("summary", {}), "results": results[:limit], "total": len(results)}


async def forecast_sku(sku: str):
    engine = get_engine()
    match = None
    _sync_cache(engine)
    if "latest" in forecast_cache:
        match = next((r for r in forecast_cache["latest"].get("results", []) if r["sku"] == sku), None)
    else:
        # Read just this SKU's saved forecast instead of loading every SKU.
        try:
            one = load_forecast_from_db(engine, sku=sku)
            match = one["results"][0] if one else None
        except Exception as e:
            log.warning(f"DB read failed: {e}")
        if match is None and not forecast_cache.get("light"):
            results = get_latest_forecast(engine).get("results", [])
            match = next((r for r in results if r["sku"] == sku), None)
    if not match:
        raise HTTPException(404, f"SKU {sku} tidak ditemukan")
    return match
