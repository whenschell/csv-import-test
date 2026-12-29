// RFC 4180 CSV writer and reader for the harness's own output files (13 Task 4: UTF-8, comma,
// a header row, one observation per row). The reader exists only for the CSV ↔ JSON parity test.

const needs = (s) => /[",\r\n]/.test(s);
export const formatCell = (v) => {
  const s = typeof v === "boolean" ? (v ? "true" : "false") : v == null ? "" : String(v);
  return needs(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Rows of objects → CSV text with the given column order, CRLF line endings, final line ending. */
export function toCsv(columns, rows) {
  const lines = [columns.map(formatCell).join(",")];
  for (const r of rows) lines.push(columns.map((c) => formatCell(r[c])).join(","));
  return lines.join("\r\n") + "\r\n";
}

/**
 * CSV text → array of string arrays (RFC 4180 with a chosen delimiter). Used only by the tests: the
 * CSV ↔ JSON parity check and the corpus round trip, as a reference independent of every reader.
 */
export function parseCsv(text, delimiter = ",") {
  const out = [];
  let rec = [], field = "", i = 0, quoted = false;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"') { quoted = true; i++; continue; }
    if (ch === delimiter) { rec.push(field); field = ""; i++; continue; }
    if (ch === "\r" && text[i + 1] === "\n") { rec.push(field); out.push(rec); rec = []; field = ""; i += 2; continue; }
    if (ch === "\n") { rec.push(field); out.push(rec); rec = []; field = ""; i++; continue; }
    field += ch; i++;
  }
  if (field !== "" || rec.length) { rec.push(field); out.push(rec); }
  return out;
}
