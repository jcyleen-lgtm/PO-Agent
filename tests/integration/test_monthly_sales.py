"""Integration: Analysis › Sales monthly table (revisi uji program) — sums match the sales table exactly."""

from tests.conftest import needs_db, q

pytestmark = needs_db


def test_monthly_sales_per_product_matches_the_sales_table(seeded):
    c, E = seeded["client"], seeded["engine"]
    d = c.get("/api/sales/monthly?product_type=import&months=6").json()
    assert len(d["months"]) == 6 and d["rows"]
    keys = [m["key"] for m in d["months"]]
    assert keys == sorted(keys) and d["months"][-1]["key"] == d["last_sale"][:7]
    assert sum(m["partial"] for m in d["months"]) <= 1 and not any(m["partial"] for m in d["months"][:-1])
    r = d["rows"][0]
    for k in keys:
        db = q(E, "SELECT COALESCE(SUM(quantity),0) FROM sales WHERE sku=:s AND TO_CHAR(invoice_date,'YYYY-MM')=:m",
               s=r["sku"], m=k)[0][0]
        assert r["qty"].get(k, 0) == db
    assert r["total_qty"] == sum(r["qty"].values())
    assert [x["total_qty"] for x in d["rows"]] == sorted((x["total_qty"] for x in d["rows"]), reverse=True)
    # no food products in the import table
    food = {s for (s,) in q(E, "SELECT sku FROM products WHERE product_type='food'")}
    assert not food & {x["sku"] for x in d["rows"]}
    assert len(c.get("/api/sales/monthly?months=0").json()["months"]) > 6     # whole history
