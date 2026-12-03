"""Unit: replenishment.sku_warnings — each rule, and no warning without demand (revisi uji program)."""

import replenishment as rp

CFG = {"lead_time_weeks": 8}


def row(**k):
    base = {"forecasted": True, "current_stock": 50, "ongoing_po": 0, "reco_po": 0, "order_by_days": 30,
            "order_by": "2026-12-30", "order_by_is_estimate": False, "fc_avg_weekly": 10, "avg_l4w": 10,
            "confirmed_incoming": 0, "unconfirmed_incoming": 0, "status": "healthy"}
    base.update(k)
    return base


def types(ws):
    return [(w["type"], w["level"]) for w in ws]


def test_healthy_sku_without_issues_has_no_warning():
    assert rp.sku_warnings(row(), CFG, [10] * 12, []) == []


def test_order_by_passed_is_critical_only_when_an_order_is_still_recommended():
    assert types(rp.sku_warnings(row(reco_po=120, order_by_days=-3), CFG, [10] * 12, [])) == [("order_by_passed", "critical")]
    assert rp.sku_warnings(row(reco_po=0, order_by_days=-3), CFG, [10] * 12, []) == []          # covered
    assert rp.sku_warnings(row(reco_po=120, order_by_days=-3, order_by_is_estimate=True), CFG, [10] * 12, []) == []


def test_out_of_stock_with_demand_and_no_incoming_is_high():
    ws = rp.sku_warnings(row(current_stock=0), CFG, [10] * 12, [])
    assert types(ws) == [("out_of_stock_demand", "high")]
    assert rp.sku_warnings(row(current_stock=0, confirmed_incoming=100), CFG, [10] * 12, []) == []
    assert rp.sku_warnings(row(current_stock=0, fc_avg_weekly=0, avg_l4w=0), CFG, [0] * 12, []) == []   # no demand


def test_forecast_reaching_zero_while_selling_is_medium():
    fq = [5, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    ws = rp.sku_warnings(row(status="understocked", reco_po=0), CFG, fq, [])
    assert types(ws) == [("forecast_zero", "medium")] and "week 4" in ws[0]["text"]
    assert rp.sku_warnings(row(status="understocked", reco_po=0, avg_l4w=0), CFG, fq, []) == []


def test_late_or_unconfirmed_po_is_medium():
    late = [{"qty": 40, "overdue": True, "eta_source": "expected"}]
    assert types(rp.sku_warnings(row(), CFG, [10] * 12, late)) == [("po_attention", "medium")]
    assert types(rp.sku_warnings(row(unconfirmed_incoming=30), CFG, [10] * 12, [])) == [("po_attention", "medium")]


def test_best_seller_dropped_from_forecast_depends_on_stock_and_po():
    ex = {"reason": "no_sale_8w", "last_sale_week": "2026-09-07", "scope": {"rank": 12, "share_pct": 1.4}}
    ws = rp.sku_warnings(row(forecasted=False, current_stock=0), CFG, excluded=ex)
    assert types(ws) == [("dropped_out_of_stock", "high")] and "rank 12" in ws[0]["text"]
    assert types(rp.sku_warnings(row(forecasted=False, current_stock=0, ongoing_po=200), CFG, excluded=ex)) == \
        [("dropped_out_of_stock", "medium")]
    assert types(rp.sku_warnings(row(forecasted=False, current_stock=80), CFG, excluded=ex)) == \
        [("dropped_with_stock", "low")]


def test_sku_outside_scope_without_forecast_is_never_flagged():
    assert rp.sku_warnings(row(forecasted=False, current_stock=0), CFG) == []


def test_several_warnings_are_sorted_and_counted_once_per_sku():
    ws = rp.sku_warnings(row(current_stock=0, reco_po=90, order_by_days=-1, unconfirmed_incoming=10), CFG, [10] * 12, [])
    assert [w["level"] for w in ws] == ["critical", "high", "medium"]
    s = rp.warnings_summary([{"warnings": ws}, {"warnings": []}])
    assert s["skus"] == 1 and s["by_level"]["critical"] == 1 and s["by_level"]["high"] == 0
    assert s["by_type"]["order_by_passed"] == s["by_type"]["po_attention"] == 1


def test_a_few_units_left_of_a_fast_seller_count_as_out_of_stock():
    ex = {"reason": "no_sale_8w", "last_sale_week": "2026-06-22", "avg_weekly_when_selling": 300,
          "scope": {"rank": 4, "share_pct": 3.1}}
    ws = rp.sku_warnings(row(forecasted=False, current_stock=1), CFG, excluded=ex)
    assert types(ws) == [("dropped_out_of_stock", "high")] and "Only 1 unit left" in ws[0]["text"]
    slow = {**ex, "avg_weekly_when_selling": 0.5}
    assert types(rp.sku_warnings(row(forecasted=False, current_stock=1), CFG, excluded=slow)) == \
        [("dropped_with_stock", "low")]
    big = {**ex, "avg_weekly_when_selling": 40}
    assert types(rp.sku_warnings(row(forecasted=False, current_stock=17883), CFG, excluded=big)) == \
        [("dropped_with_stock", "low")]


def test_demand_summary_compares_complete_weeks_and_complete_months():
    from datetime import date, timedelta
    lw = date(2026, 11, 2)
    weekly = {lw - timedelta(weeks=i): (100 if i < 4 else 80) for i in range(8)}
    monthly = [(date(2026, 8, 1), 400, 4e6), (date(2026, 9, 1), 420, 4.2e6), (date(2026, 10, 1), 462, 4.6e6),
               (date(2026, 11, 1), 90, 9e5)]
    d = rp.demand_summary(weekly, lw, monthly, date(2026, 11, 7), {"fc_avg_8w": 110, "trend": 1.5,
                                                                    "trend_direction": "up",
                                                                    "forecast_data": {"quantities": [110] * 12}})
    assert (d["last4"], d["prev4"], d["last4_change_pct"]) == (400, 320, 25.0)
    assert [m["partial"] for m in d["months"]] == [False, False, True]          # Nov only up to the 7th
    assert d["month_change_pct"] == 10.0                                          # Oct vs Sep, complete months
    assert d["actual_avg_week"] == 100 and d["forecast_vs_actual_pct"] == 10.0 and len(d["forecast_next8"]) == 8


def test_forecast_far_above_recent_sales_asks_to_check_before_ordering():
    # the SKU from the uji program: forecast 262/week after a short spike, last 4 weeks 141/week, test error 85.5%
    ws = rp.sku_warnings(row(reco_po=2296, fc_avg_weekly=261.7, avg_l4w=141, holdout_wmape=85.5), CFG, [260] * 12, [])
    assert types(ws) == [("forecast_check", "medium")]
    assert "1,9× recent sales" in ws[0]["text"] and "85,5%" in ws[0]["text"] and "2.296 units" in ws[0]["text"]
    # a large test error alone does not trigger it (most weekly series are lumpy)
    assert rp.sku_warnings(row(reco_po=100, fc_avg_weekly=11, avg_l4w=10, holdout_wmape=90), CFG, [11] * 12, []) == []
    # nothing to order: no warning
    assert rp.sku_warnings(row(reco_po=0, fc_avg_weekly=30, avg_l4w=10), CFG, [30] * 12, []) == []
