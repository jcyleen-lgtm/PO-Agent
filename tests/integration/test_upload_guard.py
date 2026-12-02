"""Integration (revisi uji program, Data page): upload limits, readable errors, stock validation that never
overwrites a snapshot with a wrong file, and the forecast refresh status + lock."""

from sqlalchemy import text

from src.core.uploads import MAX_UPLOAD_BYTES
from tests.conftest import needs_db, q

pytestmark = needs_db


def _detail(r):
    d = r.json()["detail"]
    assert isinstance(d, dict) and d["message"] and d["fix"], d    # always: what is wrong + how to fix it
    return d


def test_format_size_and_empty_file_are_refused_before_parsing(seeded):
    c = seeded["client"]
    r = c.post("/api/etl/upload", files={"file": ("sales.csv", b"a,b\n1,2", "text/csv")})
    assert r.status_code == 400 and _detail(r)["code"] == "unsupported_format"
    r = c.post("/api/stock/upload", files={"file": ("stok.xlsx", b"", "x")}, data={"report_date": "2026-10-01"})
    assert r.status_code == 400 and _detail(r)["code"] == "empty_file"
    big = b"0" * (MAX_UPLOAD_BYTES + 1)
    for url in ("/api/etl/upload", "/api/food-sku/upload", "/api/master-sku/upload", "/api/po/upload"):
        r = c.post(url, files={"file": ("big.xlsx", big, "x")})
        assert r.status_code == 413 and _detail(r)["code"] == "file_too_large", url
    r = c.post("/api/etl/upload", files={"file": ("broken.xlsx", b"not an excel file", "x")})
    assert r.status_code == 400 and _detail(r)["code"] in ("unreadable_file", "invalid_sales_file")


def test_sales_file_without_accurate_header_is_explained(seeded):
    c, S = seeded["client"], seeded["S"]
    r = c.post("/api/etl/upload", files={"file": ("x.xlsx", S.two_col_file([("299.1.1", "A")]), "x")})
    d = _detail(r)
    assert r.status_code == 400 and d["code"] == "missing_column" and "Invoice Date" in d["message"]


def test_stock_file_with_text_quantity_is_refused_and_nothing_is_saved(seeded):
    c, E, S = seeded["client"], seeded["engine"], seeded["S"]
    skus = [s_ for s_ in seeded["skus"] if s_.startswith("299.")][:2]     # Accurate item codes
    good = S.stock_file([(skus[0], "A", "12,00"), (skus[1], "B", "1.250,00")])
    assert c.post("/api/stock/upload", files={"file": ("s.xlsx", good, "x")},
                  data={"report_date": "2026-10-02"}).status_code == 200
    assert dict(q(E, "SELECT sku, quantity FROM stock_snapshots WHERE snapshot_date='2026-10-02'")) == \
        {skus[0]: 12, skus[1]: 1250}
    bad = S.stock_file([(skus[0], "A", "99,00"), (skus[1], "B", "tidak ada")])
    r = c.post("/api/stock/upload", files={"file": ("s.xlsx", bad, "x")}, data={"report_date": "2026-10-02"})
    d = _detail(r)
    assert r.status_code == 400 and d["code"] == "invalid_quantity" and "tidak ada" in d["details"][0]
    # the snapshot of that date is untouched
    assert dict(q(E, "SELECT sku, quantity FROM stock_snapshots WHERE snapshot_date='2026-10-02'")) == \
        {skus[0]: 12, skus[1]: 1250}
    r = c.post("/api/stock/upload", files={"file": ("s.xlsx", S.two_col_file([("299.1.1", "A")]), "x")},
               data={"report_date": "2026-10-03"})
    assert r.status_code == 400 and _detail(r)["code"] == "missing_column"
    r = c.post("/api/stock/upload", files={"file": ("s.xlsx", S.stock_file([("abc", "A", "1")]), "x")},
               data={"report_date": "2026-10-03"})
    assert r.status_code == 400 and _detail(r)["code"] == "no_sku_rows"
    r = c.post("/api/stock/upload", files={"file": ("s.xlsx", good, "x")}, data={"report_date": "2999-01-01"})
    assert r.status_code == 400 and _detail(r)["code"] == "future_date"


def test_forecast_status_follows_uploads_and_the_lock_blocks_a_second_refresh(seeded):
    c, E, S = seeded["client"], seeded["engine"], seeded["S"]
    assert c.post("/api/forecast/run").status_code == 200
    st = c.get("/api/forecast/status").json()
    assert st["state"] == "up_to_date" and st["forecast_skus"] > 0

    # stock does not change the forecast input -> still up to date
    c.post("/api/stock/upload", files={"file": ("s.xlsx", S.stock_file([("299.000.01.001", "A", "5")]), "x")},
           data={"report_date": "2026-10-04"})
    assert c.get("/api/forecast/status").json()["state"] == "up_to_date"

    # a food list changes the import scope -> refresh needed
    food = q(E, "SELECT sku, name FROM products WHERE product_type='food' ORDER BY sku LIMIT 1")
    c.post("/api/food-sku/upload", files={"file": ("food.xlsx", S.two_col_file(food), "x")})
    st = c.get("/api/forecast/status").json()
    assert st["state"] == "outdated" and [x["kind"] for x in st["changed_since"]] == ["food"]

    # another refresh holds the lock -> 409, nothing recalculated, status says running
    with E.begin() as k:
        k.execute(text("UPDATE app_state SET value_at = NOW() WHERE key = 'forecast:running'"))
    r = c.post("/api/forecast/run")
    assert r.status_code == 409 and _detail(r)["code"] == "refresh_running"
    assert c.get("/api/forecast/status").json()["state"] == "running"
    # a lock older than STALE_LOCK_MINUTES is from a dead run and does not block
    with E.begin() as k:
        k.execute(text("UPDATE app_state SET value_at = NOW() - INTERVAL '1 hour' WHERE key = 'forecast:running'"))
    assert c.post("/api/forecast/run").status_code == 200
    st = c.get("/api/forecast/status").json()
    assert st["state"] == "up_to_date" and st["changed_since"] == []
