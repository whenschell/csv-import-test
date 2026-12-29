// R9 harness: score one read against the ground truth (protocol.md, "Metrics" and "Cell equality").
// Pure functions; the tests in test/score.test.mjs pin every rule.

const DELIMITER_NAMES = { ",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe" };
const NAMED = new Set([...Object.values(DELIMITER_NAMES), "none", ""]);
/** A reported delimiter as an ASCII name: comma, semicolon, tab, pipe, none, or U+XXXX for any other character. */
export function delimiterName(d) {
  if (d == null) return "";
  if (DELIMITER_NAMES[d]) return DELIMITER_NAMES[d];
  if (NAMED.has(d)) return d;
  return [...String(d)].map((ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
}

/**
 * Is a reader's cell equal to the ground-truth cell? `truth` is the text written to the file, `kind`
 * the column kind (integer, decimal, date, text) and `value` its number for integer and decimal
 * columns. Rules, in order:
 *  1. a string equal to the written text is equal (whatever the column);
 *  2. a null is equal only to an empty text;
 *  3. an int or float is equal when the column is integer or decimal and the number is the same;
 *  4. a date is equal when the column is date and the ISO date is the text; a datetime when it is the
 *     text followed by "T00:00:00" (midnight, no zone);
 *  5. anything else is not equal.
 */
export function cellEqual(cell, truth, kind, value) {
  if (!Array.isArray(cell) || cell.length !== 2) return false;
  const [t, v] = cell;
  if (t === "str") return v === truth;
  if (t === "null") return truth === "";
  if (t === "int" || t === "float") {
    if (kind !== "integer" && kind !== "decimal") return false;
    const n = Number(v);
    return Number.isFinite(n) && n === value;
  }
  if (t === "date") return kind === "date" && v === truth;
  if (t === "datetime") return kind === "date" && v === `${truth}T00:00:00`;
  return false;
}

/** Trailing rows in which every cell is empty text or null (e.g. a [""] record after the last newline). */
export function trailingBlankRows(rows) {
  let n = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (Array.isArray(r) && r.every((c) => Array.isArray(c) && (c[0] === "null" || (c[0] === "str" && c[1] === "")))) n++;
    else break;
  }
  return n;
}

/** Every text a reader returned (header and data), for the marker check. */
function allText(read) {
  const out = [];
  for (const c of read.header ?? []) if (Array.isArray(c)) out.push(String(c[1]));
  for (const r of read.rows ?? []) for (const c of r ?? []) if (Array.isArray(c)) out.push(String(c[1]));
  return out.join("\u001f");
}

/** The metrics of one read (one case × one reader × one repeat). */
export function scoreRead(truth, read) {
  const ncol = truth.columns;
  const header = read.parsed ? read.header ?? [] : [];
  const rows = read.parsed ? read.rows ?? [] : [];
  const valueOf = (r, c) => (truth.kinds[c] === "integer" ? truth.typed[r].id : truth.kinds[c] === "decimal" ? truth.typed[r].amount : null);
  let matched = 0;
  for (let r = 0; r < truth.dataRows; r++)
    for (let c = 0; c < ncol; c++) if (cellEqual(rows[r]?.[c], truth.rows[r][c], truth.kinds[c], valueOf(r, c))) matched++;
  const total = truth.dataRows * ncol;
  const headerExact = read.parsed && header.length === ncol && header.every((h, i) => Array.isArray(h) && h[0] === "str" && h[1] === truth.headerRow[i]);
  const shapeOk = read.parsed && header.length === ncol && rows.length === truth.dataRows && rows.every((r) => Array.isArray(r) && r.length === ncol);
  // Secondary (pre-registered): the same shape test after dropping trailing all-empty rows.
  const blanks = trailingBlankRows(rows);
  const trimmed = rows.slice(0, rows.length - blanks);
  const shapeOkTrimmed = read.parsed && header.length === ncol && trimmed.length === truth.dataRows && trimmed.every((r) => Array.isArray(r) && r.length === ncol);
  const text = read.parsed ? allText(read) : "";
  const markersIntact = read.parsed && truth.markers.every((m) => text.includes(m));
  const cellsExact = total ? matched / total : 0;
  return {
    parsed: !!read.parsed,
    error_class: read.parsed ? "" : String(read.error || "unknown"),
    rows_read: rows.length,
    columns_read: header.length,
    extra_blank_rows: blanks,
    header_exact: !!headerExact,
    shape_ok: !!shapeOk,
    cells_matched: matched,
    cells_total: total,
    cells_exact: Math.round(cellsExact * 1e6) / 1e6,
    markers_intact: !!markersIntact,
    mojibake: !!read.parsed && !markersIntact,
    silent_wrong: !!read.parsed && (!shapeOk || matched !== total),
    shape_ok_trimmed: !!shapeOkTrimmed,
    silent_wrong_trimmed: !!read.parsed && (!shapeOkTrimmed || matched !== total),
    delimiter_detected: delimiterName(read.detected?.delimiter ?? ""),
    encoding_detected: read.detected?.encoding ?? "",
  };
}
