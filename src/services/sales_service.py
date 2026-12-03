"""Data imports: Accurate sales ETL (preview + confirm) and stock snapshot upload."""

from datetime import date, datetime
import os
import uuid

from fastapi import HTTPException
import pandas as pd

from etl import clean_sales_data, load_product_lookup_from_db
from src.core.config import UPLOAD_DIR
from src.core.logging import get_logger
from src.core.database import get_engine
from src.repositories import inventory as stock_repo, sales as sales_repo, sales_reports as reports
from src.core.ddl import ensure_sales_excluded
from src.core.state import forecast_cache, master_sku, processed_cache
from src.parsers.name_match import group_skus
from src.parsers.sku_lists import is_food
from src.repositories import app_state, products as product_repo
from src.core.uploads import XLS_MAX_ROWS, check_file, unreadable, upload_error
from src.repositories.products import load_food_rules
from src.services.forecast_service import _run_auto_forecast


log = get_logger("etl")


# etl.py error text (Indonesian, kept unchanged there) -> code + advice shown on the Data page.
_ETL_ERRORS = [
    ("terpotong", "truncated_xls",
     f"The .xls file stops at exactly {XLS_MAX_ROWS:,} rows: Accurate cut the report, so items are missing.",
     "Export a shorter period (one quarter per file), or export as .xlsx."),
    ("Invoice Date", "missing_column",
     "Column 'Invoice Date' was not found. This does not look like the Accurate 'Sales by Item Detail' report.",
     "In Accurate open Reports → Sales by Item Detail and export it without editing the header rows."),
    ("Quantity", "missing_column",
     "Column 'Quantity' was not found in the header row.",
     "Export 'Sales by Item Detail' again with the Quantity column switched on."),
    ("Gagal membaca", "unreadable_file",
     "The file could not be read as Excel.",
     "Open it in Excel to check it is not damaged or password protected, save as .xlsx and upload again."),
]


def _etl_error(errors):
    text_ = " ".join(map(str, errors))
    for key, code, msg, fix in _ETL_ERRORS:
        if key in text_:
            return upload_error(code, msg, fix, details=errors)
    return upload_error("invalid_sales_file", text_, "Check that the file is the Accurate 'Sales by Item Detail' export.")


async def etl_upload(filename: str, content: bytes):
    check_file(filename, content, what="Sales Data")
    file_id = str(uuid.uuid4())[:8]
    ext = os.path.splitext(filename)[1]
    save_path = os.path.join(UPLOAD_DIR, f"{file_id}{ext}")
    with open(save_path, "wb") as f:
        f.write(content)
    # Load DB product lookup for SKU resolution (primary source)
    try:
        db_lookup = load_product_lookup_from_db(get_engine())
    except Exception:
        db_lookup = {}
    result = clean_sales_data(save_path, master_sku=master_sku, db_product_lookup=db_lookup)
    if result.get("invalid_rows"):
        os.remove(save_path)
        n = result["stats"]["invalid_rows"]
        raise upload_error("invalid_values",
                           f"{n} transaction row{'s' if n != 1 else ''} have an empty or invalid date, quantity or amount. "
                           "Nothing was saved.",
                           "Export the report again from Accurate without editing it in Excel, or correct these cells "
                           "and upload again.", details=result["invalid_rows"])
    if result["errors"]:
        os.remove(save_path)
        raise _etl_error(result["errors"])
    df = result["df"]
    if df is None or df.empty:
        os.remove(save_path)
        raise upload_error("no_rows", "No sales rows were found in the file (only headers or totals).",
                           "Check the period selected in Accurate before exporting; it may have no transactions.")
    processed_cache[file_id] = {
        "df": df, "filepath": save_path,
        "filename": filename, "created_at": datetime.now().isoformat(),
    }
    # An upload replaces every sales row already stored for the file's date range (see etl_confirm),
    # so the preview says how many stored rows that is before anything is written.
    d1, d2 = _file_range(df)
    if d1:
        with get_engine().connect() as c:
            result["stats"]["replace_from"], result["stats"]["replace_to"] = str(d1), str(d2)
            result["stats"]["replace_existing_rows"] = sales_repo.rows_in_range(c, d1, d2)
    preview_rows = df.head(20).copy()
    for col in preview_rows.columns:
        if preview_rows[col].dtype == "datetime64[ns]":
            preview_rows[col] = preview_rows[col].dt.strftime("%Y-%m-%d")
    preview_rows = preview_rows.fillna("").to_dict("records")
    return {
        "file_id": file_id, "filename": filename,
        "stats": result["stats"], "preview": preview_rows,
        "columns": list(df.columns),
    }


def _file_range(df):
    """(first, last) invoice date in a cleaned sales file, or (None, None)."""
    col = "invoice_date" if "invoice_date" in df.columns else ("date" if "date" in df.columns else None)
    if not col:
        return None, None
    d = pd.to_datetime(df[col], errors="coerce").dropna()
    return (d.min().date(), d.max().date()) if len(d) else (None, None)


async def etl_confirm(file_id: str):
    if file_id not in processed_cache:
        raise upload_error("preview_expired", "This preview is no longer on the server (it was restarted or the "
                           "request reached another server instance).", "Upload the same file again and confirm right away.",
                           status=404)
    cached = processed_cache[file_id]
    df = cached["df"]
    try:
        # Tag products as food/import with the stored food list (if one was uploaded).
        with get_engine().begin() as c:
            food_codes, food_names = load_food_rules(c)
            if food_codes or food_names:
                ensure_sales_excluded(c)
        has_food_rules = bool(food_codes or food_names)
        sales = df.copy()
        # Newer Accurate exports carry both "Invoice Date" and "Date". Renaming "date" too would create two
        # "invoice_date" columns ("cannot assemble with duplicate keys"), so the Invoice Date column wins.
        if "invoice_date" in sales.columns and "date" in sales.columns:
            sales = sales.drop(columns=["date"])
        sales = sales.rename(columns={
            "SKU": "sku", "date": "invoice_date", "quantity": "quantity",
            "amount": "amount", "COGS": "cogs_accurate", "GPAO": "gpao_accurate",
            "GPAO (%)": "gpao_pct_acc", "week": "week_label", "month": "month_label",
            "quarter": "quarter_label", "year": "year_val",
        })
        dup = sales.columns[sales.columns.duplicated()].tolist()
        if dup:  # any other repeated header: keep the first occurrence
            log.info(f"duplicate columns dropped: {dup}")
            sales = sales.loc[:, ~sales.columns.duplicated()]
        sales["sku"] = sales["sku"].astype(str)
        if "invoice_date" in sales.columns:
            sales["invoice_date"] = pd.to_datetime(sales["invoice_date"]).dt.date
        for col in ["cogs_accurate", "unit"]:
            if col not in sales.columns:
                sales[col] = None
        if "gpao_pct_acc" in sales.columns:
            def parse_pct(val):
                if pd.isna(val): return None
                if isinstance(val, str):
                    return float(val.replace("%", "").strip()) / 100 if "%" in val else float(val)
                return float(val)
            sales["gpao_pct_acc"] = sales["gpao_pct_acc"].apply(parse_pct)
        keep_cols = ["sku", "invoice_date", "quantity", "unit", "amount",
                     "cogs_accurate", "gpao_accurate", "gpao_pct_acc",
                     "week_label", "month_label", "quarter_label", "year_val"]
        for col in keep_cols:
            if col not in sales.columns:
                sales[col] = None
        sales = sales[keep_cols]
        products = df[["SKU", "product_name"]].drop_duplicates(subset=["SKU"])
        products = products.groupby("SKU").first().reset_index()
        food_tagged = 0
        prod_rows = []
        for sku_, pname in zip(products["SKU"], products["product_name"]):
            ptype = None
            if has_food_rules:
                ptype = "food" if is_food(sku_, pname, food_codes, food_names) else "import"
                food_tagged += ptype == "food"
            prod_rows.append((str(sku_), pname, ptype))
        d1, d2 = _file_range(df)
        inserted, food_rows, replaced = sales_repo.import_sales(prod_rows, sales, d1, d2)
        skipped = len(sales) - inserted - food_rows
        total = inserted
        engine = get_engine()
        with engine.connect() as c:
            row = reports.db_counts(c)
        if os.path.exists(cached["filepath"]):
            os.remove(cached["filepath"])
        del processed_cache[file_id]

        app_state.record_upload(engine, "sales", f"{d1} – {d2}" if d1 else None)
        # ── AUTO-FORECAST after ETL ──
        fc_status = _run_auto_forecast(engine)

        return {
            "status": "success",
            "message": (f"{d1} s/d {d2}: {replaced:,} baris lama diganti, {total:,} baris dimuat" if d1
                        else f"{total:,} baris dimuat")
                       + (f" ({skipped:,} baris kembar dalam file digabung)" if skipped else "")
                       + (f" · {food_rows:,} baris penjualan food dikeluarkan ({food_tagged:,} produk food)" if food_rows else ""),
            "food_rows_excluded": food_rows,
            "food_products_tagged": food_tagged,
            "database": {"products": row[0], "sales": row[1],
                         "date_range": f"{row[2]} s/d {row[3]}", "unique_skus": row[4]},
            "forecast_status": {"done": "auto-run complete", "skipped_running": "skipped: another refresh is running",
                                "failed": "failed: run Refresh forecast"}.get(fc_status, fc_status),
        }
    except Exception as e:
        raise HTTPException(500, f"Gagal memuat data: {str(e)}")


def _parse_id_qty(val):
    """Indonesian number format from Accurate: "312.507,92" -> 312507. Blank / "-" = 0.
    Returns None for text that is not a number (the row is reported, never silently read as 0)."""
    if pd.isna(val):
        return 0
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return int(val)          # a real number cell (.xlsx): no thousand separators to strip
    s_ = str(val).strip()
    if s_ in ("", "-"):
        return 0
    s_ = s_.replace(".", "").replace(",", ".")
    try:
        return int(float(s_))
    except ValueError:
        return None


async def stock_upload(filename: str, content: bytes, report_date: str = None):
    """report_date = the date of the stock report (YYYY-MM-DD). Defaults to today when not given.
    The upload time is kept separately in created_at.
    Layout (Accurate stock report): column A = item code, B = item name, C = quantity. The file REPLACES the
    snapshot of that date, so it is checked first: a wrong file must not turn every SKU into 0 stock."""
    try:
        snap_day = date.fromisoformat(report_date) if report_date else date.today()
    except ValueError:
        raise upload_error("invalid_date", f"Stock report date '{report_date}' is not a valid date.",
                           "Pick the date with the date field above the upload button.")
    if snap_day > date.today():
        raise upload_error("future_date", f"Stock report date {snap_day} is in the future.",
                           "Use the date the stock report was printed in Accurate (today or earlier).")
    ext = check_file(filename, content, what="Stock Snapshot")
    tmp = os.path.join(UPLOAD_DIR, f"stok_{uuid.uuid4().hex[:8]}{ext}")
    with open(tmp, "wb") as f:
        f.write(content)
    try:
        try:
            raw = pd.read_excel(tmp, engine="xlrd" if ext == ".xls" else "openpyxl", header=None)
        except Exception as e:
            raise unreadable(filename, e)
        if raw.shape[1] < 3:
            raise upload_error(
                "missing_column", f"The file has {raw.shape[1]} column(s); the stock report needs 3: "
                "A = item code, B = item name, C = quantity.",
                "Export the stock report (Item quantity per warehouse) from Accurate without removing columns.")
        raw.columns = range(len(raw.columns))
        raw = raw.dropna(subset=[0])
        raw[0] = raw[0].astype(str).str.strip()
        df = raw[raw[0].apply(lambda s: len(s.replace("-", ".").split(".")) >= 3)].copy()
        if df.empty:
            raise upload_error(
                "no_sku_rows", "No item codes were found in column A (expected codes like 299.042.29.001).",
                "Check that column A holds the Accurate item code, column B the name and column C the quantity.")
        df["qty_parsed"] = df[2].apply(_parse_id_qty)
        bad = df[df["qty_parsed"].isna()]
        if len(bad):
            rows = [f"row {int(i) + 1}: {s_} → '{v}'" for i, s_, v in zip(bad.index, bad[0], bad[2])]
            raise upload_error(
                "invalid_quantity", f"{len(bad)} row(s) have a quantity in column C that is not a number. "
                "Nothing was saved.", "Fix these cells in the file (numbers only, e.g. 1.250 or 1250) and upload again.",
                details=rows)
        df = df.rename(columns={0: "sku", 1: "product"})
        df["quantity"] = df["qty_parsed"].astype(int)
        # Group / category rows (a code with codes under it) carry the total of their items: keeping
        # them counts that stock twice. Groups are found in the file itself and in the products table.
        with get_engine().connect() as c:
            known = [r[0] for r in product_repo.all_names(c)]
        groups = group_skus(set(df["sku"]) | set(known))
        is_group = df["sku"].isin(groups)
        group_rows = int(is_group.sum())
        df = df[~is_group].copy()
        today = snap_day
        stock_skus = sorted(set(df["sku"].astype(str).str.strip()))
        stock_repo.replace_snapshot(
            today, stock_skus,
            lambda: df.drop_duplicates(subset=["sku"]).set_index("sku")["product"].to_dict(),
            [(str(s_), int(q_), today) for s_, q_ in zip(df["sku"], df["quantity"])])
        saved = len(df)
        os.remove(tmp)
        app_state.record_upload(get_engine(), "stock", str(today))
        msg = f"{saved} SKU stock saved for {today}" + (f" ({group_rows} category rows skipped)" if group_rows else "")
        return {"status":"success","message":msg,"date":str(today),"total_skus":saved,"group_rows_skipped":group_rows}
    except HTTPException:
        if os.path.exists(tmp): os.remove(tmp)
        raise
    except Exception as e:
        if os.path.exists(tmp): os.remove(tmp)
        raise upload_error("stock_failed", f"The stock file could not be saved ({e}).",
                           "Check the file layout (A = code, B = name, C = quantity) and try again.", status=500)
