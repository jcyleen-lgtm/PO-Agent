"""Upload limits and error messages shared by every upload endpoint.

Every rejected upload answers with the same shape, so the Data page can always show what went wrong
and how to fix it (never just "Upload failed"):

    HTTP 400 / 413  {"detail": {"code": "...", "message": "what is wrong", "fix": "what to do", "details": [...]}}

Limits (where each number comes from):
- File size: Vercel rejects a request body above 4.5 MB before it reaches the app (HTTP 413, cannot be raised
  in the project settings; seen with the 5.5 MB and 10.9 MB Accurate exports in Nov 2026). The app limit is
  4 MB so the multipart overhead still fits; the browser checks it before sending.
- Rows: an .xls sheet holds at most 65,536 rows and Accurate silently cuts a longer report (etl.py refuses
  such a file). Sales exports of one quarter (about 25,000 rows, 1.3–2.9 MB) were imported without problems
  in Nov 2026, so "one quarter per file" is the guidance; the 4 MB limit is what actually stops a file.
"""

import os

from fastapi import HTTPException

MAX_UPLOAD_MB = float(os.getenv("SW_MAX_UPLOAD_MB", "4"))
MAX_UPLOAD_BYTES = int(MAX_UPLOAD_MB * 1024 * 1024)
XLS_MAX_ROWS = 65536
EXCEL = (".xls", ".xlsx")


def upload_error(code, message, fix, details=None, status=400):
    """The one way an upload is rejected: a reason the user can read plus what to do about it."""
    body = {"code": code, "message": message, "fix": fix}
    if details:
        body["details"] = [str(d) for d in details][:10]
    return HTTPException(status, detail=body)


def check_file(filename, content, allowed=EXCEL, what="file"):
    """Format, empty file and size checks, done before any parsing."""
    name = (filename or "").strip()
    ext = os.path.splitext(name)[1].lower()
    if ext not in allowed:
        raise upload_error(
            "unsupported_format",
            f"{name or 'This file'} is a {ext or 'file without an extension'}; the {what} upload accepts "
            f"{' / '.join(allowed)} only.",
            "Export the report again from Accurate as Excel (.xlsx or .xls). Do not rename a CSV or PDF to .xlsx.")
    if not content:
        raise upload_error("empty_file", f"{name} is empty (0 bytes).", "Export the report again and upload the new file.")
    if len(content) > MAX_UPLOAD_BYTES:
        mb = len(content) / 1024 / 1024
        raise upload_error(
            "file_too_large",
            f"{name} is {mb:.1f} MB; the maximum is {MAX_UPLOAD_MB:g} MB.",
            "Export a shorter period (for sales: one quarter per file) and upload the files one by one.",
            status=413)
    return ext


def unreadable(name, err):
    """pandas could not open the file at all."""
    return upload_error(
        "unreadable_file",
        f"{name} could not be read as an Excel file ({err}).",
        "Open the file in Excel to check it is not damaged or password protected, save it as .xlsx and upload again.")
