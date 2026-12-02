"""Small key/value state shared by every Vercel instance (the in-memory caches are per instance):

    upload:<kind>      last successful upload of sales / stock / food / master / po (+ a short note)
    forecast:running   set while a forecast refresh runs (cleared when it ends) = the refresh lock
    forecast:failed    last refresh that failed (+ the error), cleared by the next successful one

A row lock in a table is used instead of pg_advisory_lock: the Supabase pooler (port 6543) runs in
transaction mode, where a session-level advisory lock is not kept between requests.
"""

from sqlalchemy import text

# A refresh that has not finished after this long is treated as dead (instance killed mid-run), so the
# lock can never block refreshing for good. Longer than any Vercel function is allowed to run.
STALE_LOCK_MINUTES = 15

# Uploads that change the input of Holt's DES: sales rows, the food list (import scope) and product codes.
# Stock and PO uploads are read live by the inventory pages and need no forecast refresh.
FORECAST_INPUTS = ("sales", "food", "master")

_READY = False


def ensure_table(conn):
    global _READY
    if _READY:
        return
    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS app_state (
            key       VARCHAR(40) PRIMARY KEY,
            value_at  TIMESTAMPTZ,
            note      TEXT
        )"""))
    _READY = True


def reset():
    global _READY
    _READY = False


def record_upload(engine, kind, note=None):
    """Never lets a bookkeeping problem fail the upload itself."""
    try:
        with engine.begin() as conn:
            ensure_table(conn)
            conn.execute(text("""
                INSERT INTO app_state (key, value_at, note) VALUES (:k, NOW(), :n)
                ON CONFLICT (key) DO UPDATE SET value_at = NOW(), note = EXCLUDED.note"""),
                         {"k": f"upload:{kind}", "n": note})
    except Exception:
        pass


def try_lock(engine):
    """True when this caller now holds the refresh lock; False when another refresh is running."""
    with engine.begin() as conn:
        ensure_table(conn)
        row = conn.execute(text(f"""
            INSERT INTO app_state (key, value_at) VALUES ('forecast:running', NOW())
            ON CONFLICT (key) DO UPDATE SET value_at = NOW()
            WHERE app_state.value_at IS NULL
               OR app_state.value_at < NOW() - INTERVAL '{STALE_LOCK_MINUTES} minutes'
            RETURNING key""")).fetchone()
    return row is not None


def release(engine, error=None):
    with engine.begin() as conn:
        ensure_table(conn)
        conn.execute(text("UPDATE app_state SET value_at = NULL WHERE key = 'forecast:running'"))
        if error:
            conn.execute(text("""
                INSERT INTO app_state (key, value_at, note) VALUES ('forecast:failed', NOW(), :n)
                ON CONFLICT (key) DO UPDATE SET value_at = NOW(), note = EXCLUDED.note"""), {"n": str(error)[:500]})
        else:
            conn.execute(text("DELETE FROM app_state WHERE key = 'forecast:failed'"))


def read_all(conn):
    """{key: (value_at, note)} plus the running lock's age check done in SQL (same clock as the lock)."""
    ensure_table(conn)
    rows = conn.execute(text(f"""
        SELECT key, value_at, note,
               (value_at IS NOT NULL AND value_at >= NOW() - INTERVAL '{STALE_LOCK_MINUTES} minutes') AS live
        FROM app_state""")).fetchall()
    return {r[0]: {"at": r[1], "note": r[2], "live": bool(r[3])} for r in rows}


def put(engine, key, note):
    with engine.begin() as conn:
        ensure_table(conn)
        conn.execute(text("""
            INSERT INTO app_state (key, value_at, note) VALUES (:k, NOW(), :n)
            ON CONFLICT (key) DO UPDATE SET value_at = NOW(), note = EXCLUDED.note"""), {"k": key, "n": note})


def get(conn, key):
    """(value_at, note) or (None, None)."""
    ensure_table(conn)
    row = conn.execute(text("SELECT value_at, note FROM app_state WHERE key = :k"), {"k": key}).fetchone()
    return (row[0], row[1]) if row else (None, None)
