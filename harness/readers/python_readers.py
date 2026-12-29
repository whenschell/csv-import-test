"""R9 harness: the Python readers, each with its default settings (protocol.md, "Readers").

    python harness/readers/python_readers.py <corpus_dir> <out.jsonl> [reader ...]

Reads every file listed in <corpus_dir>/manifest.json with each reader and writes one JSON line per
file x reader: {"case", "reader", "parsed", "error", "header", "rows", "detected"}. Cells are
[kind, text] pairs (kind: str, int, float, date, datetime, bool, null), so the scorer in Node can
compare typed values without knowing Python's types. No timing is recorded.
"""
import csv
import datetime
import decimal
import json
import math
import os
import sys

READERS = ["python-csv", "python-csv-sniffer", "pandas", "polars", "duckdb"]


def cell(v):
    """One value as [kind, text]."""
    if v is None:
        return ["null", ""]
    try:
        import numpy as np  # noqa: PLC0415 (only when a numpy-backed reader is in use)
        if isinstance(v, np.generic):
            v = v.item()
    except ImportError:
        pass
    if isinstance(v, bool):
        return ["bool", "true" if v else "false"]
    if isinstance(v, int):
        return ["int", str(v)]
    if isinstance(v, float):
        return ["null", ""] if math.isnan(v) else ["float", repr(v)]
    if isinstance(v, decimal.Decimal):
        return ["float", str(v)]
    if isinstance(v, datetime.datetime):
        return ["datetime", v.isoformat()]
    if isinstance(v, datetime.date):
        return ["date", v.isoformat()]
    if isinstance(v, str):
        return ["str", v]
    try:
        import pandas as pd  # noqa: PLC0415
        if v is pd.NaT or (not isinstance(v, (list, tuple)) and pd.isna(v)):
            return ["null", ""]
        if isinstance(v, pd.Timestamp):
            return ["datetime", v.isoformat()]
    except (ImportError, TypeError, ValueError):
        pass
    return ["str", str(v)]


def rows_reader(records):
    """A reader that returns records (header included): the first record is the header."""
    records = [list(r) for r in records]
    if not records:
        return [], []
    return [cell(x) for x in records[0]], [[cell(x) for x in r] for r in records[1:]]


def read_python_csv(path):
    # The csv module's documented usage: open with newline="", the platform's default encoding.
    with open(path, newline="") as f:
        return rows_reader(csv.reader(f)) + ({},)


def read_python_csv_sniffer(path):
    # The csv module documentation's Sniffer example, verbatim: sniff the first 1024 characters.
    with open(path, newline="") as f:
        dialect = csv.Sniffer().sniff(f.read(1024))
        f.seek(0)
        header, rows = rows_reader(csv.reader(f, dialect))
        return header, rows, {"delimiter": dialect.delimiter}


def frame_reader(columns, records):
    return [cell(c) for c in columns], [[cell(x) for x in r] for r in records]


def read_pandas(path):
    import pandas as pd  # noqa: PLC0415
    df = pd.read_csv(path)
    return frame_reader(list(df.columns), df.astype(object).itertuples(index=False, name=None)) + ({},)


def read_polars(path):
    import polars as pl  # noqa: PLC0415
    df = pl.read_csv(path)
    return frame_reader(df.columns, df.rows()) + ({},)


def read_duckdb(path):
    import duckdb  # noqa: PLC0415
    con = duckdb.connect()
    try:
        rel = con.sql("SELECT * FROM read_csv('" + path.replace("'", "''") + "')")
        return frame_reader(rel.columns, rel.fetchall()) + ({},)
    finally:
        con.close()


FUNCS = {
    "python-csv": read_python_csv,
    "python-csv-sniffer": read_python_csv_sniffer,
    "pandas": read_pandas,
    "polars": read_polars,
    "duckdb": read_duckdb,
}


def main(argv):
    corpus, out = argv[1], argv[2]
    readers = argv[3:] or READERS
    with open(os.path.join(corpus, "manifest.json"), encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    with open(out, "w", encoding="utf-8", newline="\n") as w:
        for c in cases:
            path = os.path.join(corpus, c["file"])
            for r in readers:
                rec = {"case": c["id"], "reader": r}
                try:
                    header, rows, detected = FUNCS[r](path)
                    rec.update(parsed=True, error="", header=header, rows=rows, detected=detected)
                except Exception as e:  # noqa: BLE001 (any exception is a finding: parsed = false)
                    rec.update(parsed=False, error=type(e).__module__ + "." + type(e).__name__, header=[], rows=[], detected={})
                w.write(json.dumps(rec, ensure_ascii=True) + "\n")


if __name__ == "__main__":
    main(sys.argv)
