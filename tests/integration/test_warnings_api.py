"""Integration: /api/replenishment carries warnings and the best sellers that dropped out of the forecast,
without changing the recommendation list (revisi uji program)."""

import datetime as dt

from sqlalchemy import text

from tests.conftest import needs_db, q

pytestmark = needs_db


def test_dropped_best_seller_is_reported_with_its_reason(seeded):
    c, E = seeded["client"], seeded["engine"]
    before = c.get("/api/replenishment").json()
    assert before["warnings"]["excluded_known"] is True          # the fixture ran a refresh
    assert all(r["forecasted"] for r in before["results"])
    # Make one forecasted best seller stop selling for 9 weeks and run out of stock.
    sku = before["results"][0]["sku"]
    last = q(E, "SELECT MAX(invoice_date) FROM sales")[0][0]
    with E.begin() as k:
        k.execute(text("DELETE FROM sales WHERE sku = :s AND invoice_date > :d"),
                  {"s": sku, "d": last - dt.timedelta(weeks=9)})
        k.execute(text("UPDATE stock_snapshots SET quantity = 0 WHERE sku = :s"), {"s": sku})
        k.execute(text("DELETE FROM purchase_orders WHERE sku = :s"), {"s": sku})
    assert c.post("/api/forecast/run").status_code == 200
    d = c.get("/api/replenishment").json()
    assert sku not in {r["sku"] for r in d["results"]}           # no forecast -> not in the order list
    ex = {r["sku"]: r for r in d["excluded"]}
    assert sku in ex                       # the top seller is still in the Pareto scope (6-month revenue)
    w = ex[sku]["warnings"][0]
    assert (w["type"], w["level"]) == ("dropped_out_of_stock", "high")
    assert ex[sku]["reco_po"] is None and ex[sku]["scope_excluded"]["reason"] == "no_sale_8w"
    n = sum(1 for r in d["results"] + d["excluded"] if r["warnings"])
    assert d["warnings"]["skus"] == n
    assert d["summary"]["forecasted"] == len(d["results"])
