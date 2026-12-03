"""
Stockwise — replenishment logic (the ONLY place these numbers are calculated).

Pure functions, no database access, so every page and every test uses exactly the same rules.

Definitions (see the audit document):
- Stock status: coverage = (stock + outstanding PO) / avg weekly sales of the last 4 weeks.
    <= 8 weeks Understocked · > 8–20 Healthy · > 20 Overstocked.
    No sales in 4 weeks: stock > 0 -> Overstocked (stock not moving); stock <= 0 -> not classified.
- Safety stock (thesis policy): 10% x forecast demand of the next 8 weeks.
- Reorder point: forecast demand during the lead time + safety stock.
- Negative stock (book stock below zero): kept as-is in the inventory position, so the deficit is
  re-ordered (same as before); the week-by-week projection starts at 0; valuation counts it as 0.
- Inventory position: physical stock + Confirmed Incoming that arrives within the window being planned. Confirmed = PO with an ETA (expected_date, or order_date + lead time).
  Unconfirmed Incoming (no ETA at all) is never counted, but shown next to the result.
- Recommended order (primary, thesis formula): max(0, forecast over lead time + SS - inventory position).
- Order-up-to (comparison only): max(0, forecast over lead time + review period + SS - inventory position).
- Stockout week: week-by-week projection, PO quantities added only in their ETA week.
- Purchase urgency: slack = stockout week - lead time (weeks).
    <= 0 Critical · <= R High (must be ordered at this review) · <= 2R Medium · > 2R Low.
"""

import math
from datetime import date, timedelta


# ── status ────────────────────────────────────────────────────

def coverage_weeks(stock, outstanding_po, avg_weekly):
    if not avg_weekly or avg_weekly <= 0:
        return None
    return round((stock + outstanding_po) / avg_weekly, 1)


def stock_status(coverage, stock, cfg):
    """Exactly 3 statuses. Returns None when a SKU cannot be classified (no sales and no stock)."""
    if coverage is None:
        return "overstocked" if stock > 0 else None
    if coverage <= cfg["understock_weeks"]:
        return "understocked"
    if coverage <= cfg["overstock_weeks"]:
        return "healthy"
    return "overstocked"


def overstock_qty(available, avg_weekly, cfg):
    """Quantity above the 20-week target. No sales -> everything available is excess."""
    if available <= 0:
        return 0
    if not avg_weekly or avg_weekly <= 0:
        return int(available)
    return int(max(0, round(available - cfg["overstock_weeks"] * avg_weekly)))


# ── forecast trend (relative) ─────────────────────────────────

def relative_trend(actual_recent, forecast):
    """(avg forecast next 8 weeks - avg actual previous 8 weeks) / avg actual previous 8 weeks."""
    a = [x for x in (actual_recent or [])[-8:]]
    f = (forecast or [])[:8]
    if not f:
        return None, "insufficient_baseline"
    fa = sum(f) / len(f)
    if not a or sum(a) == 0:
        return None, ("new_demand" if fa > 0 else "insufficient_baseline")
    aa = sum(a) / len(a)
    pct = round((fa - aa) / aa * 100, 1)
    return pct, ("increasing" if pct > 10 else "decreasing" if pct < -10 else "stable")


# ── incoming PO ───────────────────────────────────────────────

def _to_date(v):
    if v is None or isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def po_eta(po, lead_time_weeks):
    """ETA hierarchy: expected_date -> order_date + lead time -> unknown."""
    exp = _to_date(po.get("expected_date"))
    if exp:
        return exp, "expected"
    od = _to_date(po.get("order_date"))
    if od:
        return od + timedelta(weeks=lead_time_weeks), "estimated"
    return None, "unknown"


def week_index(d, week_starts):
    """0-based forecast week the date falls in. Before the first week -> 0 (due now / overdue).
    After the last week -> None (outside the forecast horizon)."""
    if d is None or not week_starts:
        return None
    if d < week_starts[0]:
        return 0
    for i, ws in enumerate(week_starts):
        if ws <= d < ws + timedelta(days=7):
            return i
    return None


# ── per-SKU plan ──────────────────────────────────────────────

def plan_sku(stock, pos, forecast_qty, forecast_weeks, cfg, lead_time_weeks=None, today=None):
    """
    stock          physical stock (latest snapshot)
    pos            [{'outstanding', 'expected_date', 'order_date', 'id', 'status', 'supplier'}]
    forecast_qty   weekly forecast quantities (12 weeks)
    forecast_weeks ISO week-start strings that go with forecast_qty
    """
    today = today or date.today()
    lt = int(lead_time_weeks or cfg["lead_time_weeks"])
    r_weeks = cfg["review_period_days"] / 7
    fc = [float(x or 0) for x in (forecast_qty or [])]
    horizon = len(fc)
    weeks = [_to_date(w) for w in (forecast_weeks or [])]
    flags = []

    # Incoming PO, split by ETA knowledge
    lines, arrivals = [], [0.0] * horizon
    confirmed_total = unconfirmed_total = 0
    for po in pos or []:
        q = max(0, int(po.get("outstanding") or 0))
        if q <= 0:
            continue
        eta, src = po_eta(po, lt)
        wi = week_index(eta, weeks) if eta else None
        overdue = bool(eta and eta < today)
        lines.append({"id": po.get("id"), "qty": q, "eta": str(eta) if eta else None, "eta_source": src,
                      "eta_week": (wi + 1) if wi is not None else None, "overdue": overdue,
                      "supplier": po.get("supplier"), "status": po.get("status")})
        if src == "unknown":
            unconfirmed_total += q
        else:
            confirmed_total += q
            if wi is not None:
                arrivals[wi] += q

    def arriving_within(n_weeks):
        return sum(arrivals[:min(n_weeks, horizon)])

    on_hand = max(0, int(stock or 0))
    if stock is not None and stock < 0:
        flags.append("negative_stock")

    ss_basis = min(cfg["ss_basis_weeks"], horizon)
    ss = round(cfg["ss_pct"] * sum(fc[:ss_basis]), 1)
    if lt > horizon:
        flags.append("lead_time_beyond_horizon")
    lt_demand = sum(fc[:min(lt, horizon)])
    rop = round(lt_demand + ss, 1)

    book = int(stock or 0)                      # may be negative: the deficit has to be re-ordered
    position = book + arriving_within(lt)
    reco = max(0, round(lt_demand + ss - position))
    reco_if_unconfirmed = max(0, round(lt_demand + ss - position - unconfirmed_total))

    prot = lt + int(math.ceil(r_weeks))
    if prot > horizon:
        flags.append("protection_beyond_horizon")
    prot_demand = sum(fc[:min(prot, horizon)])
    reco_out = max(0, round(prot_demand + ss - (book + arriving_within(prot))))

    # Week-by-week projection (conservative: unconfirmed PO never arrives)
    proj, level, stockout = [], float(on_hand), None
    for i in range(horizon):
        opening = level
        level = opening + arrivals[i] - fc[i]
        closing = max(0.0, level)
        proj.append({"week": i + 1, "week_start": forecast_weeks[i] if i < len(forecast_weeks) else None,
                     "opening": round(opening, 1), "demand": round(fc[i], 1),
                     "incoming": round(arrivals[i], 1), "closing": round(closing, 1),
                     "shortage": round(max(0.0, -level), 1)})
        if stockout is None and fc[i] > 0 and level <= 0:
            stockout = i + 1
        level = closing  # unmet demand is lost, it is not carried as negative stock

    # Optimistic: unconfirmed PO already on hand
    lvl, stockout_opt = float(on_hand + unconfirmed_total), None
    for i in range(horizon):
        lvl = lvl + arrivals[i] - fc[i]
        if stockout_opt is None and fc[i] > 0 and lvl <= 0:
            stockout_opt = i + 1
        lvl = max(0.0, lvl)

    urgency, slack = urgency_for(stockout, lt, r_weeks)

    # "Order by" date: the order must be placed lead-time weeks before the week stock runs out,
    # otherwise it arrives after the stockout. No stockout in the horizon -> earliest date it could matter.
    order_by = None
    if weeks and all(weeks):
        anchor = weeks[stockout - 1] if stockout else weeks[-1] + timedelta(days=7)
        order_by = anchor - timedelta(weeks=lt)

    return {
        "lead_time_weeks": lt, "review_period_weeks": round(r_weeks, 2),
        "safety_stock": ss, "lt_demand": round(lt_demand, 1), "rop": rop,
        "on_hand": on_hand, "confirmed_incoming": confirmed_total, "unconfirmed_incoming": unconfirmed_total,
        "inventory_position": round(position, 1),
        "below_rop": position < rop,
        "reco_qty": reco, "reco_if_unconfirmed_arrives": reco_if_unconfirmed,
        "reco_order_up_to": reco_out, "protection_weeks": prot,
        "stockout_week": stockout, "stockout_week_if_unconfirmed_arrives": stockout_opt,
        "slack_weeks": slack, "urgency": urgency,
        "stockout_date": str(weeks[stockout - 1]) if (stockout and weeks and weeks[stockout - 1]) else None,
        "order_by": str(order_by) if order_by else None,
        "order_by_days": (order_by - today).days if order_by else None,
        "order_by_is_estimate": stockout is None,
        "needs_po_check": unconfirmed_total > 0,
        "po_lines": lines, "projection": proj, "flags": flags,
    }


def urgency_for(stockout_week, lead_time_weeks, review_weeks):
    if stockout_week is None:
        return "low", None
    slack = stockout_week - lead_time_weeks
    if slack <= 0:
        return "critical", slack
    if slack <= review_weeks:
        return "high", slack
    if slack <= 2 * review_weeks:
        return "medium", slack
    return "low", slack


URGENCY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3, None: 4}


# ── safety-stock comparison (simulation only, never used in the recommendation) ──

def statistical_safety_stock(weekly_history, lead_time_weeks, z=1.65):
    """z x sigma_d x sqrt(L), sigma_d = std dev of weekly demand (last 26 weeks)."""
    h = [float(x) for x in (weekly_history or [])][-26:]
    if len(h) < 8:
        return None
    m = sum(h) / len(h)
    sd = math.sqrt(sum((x - m) ** 2 for x in h) / (len(h) - 1))
    return round(z * sd * math.sqrt(lead_time_weeks), 1)

# ── warnings (revisi uji program) ─────────────────────────────
# Flags SKUs that need a purchasing decision and could otherwise be missed. Every rule reuses a number the
# system already has (lead time, the forecast scope filters, the order-by date, the PO ETA); there is no new
# threshold. A SKU without demand gets no warning: an inactive SKU outside the best-seller scope is never
# flagged, and a best seller that stopped selling while it still has stock is only an info (low) item.

WARNING_LEVELS = ("critical", "high", "medium", "low")

WARNING_TYPES = {
    "order_by_passed": "Order-by date passed",
    "out_of_stock_demand": "Out of stock with demand",
    "dropped_out_of_stock": "Best seller dropped from forecast, out of stock",
    "forecast_zero": "Forecast drops to 0 while still selling",
    "forecast_check": "Check forecast before ordering",
    "po_attention": "Open PO late or without ETA",
    "dropped_with_stock": "Best seller stopped selling, stock available",
}

_DROP_REASON = {
    "no_sale_8w": "no sale in the last 8 weeks",
    "few_sales_12w": "sold in fewer than 3 of the last 12 weeks",
    "too_few_weeks": "less than 4 weeks of sales history",
    "no_sales": "no sales in the analysed period",
    "forecast_fail": "Holt's DES could not be fitted",
}


def _w(type_, level, text):
    return {"type": type_, "label": WARNING_TYPES[type_], "level": level, "text": text}


FORECAST_CHECK_WMAPE = 50     # test error % above which the warning text mentions it (Lewis: >50% inaccurate)
FORECAST_CHECK_RATIO = 1.5    # forecast avg/week vs average of the last 4 weeks


def _num(v, d=1):
    """Indonesian number for warning texts: 1234.5 -> '1.234,5', 141.0 -> '141'."""
    if v is None:
        return "--"
    v = round(float(v), d)
    s = f"{v:,.{d}f}" if v != int(v) else f"{int(v):,}"
    return s.replace(",", "\x00").replace(".", ",").replace("\x00", ".")


def _dmon(iso):
    """'2026-09-14' -> '14 Sep 2026', the date format used in the tables."""
    s = str(iso or "")[:10]
    if len(s) != 10:
        return s
    mon = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()[int(s[5:7]) - 1]
    return f"{int(s[8:10])} {mon} {s[:4]}"


def _dmy(iso):
    """'2026-08-10' -> '10-08-2026' for warning texts."""
    s = str(iso or "")[:10]
    return f"{s[8:10]}-{s[5:7]}-{s[:4]}" if len(s) == 10 else s


def sku_warnings(row, cfg, forecast_qty=None, po_lines=None, excluded=None):
    """row = one build_inventory row. Returns a list of warnings, most urgent first."""
    lt = int(cfg["lead_time_weeks"])
    stock = row.get("current_stock") or 0
    open_po = row.get("ongoing_po") or 0
    out = []

    if excluded:
        sc = excluded.get("scope") or {}
        why = _DROP_REASON.get(excluded.get("reason"), excluded.get("reason") or "no forecast")
        best = f"Best seller (rank {sc['rank']})" if sc.get("rank") else "Best seller"
        last = excluded.get("last_sale_week")
        base = f"{best}, no forecast: {why}" + (f", last sale week of {_dmon(last)}" if last else "") + "."
        # Stock that would not even last one week at the SKU's own usual sales rate cannot explain weeks
        # without any sale, so it counts as out of stock (e.g. 1 unit left of a SKU that sold 300/week).
        usual = excluded.get("avg_weekly_when_selling")
        practically_out = stock <= 0 or (usual is not None and usual > 0 and stock < usual)
        if practically_out:
            left = (f" Only {_num(stock)} unit{'s' if stock != 1 else ''} left (usually ~{_num(usual)}/week)." if stock > 0
                    else f" Stock {stock}.")
            po_txt = f" Open PO: {_num(open_po)} units." if open_po > 0 else " No open PO."
            out.append(_w("dropped_out_of_stock", "medium" if open_po > 0 else "high",
                          base + left + " Likely a stockout, not lost demand: decide manually." + po_txt))
        else:
            out.append(_w("dropped_with_stock", "low",
                          base + f" {_num(stock)} units in stock: demand seems to have stopped, no order needed."))
        return out

    if not row.get("forecasted"):
        return out
    reco = row.get("reco_po") or 0
    d = row.get("order_by_days")
    if reco > 0 and d is not None and d < 0 and not row.get("order_by_is_estimate"):
        out.append(_w("order_by_passed", "critical",
                      f"Order now: it was due {_dmon(row.get('order_by'))}; "
                      f"{_num(reco)} units still needed. Stock runs out before a new order can arrive."))
    fc = row.get("fc_avg_weekly") or 0
    if stock <= 0 and (row.get("confirmed_incoming") or 0) == 0 and fc > 0:
        out.append(_w("out_of_stock_demand", "high",
                      f"Out of stock; forecast {_num(fc)}/week; no PO arriving within the {lt}-week lead time."))
    q = [float(x or 0) for x in (forecast_qty or [])][:lt]
    if row.get("status") == "understocked" and reco == 0 and q and any(v == 0 for v in q) \
            and (row.get("avg_l4w") or 0) > 0:
        wk = next(i for i, v in enumerate(q) if v == 0) + 1
        out.append(_w("forecast_zero", "medium",
                      f"Recommendation is 0 because the forecast reaches 0 in week {wk}, "
                      f"yet it still sells {_num(row.get('avg_l4w'))}/week. Check before skipping."))
    # Display-only sanity check: the order still comes from the forecast, the user is asked to check it when the
    # forecast runs far above recent sales (e.g. after a short spike). A large test error is added as context only:
    # on its own it would flag most SKUs (lumpy weekly sales), so it does not trigger the warning.
    l4w = row.get("avg_l4w") or 0
    hw = row.get("holdout_wmape")
    unreliable = hw is not None and hw > FORECAST_CHECK_WMAPE
    above = l4w > 0 and fc > FORECAST_CHECK_RATIO * l4w
    if reco > 0 and above:
        parts = []
        if above:
            parts.append(f"forecast {_num(fc)}/week is {_num(fc / l4w)}× recent sales ({_num(l4w)}/week)")
        if unreliable:
            parts.append(f"it missed the last 8 weeks by {_num(hw)}%")
        txt = "; ".join(parts)
        out.append(_w("forecast_check", "medium",
                      txt[0].upper() + txt[1:] + f". Check before ordering {_num(reco)} units."))
    late = [l for l in (po_lines or []) if l.get("overdue")]
    no_eta = row.get("unconfirmed_incoming") or 0
    if late or no_eta:
        parts = []
        if late:
            n = sum(l["qty"] for l in late)
            est = any(l.get("eta_source") == "estimated" for l in late)
            parts.append(f"{len(late)} PO line(s), {_num(n)} units, past {'estimated ' if est else ''}ETA")
        if no_eta:
            parts.append(f"{_num(no_eta)} units on PO without ETA (not counted)")
        out.append(_w("po_attention", "medium", "; ".join(parts) + ". Confirm with the supplier."))
    out.sort(key=lambda x: WARNING_LEVELS.index(x["level"]))
    return out


def warnings_summary(rows):
    """Counts for Overview: SKUs with a warning, per top level, per type."""
    lv = {k: 0 for k in WARNING_LEVELS}
    ty = {k: 0 for k in WARNING_TYPES}
    n = 0
    for r in rows:
        ws = r.get("warnings") or []
        if not ws:
            continue
        n += 1
        lv[ws[0]["level"]] += 1
        for t in {w["type"] for w in ws}:
            ty[t] += 1
    return {"skus": n, "by_level": lv, "by_type": ty, "labels": WARNING_TYPES}


# ── demand summary for the Replenishment drawer (revisi uji program) ──
def _pct(a, b):
    return round((a - b) / b * 100, 1) if b else None


def demand_summary(weekly, last_week, monthly, last_sale, fc):
    """Why the quantity makes sense from the sales side, in numbers the buyer can check:
    last 4 complete weeks vs the 4 before, the last complete months, and what Holt's DES expects next.
    weekly = {week_monday: units}; monthly = [(month_first_day, units, revenue)]; fc = forecast row."""
    from datetime import timedelta, date as _d
    if last_week is None:
        return None
    w8 = [last_week - timedelta(weeks=i) for i in range(7, -1, -1)]
    q = [int(weekly.get(w, 0)) for w in w8]
    l4, p4 = sum(q[4:]), sum(q[:4])
    nxt = lambda m: _d(m.year + (m.month == 12), m.month % 12 + 1, 1)
    months = [{"month": str(m), "units": int(u or 0), "revenue": round(float(r or 0)),
               "partial": bool(last_sale and last_sale < nxt(m) - timedelta(days=1))} for m, u, r in monthly]
    full = [m for m in months if not m["partial"]]
    fc_avg = fc.get("fc_avg_8w") if fc else None
    return {
        "weeks": [str(w) for w in w8], "weekly_units": q,
        "last4": l4, "prev4": p4, "last4_change_pct": _pct(l4, p4),
        "months": months[-3:],
        "month_change_pct": _pct(full[-1]["units"], full[-2]["units"]) if len(full) >= 2 else None,
        "forecast_avg_week": fc_avg, "actual_avg_week": round(l4 / 4, 1),
        "forecast_vs_actual_pct": _pct(fc_avg, l4 / 4) if fc_avg is not None else None,
        "trend_per_week": fc.get("trend") if fc else None,
        "trend_direction": fc.get("trend_direction") if fc else None,
        "forecast_next8": [round(float(x), 1) for x in ((fc or {}).get("forecast_data", {}).get("quantities") or [])[:8]],
    }
