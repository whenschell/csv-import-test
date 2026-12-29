#!/usr/bin/env node
// Seeded synthetic CSV corpus: ground truth for the CSV core's tests (06E) and the seed of 13's R9 corpus.
//
//   node test/corpus/csv/generate.mjs --seed 20261005 --out <dir> [--large 10,50,100]
//
// Writes <out>/<id>.csv for each case, <out>/manifest.json (ground truth) and, optionally, large files.
// The content is neutral synthetic text. It is not practice data and contains no TDST material.
//
// History: spike S7 (spike/05-csv, generator s7-1.0.0) wrote the first 56 cases. 06E moved the generator
// here unchanged for those cases (test/csv-corpus.test.ts checks their sha256 against S7's manifest) and
// appended its own cases after them. Case ids are stable: never rename or reorder them.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import iconv from "iconv-lite";
import { makeRng, checksumRecords, fnvUpdate, FNV_OFFSET } from "./prng.mjs";

export const GENERATOR_VERSION = "06e-1.0.0";
export const S7_GENERATOR_VERSION = "s7-1.0.0";

const WORDS = ["alpha", "harbor", "maple", "quartz", "river", "signal", "timber", "violet", "willow", "zephyr",
  "orbit", "lantern", "meadow", "copper", "falcon", "granite", "nectar", "pixel", "summit", "tundra"];
const LATIN1_WORDS = ["café", "naïve", "Müller", "façade", "Øresund", "señor", "crème brûlée", "Ærø", "déjà vu", "Straße"];
const CP1252_ONLY = ["€ 12", "“quoted”", "Œuvre", "dash — here", "‘single’", "™ mark", "… ellipsis"];
const LATIN2_WORDS = ["Łódź", "Kraków", "Škoda", "Žižkov", "Dvořák", "Győr", "Ostrava ž"];
const SJIS_WORDS = ["東京", "大阪", "データ", "表計算", "名古屋"];
const UTF8_ONLY = ["数据 📈", "Δ delta", "日本語テキスト", "😀 smile", "Ünïcödé ✓"];
// 06E additions
const GBK_WORDS = ["北京", "上海", "数据", "表格", "广州", "深圳"];
const CP1251_WORDS = ["Москва", "Привет", "данные", "Киев", "Новосибирск", "таблица"];

const HEADERS = ["id", "name", "city", "amount", "date", "note", "code", "status"];
const DELIMS = { comma: ",", semicolon: ";", tab: "\t", pipe: "|" };
const EOL = { LF: "\n", CRLF: "\r\n", CR: "\r" };

// ---------- table builders ----------
function pad(n, w) { return String(n).padStart(w, "0"); }
function isoDate(rng) { return `20${pad(rng.int(18, 26), 2)}-${pad(rng.int(1, 12), 2)}-${pad(rng.int(1, 28), 2)}`; }
function amount(rng, decimalComma) { const v = (rng.int(0, 99999) / 100).toFixed(2); return decimalComma ? v.replace(".", ",") : v; }
function phrase(rng, pool = WORDS, n = rng.int(1, 3)) { const out = []; for (let i = 0; i < n; i++) out.push(rng.pick(pool)); return out.join(" "); }

function baseTable(rng, opts = {}) {
  const ncol = opts.ncol ?? rng.int(4, 7);
  const nrow = opts.nrow ?? rng.int(20, 60);
  const header = HEADERS.slice(0, ncol);
  const pool = opts.pool ?? WORDS;
  const records = [header.slice()];
  for (let r = 0; r < nrow; r++) {
    const rec = [];
    for (let c = 0; c < ncol; c++) {
      const h = header[c];
      if (h === "id") rec.push(String(r + 1));
      else if (h === "amount") rec.push(amount(rng, opts.decimalComma));
      else if (h === "date") rec.push(isoDate(rng));
      else if (h === "code") rec.push(`${rng.pick(["AX", "BQ", "CZ"])}-${rng.int(100, 999)}`);
      else if (h === "status") rec.push(rng.pick(["open", "closed", "pending"]));
      else rec.push(phrase(rng, pool));
    }
    records.push(rec);
  }
  return records;
}

function injectIntoText(rng, records, makeText, every = 4) {
  // Replace some "name"/"note"/"city" cells with special text.
  const textCols = records[0].map((h, i) => (["name", "note", "city"].includes(h) ? i : -1)).filter((i) => i >= 0);
  for (let r = 1; r < records.length; r++) if (r % every === 1 || rng.chance(0.15)) {
    const c = rng.pick(textCols);
    records[r][c] = makeText(rng, records[r][c]);
  }
  return records;
}

// ---------- writer ----------
function serializeRecord(rec, d, quoteAll) {
  return rec.map((cell) => {
    const needs = quoteAll || cell.includes('"') || cell.includes("\n") || cell.includes("\r") || (d && cell.includes(d));
    return needs ? `"${cell.replace(/"/g, '""')}"` : cell;
  }).join(d);
}

export function serialize(records, { delimiter, eol, quoteAll = false, eolPerRecord = null, finalEol = true }) {
  const d = delimiter ?? "";
  const lines = records.map((rec) => serializeRecord(rec, d, quoteAll));
  let out = "";
  for (let i = 0; i < lines.length; i++) {
    out += lines[i];
    const e = eolPerRecord ? eolPerRecord[i] : eol;
    if (i < lines.length - 1 || finalEol) out += e;
  }
  return out;
}

/** Line breaks in a piece of text: LF, CRLF and a lone CR each count once. */
export function countBreaks(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 10) n++;
    else if (c === 13) { n++; if (s.charCodeAt(i + 1) === 10) i++; }
  }
  return n;
}

/** 1-based line on which each record starts, from the serialized records (ground truth for the tokenizer). */
function recordStartLines(records, { delimiter, quoteAll = false }) {
  const d = delimiter ?? "";
  const lines = [];
  let line = 1;
  for (const rec of records) {
    lines.push(line);
    line += countBreaks(serializeRecord(rec, d, quoteAll)) + 1;
  }
  return lines;
}

function encodeText(text, encoding, bom) {
  if (encoding === "utf-8") {
    const body = Buffer.from(text, "utf8");
    return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
  }
  if (encoding === "utf-16le") {
    const body = Buffer.from(text, "utf16le");
    return bom ? Buffer.concat([Buffer.from([0xff, 0xfe]), body]) : body;
  }
  if (encoding === "utf-16be") {
    const le = Buffer.from(text, "utf16le");
    const be = Buffer.alloc(le.length);
    for (let i = 0; i < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i]; }
    return bom ? Buffer.concat([Buffer.from([0xfe, 0xff]), be]) : be;
  }
  const buf = iconv.encode(text, encoding);
  const back = iconv.decode(buf, encoding);
  if (back !== text) throw new Error(`text not representable in ${encoding}`);
  return buf;
}

/**
 * Reference UTF-8 check, written independently of lib/data/csv/encoding.ts: walks code points by the
 * RFC 3629 table and returns the start offsets of invalid sequences (maximal-subpart rule, as the
 * WHATWG decoder replaces them).
 */
export function invalidUtf8Starts(bytes) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    let len = 0, min = 0x80, max = 0xbf;
    if (b <= 0x7f) { i++; continue; }
    if (b >= 0xc2 && b <= 0xdf) len = 1;
    else if (b === 0xe0) { len = 2; min = 0xa0; }
    else if (b >= 0xe1 && b <= 0xec) len = 2;
    else if (b === 0xed) { len = 2; max = 0x9f; }
    else if (b >= 0xee && b <= 0xef) len = 2;
    else if (b === 0xf0) { len = 3; min = 0x90; }
    else if (b >= 0xf1 && b <= 0xf3) len = 3;
    else if (b === 0xf4) { len = 3; max = 0x8f; }
    else { out.push(i); i++; continue; }
    let j = 1, ok = true;
    for (; j <= len; j++) {
      const c = bytes[i + j];
      const lo = j === 1 ? min : 0x80, hi = j === 1 ? max : 0xbf;
      if (c === undefined || c < lo || c > hi) { ok = false; break; }
    }
    if (ok) i += len + 1;
    else { out.push(i); i += j; }
  }
  return out;
}

/** Count of well-formed multi-byte UTF-8 sequences (ground truth for the mixed-encoding guess). */
function validMultibyteCount(bytes) {
  const bad = new Set(invalidUtf8Starts(bytes));
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0xc2 && b <= 0xf4 && !bad.has(i)) n++;
  }
  return n;
}

// ---------- expected issues ----------
function headerIssues(header) {
  const seen = new Map(); const dups = []; const blanks = [];
  header.forEach((h, i) => {
    if (h.trim() === "") { blanks.push(i + 1); return; }
    if (seen.has(h) && !dups.includes(h)) dups.push(h);
    seen.set(h, i);
  });
  return { duplicateHeaders: dups, blankHeaders: blanks };
}
const isBlankRecord = (rec) => rec.length === 1 && rec[0] === "";
function firstRagged(records) {
  const k = records[0].length;
  for (let i = 1; i < records.length; i++) {
    if (k >= 2 && isBlankRecord(records[i])) continue;
    if (records[i].length !== k) return i + 1; // 1-based record number (header = 1)
  }
  return null;
}
function trailingDelimiter(records) {
  return records.length > 1 && records.every((r) => r.length > 1 && r[r.length - 1] === "");
}
/**
 * The 06E issue model, computed from the ground-truth records. When every row ends with a delimiter, the
 * trailing-delimiter issue explains the empty, unnamed last column, so that column isn't listed again
 * under blank headers or empty columns (the same rule as lib/data/csv/issues.ts).
 */
export function expectedIssues(records, { header = true } = {}) {
  if (!records.length) {
    return { ragged: null, duplicateHeaders: [], blankHeaders: [], mixedLineEndings: false, mixedLineEndingsRow: null,
      trailingDelimiter: false, unbalancedQuote: null, blankRows: null, emptyColumns: [], strayQuote: null, invalidUtf8: null };
  }
  const k = records[0].length;
  const trailing = trailingDelimiter(records);
  const hi = header ? headerIssues(records[0]) : { duplicateHeaders: [], blankHeaders: [] };
  if (trailing) hi.blankHeaders = hi.blankHeaders.filter((c) => c !== k);
  let blankRows = null;
  if (k >= 2) for (let i = 1; i < records.length; i++) if (isBlankRecord(records[i])) { blankRows = i + 1; break; }
  const data = records.slice(header ? 1 : 0).filter((r) => !(k >= 2 && isBlankRecord(r)));
  const maxCols = Math.max(k, ...data.map((r) => r.length));
  const emptyColumns = [];
  if (data.length) {
    for (let c = 0; c < maxCols; c++) {
      if (trailing && c === k - 1) continue;
      if (data.every((r) => (r[c] ?? "").trim() === "")) emptyColumns.push(c + 1);
    }
  }
  return {
    ragged: firstRagged(records), ...hi, mixedLineEndings: false, mixedLineEndingsRow: null,
    trailingDelimiter: trailing, unbalancedQuote: null, blankRows, emptyColumns, strayQuote: null, invalidUtf8: null,
  };
}

// ---------- cases ----------
export function buildCases(seed) {
  const root = makeRng(seed);
  const cases = [];
  const add = (c) => {
    const rec = c.records;
    const ser = { delimiter: c.delimiter, eol: EOL[c.lineEnding] ?? "\n", quoteAll: c.quoteAll, eolPerRecord: c.eolPerRecord };
    const text = c.rawText ?? serialize(rec, ser);
    let bytes = encodeText(text, c.encoding ?? "utf-8", c.bom ?? false);
    if (c.patchBytes) bytes = c.patchBytes(bytes);
    const enc = c.encoding ?? "utf-8";
    const issues = { ...expectedIssues(rec, { header: c.header !== false }), ...(c.issues ?? {}) };
    // What a first pass that reads the bytes as UTF-8 must report (not run for UTF-16 files).
    const bomLen = c.bom ? (enc === "utf-8" ? 3 : 2) : 0;
    const invalid = enc.startsWith("utf-16") ? [] : invalidUtf8Starts(bytes.subarray(bomLen)).map((o) => o + bomLen);
    issues.invalidUtf8 = invalid.length ? invalid[0] : null;
    issues.invalidUtf8Row = !invalid.length ? null
      : c.issues?.invalidUtf8Row ?? (c.rawText || c.patchBytes ? null : rowAtByte(rec, ser, enc, bomLen, invalid[0]));
    cases.push({
      id: c.id, class: c.class, core: !!c.core, rfcValid: c.rfcValid !== false, added: c.added ?? S7_GENERATOR_VERSION,
      encoding: c.encoding ?? "utf-8", bom: !!c.bom,
      expectEncoding: c.expectEncoding ?? { label: c.encoding ?? "utf-8", confidence: "certain" },
      delimiter: c.delimiter, lineEnding: c.lineEnding ?? null,
      header: c.header ?? (rec.length ? true : null),
      records: rec, recordCount: rec.length, checksum: checksumRecords(rec),
      recordLines: c.rawText || c.patchBytes ? (c.recordLines ?? null) : recordStartLines(rec, ser),
      invalidUtf8Count: invalid.length,
      validMultibyte: enc.startsWith("utf-16") ? null : validMultibyteCount(bytes.subarray(bomLen)),
      issues, bytes, notes: c.notes ?? "",
    });
  };

  // ===== S7 cases (s7-1.0.0). Do not change: their bytes are pinned by sha256. =====
  // 1. delimiter × line ending, clean text (the "unambiguous" core)
  for (const [dn, d] of Object.entries(DELIMS)) for (const le of ["LF", "CRLF", "CR"]) {
    const rng = root.fork(`base-${dn}-${le}`);
    add({ id: `base_${dn}_${le}`, class: "delimiter×eol", core: true, delimiter: d, lineEnding: le, records: baseTable(rng) });
  }
  // 2. decimal comma
  for (const le of ["LF", "CRLF"]) {
    const rng = root.fork(`deccomma-${le}`);
    add({ id: `deccomma_semicolon_${le}`, class: "decimal comma + semicolon", delimiter: ";", lineEnding: le, records: baseTable(rng, { decimalComma: true }) });
  }
  { const rng = root.fork("deccomma-quoted");
    add({ id: "deccomma_comma_quoted", class: "decimal comma, comma-delimited (quoted)", delimiter: ",", lineEnding: "CRLF", records: baseTable(rng, { decimalComma: true }) }); }
  // 3. quoted delimiters
  for (const [dn, d] of Object.entries(DELIMS)) {
    const rng = root.fork(`qdelim-${dn}`);
    const recs = injectIntoText(rng, baseTable(rng), (r, t) => `${t}${d} ${r.pick(WORDS)}`);
    add({ id: `quoted_delimiter_${dn}`, class: "quoted delimiters", delimiter: d, lineEnding: "LF", records: recs });
  }
  // 4. quoted newlines
  { const rng = root.fork("qnl-crlf");
    add({ id: "quoted_newline_in_crlf_file", class: "quoted newlines", delimiter: ",", lineEnding: "CRLF",
      records: injectIntoText(rng, baseTable(rng), (r, t) => `${t}${r.chance(0.5) ? "\n" : "\r\n"}${r.pick(WORDS)}`) }); }
  { const rng = root.fork("qnl-lf");
    add({ id: "quoted_newline_in_lf_file", class: "quoted newlines", delimiter: ";", lineEnding: "LF",
      records: injectIntoText(rng, baseTable(rng), (r, t) => `${t}\r\n${r.pick(WORDS)}`) }); }
  // 5. doubled quotes
  for (const [dn, d] of [["comma", ","], ["tab", "\t"]]) {
    const rng = root.fork(`dq-${dn}`);
    add({ id: `doubled_quotes_${dn}`, class: "doubled quotes", delimiter: d, lineEnding: "CRLF",
      records: injectIntoText(rng, baseTable(rng), (r, t) => `${t} "${r.pick(WORDS)}" size 5"`) });
  }
  // 6. mixed line endings
  { const rng = root.fork("mixed-eol"); const recs = baseTable(rng, { nrow: 40 });
    const per = recs.map((_, i) => (i % 3 === 2 ? "\n" : "\r\n"));
    add({ id: "mixed_line_endings_comma", class: "mixed line endings", delimiter: ",", lineEnding: "mixed", records: recs, eolPerRecord: per,
      issues: { mixedLineEndings: true, mixedLineEndingsRow: 3 }, notes: "records end CRLF except every third, which ends LF" }); }
  // 7. BOMs
  for (const [dn, d] of [["comma", ","], ["semicolon", ";"], ["tab", "\t"]]) {
    const rng = root.fork(`bom8-${dn}`);
    add({ id: `bom_utf8_${dn}`, class: "UTF-8 BOM", delimiter: d, lineEnding: "CRLF", encoding: "utf-8", bom: true, records: baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY] }) });
  }
  for (const [dn, d] of [["comma", ","], ["tab", "\t"]]) {
    const rng = root.fork(`bom16le-${dn}`);
    add({ id: `bom_utf16le_${dn}`, class: "UTF-16LE BOM", delimiter: d, lineEnding: "CRLF", encoding: "utf-16le", bom: true, records: baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY] }) });
  }
  { const rng = root.fork("bom16be");
    add({ id: "bom_utf16be_comma", class: "UTF-16BE BOM", delimiter: ",", lineEnding: "LF", encoding: "utf-16be", bom: true, records: baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY] }) }); }
  // 8. Windows-1252 (fallback expected)
  for (const [dn, d] of [["comma", ","], ["semicolon", ";"], ["tab", "\t"]]) {
    const rng = root.fork(`cp1252-${dn}`);
    add({ id: `cp1252_${dn}`, class: "windows-1252 accents", delimiter: d, lineEnding: "CRLF", encoding: "windows-1252",
      expectEncoding: { label: "windows-1252", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...LATIN1_WORDS, ...CP1252_ONLY] }) });
  }
  // 9. Encodings that must come out uncertain
  { const rng = root.fork("latin2");
    add({ id: "iso88592_semicolon", class: "ISO-8859-2 (must be uncertain)", delimiter: ";", lineEnding: "CRLF", encoding: "iso-8859-2",
      expectEncoding: { label: "not-utf-8", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...LATIN2_WORDS] }) }); }
  { const rng = root.fork("sjis");
    add({ id: "shiftjis_comma", class: "Shift_JIS (must be uncertain)", delimiter: ",", lineEnding: "CRLF", encoding: "shift_jis",
      expectEncoding: { label: "not-utf-8", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...SJIS_WORDS] }) }); }
  // 10. plain ASCII and UTF-8 without BOM
  { const rng = root.fork("ascii"); add({ id: "ascii_only_comma", class: "ASCII only", core: true, delimiter: ",", lineEnding: "LF", records: baseTable(rng) }); }
  { const rng = root.fork("utf8nobom"); add({ id: "utf8_nobom_comma", class: "UTF-8 multibyte, no BOM", delimiter: ",", lineEnding: "LF", records: baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY] }) }); }
  // 11. ragged rows
  { const rng = root.fork("ragged-short"); const recs = baseTable(rng, { ncol: 5 }); recs[6] = recs[6].slice(0, 4);
    add({ id: "ragged_short_comma", class: "ragged rows", delimiter: ",", lineEnding: "LF", records: recs }); }
  { const rng = root.fork("ragged-long"); const recs = baseTable(rng, { ncol: 5 }); recs[11] = [...recs[11], "extra"]; recs[20] = [...recs[20], "extra", "more"];
    add({ id: "ragged_long_semicolon", class: "ragged rows", delimiter: ";", lineEnding: "CRLF", records: recs }); }
  { const rng = root.fork("ragged-mixed"); const recs = baseTable(rng, { ncol: 6 }); recs[3] = recs[3].slice(0, 5); recs[9] = [...recs[9], "x"];
    add({ id: "ragged_mixed_tab", class: "ragged rows", delimiter: "\t", lineEnding: "LF", records: recs }); }
  // 12. duplicate / blank headers
  { const rng = root.fork("dup-comma"); const recs = baseTable(rng, { ncol: 5 }); recs[0][2] = "name";
    add({ id: "duplicate_header_comma", class: "duplicate headers", delimiter: ",", lineEnding: "LF", records: recs }); }
  { const rng = root.fork("dup-pipe"); const recs = baseTable(rng, { ncol: 6 }); recs[0][4] = "id";
    add({ id: "duplicate_header_pipe", class: "duplicate headers", delimiter: "|", lineEnding: "CRLF", records: recs }); }
  { const rng = root.fork("blank-comma"); const recs = baseTable(rng, { ncol: 5 }); recs[0][3] = "";
    add({ id: "blank_header_comma", class: "blank headers", delimiter: ",", lineEnding: "CRLF", records: recs }); }
  { const rng = root.fork("blank-semi"); const recs = baseTable(rng, { ncol: 6 }); recs[0][1] = ""; recs[0][5] = " ";
    add({ id: "blank_header_semicolon", class: "blank headers", delimiter: ";", lineEnding: "LF", records: recs }); }
  { const rng = root.fork("dupblank-tab"); const recs = baseTable(rng, { ncol: 6 }); recs[0][2] = ""; recs[0][4] = "city";
    add({ id: "duplicate_and_blank_header_tab", class: "duplicate + blank headers", delimiter: "\t", lineEnding: "LF", records: recs }); }
  // 13. trailing delimiter on every record
  { const rng = root.fork("trail"); const recs = baseTable(rng, { ncol: 5 }).map((r) => [...r, ""]);
    add({ id: "trailing_delimiter_comma", class: "trailing delimiter", delimiter: ",", lineEnding: "CRLF", records: recs }); }
  // 14. unbalanced quote (malformed): record 12 opens a quote that never closes
  { const rng = root.fork("unbal"); const recs = baseTable(rng, { ncol: 5, nrow: 30 });
    const good = serialize(recs, { delimiter: ",", eol: "\n" }).split("\n");
    const lines = good.slice(0, -1); // drop final empty after last \n
    lines[11] = lines[11].replace(/,([^,]*)$/, ',"$1');
    add({ id: "unbalanced_quote_comma", class: "unbalanced quote (malformed)", rfcValid: false, delimiter: ",", lineEnding: "LF", records: recs,
      rawText: lines.join("\n") + "\n", issues: { unbalancedQuote: 12, ragged: null, emptyColumns: [] },
      recordLines: recs.slice(0, 12).map((_, i) => i + 1),
      notes: "record 12's last field opens a quote that never closes; cell fidelity not scored; recordLines covers records 1-12" }); }
  // 15. single column, tiny files, header only, empty
  { const rng = root.fork("single"); const recs = [["value"], ...Array.from({ length: 30 }, () => [phrase(rng)])];
    add({ id: "single_column", class: "single column (no delimiter)", delimiter: null, lineEnding: "LF", records: recs }); }
  { const rng = root.fork("tiny-c"); add({ id: "tiny_two_records_comma", class: "tiny file", delimiter: ",", lineEnding: "LF", records: baseTable(rng, { ncol: 4, nrow: 1 }) }); }
  { const rng = root.fork("tiny-s"); add({ id: "tiny_two_records_semicolon", class: "tiny file", delimiter: ";", lineEnding: "CRLF", records: baseTable(rng, { ncol: 4, nrow: 1 }) }); }
  { add({ id: "header_only_comma", class: "header only", delimiter: ",", lineEnding: "LF", records: [HEADERS.slice(0, 5)] }); }
  { add({ id: "empty_file", class: "empty file", delimiter: null, lineEnding: null, records: [], rawText: "" }); }
  // 16. delimiter characters inside unquoted text
  { const rng = root.fork("tab-commas"); add({ id: "tab_with_commas_in_text", class: "other delimiters in unquoted text", delimiter: "\t", lineEnding: "LF",
      records: injectIntoText(rng, baseTable(rng), (r, t) => `${t}, ${r.pick(WORDS)}`, 2) }); }
  { const rng = root.fork("pipe-commas"); add({ id: "pipe_with_commas_in_text", class: "other delimiters in unquoted text", delimiter: "|", lineEnding: "CRLF",
      records: injectIntoText(rng, baseTable(rng), (r, t) => `${t}, ${r.pick(WORDS)}`, 2) }); }
  { const rng = root.fork("semi-commas"); add({ id: "semicolon_with_commas_in_text", class: "other delimiters in unquoted text", delimiter: ";", lineEnding: "LF",
      records: injectIntoText(rng, baseTable(rng), (r, t) => `${r.pick(WORDS)}, ${t}`, 2) }); }
  // 17. everything quoted
  { const rng = root.fork("quoteall"); add({ id: "quote_all_comma", class: "every field quoted", delimiter: ",", lineEnding: "CRLF", quoteAll: true, records: baseTable(rng) }); }

  // ===== 06E cases (06e-1.0.0), appended after S7's =====
  const added = GENERATOR_VERSION;
  // 18. more encodings that must come out uncertain, and UTF-16 without a BOM
  { const rng = root.fork("06e-gbk");
    add({ id: "gbk_comma", class: "GBK (must be uncertain)", added, delimiter: ",", lineEnding: "CRLF", encoding: "gbk",
      expectEncoding: { label: "not-utf-8", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...GBK_WORDS] }) }); }
  { const rng = root.fork("06e-cp1251");
    add({ id: "cp1251_semicolon", class: "windows-1251 Cyrillic (must be uncertain)", added, delimiter: ";", lineEnding: "CRLF", encoding: "windows-1251",
      expectEncoding: { label: "not-utf-8", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...CP1251_WORDS] }) }); }
  { const rng = root.fork("06e-u16le-nobom");
    add({ id: "utf16le_nobom_comma", class: "UTF-16LE without a BOM (guess, must be confirmed)", added, delimiter: ",", lineEnding: "CRLF", encoding: "utf-16le",
      expectEncoding: { label: "utf-16le", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY] }) }); }
  { const rng = root.fork("06e-u16be-nobom");
    add({ id: "utf16be_nobom_tab", class: "UTF-16BE without a BOM (guess, must be confirmed)", added, delimiter: "\t", lineEnding: "LF", encoding: "utf-16be",
      expectEncoding: { label: "utf-16be", confidence: "fallback" }, records: baseTable(rng, { pool: [...WORDS, ...LATIN1_WORDS] }) }); }
  // 19. UTF-8 with stray bytes from another encoding
  { const rng = root.fork("06e-bom-invalid"); const recs = baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY], nrow: 30 });
    // Ground truth is what UTF-8 decoding gives (U+FFFD per invalid byte): mixed files are reported, not repaired.
    recs[9][1] = "caf\ufffd r\ufffdsum\ufffd";
    add({ id: "bom_utf8_invalid_bytes", class: "UTF-8 BOM with invalid bytes (mixed)", added, delimiter: ",", lineEnding: "CRLF", encoding: "utf-8", bom: true,
      records: recs, expectEncoding: { label: "utf-8", confidence: "fallback" },
      // The accented cell of record 10 is written as windows-1252 bytes (0xE9) inside an otherwise UTF-8 file.
      patchBytes: (b) => replaceUtf8WithBytes(b, recs[9][1], Buffer.from("caf\u00e9 r\u00e9sum\u00e9", "latin1")),
      recordLines: recordStartLines(recs, { delimiter: "," }),
      issues: { invalidUtf8Row: 10 }, notes: "record 10's second cell holds windows-1252 bytes; the rest is valid UTF-8 with a BOM" }); }
  { const rng = root.fork("06e-mixed-enc"); const recs = baseTable(rng, { pool: [...WORDS, ...UTF8_ONLY], nrow: 40 });
    recs[21][1] = "na\ufffdve";
    add({ id: "utf8_with_cp1252_bytes", class: "UTF-8 with a few windows-1252 bytes (mixed)", added, delimiter: ",", lineEnding: "LF",
      records: recs, expectEncoding: { label: "utf-8", confidence: "fallback" },
      patchBytes: (b) => replaceUtf8WithBytes(b, recs[21][1], Buffer.from("na\u00efve", "latin1")),
      recordLines: recordStartLines(recs, { delimiter: "," }),
      issues: { invalidUtf8Row: 22 }, notes: "record 22's second cell holds a windows-1252 byte (0xEF); the rest is valid UTF-8 with multi-byte text" }); }
  { const rng = root.fork("06e-invalid-late"); const recs = baseTable(rng, { ncol: 6, nrow: 1700, pool: [...WORDS, ...UTF8_ONLY] });
    // Pick the first record that starts after byte 70,000, so the bad byte is past the 64 KiB sample.
    const starts = []; let pos = 0;
    for (const r of recs) { starts.push(pos); pos += Buffer.byteLength(serializeRecord(r, ",", false) + "\n"); }
    const ri = starts.findIndex((s) => s > 70_000);
    recs[ri][1] = `${recs[ri][1]} \ufffd`;
    add({ id: "utf8_invalid_byte_late", class: "UTF-8 with one invalid byte after the 64 KiB sample", added, delimiter: ",", lineEnding: "LF",
      records: recs, expectEncoding: { label: "utf-8", confidence: "fallback" }, issues: { invalidUtf8Row: ri + 1 },
      patchBytes: (b) => replaceUtf8WithBytes(b, recs[ri][1], Buffer.concat([Buffer.from(recs[ri][1].slice(0, -1), "utf8"), Buffer.from([0xff])]), starts[ri]),
      recordLines: recordStartLines(recs, { delimiter: "," }),
      notes: `record ${ri + 1}'s second cell ends in a lone 0xFF byte; decoded as UTF-8 it becomes U+FFFD (the ground truth)` }); }
  // 20. header detection, blank rows, empty columns, stray quotes, padded cells, lone CRs inside quotes
  { const rng = root.fork("06e-noheader"); const recs = [];
    for (let r = 0; r < 25; r++) recs.push([String(r + 1), amount(rng, false), isoDate(rng), String(rng.int(0, 500))]);
    add({ id: "no_header_numeric_comma", class: "no header row (numbers and dates only)", added, header: false, delimiter: ",", lineEnding: "LF", records: recs }); }
  { const rng = root.fork("06e-blank-rows"); const recs = baseTable(rng, { ncol: 5, nrow: 30 });
    recs.splice(8, 0, [""]); recs.splice(20, 0, [""], [""]);
    add({ id: "blank_rows_comma", class: "blank rows", added, delimiter: ",", lineEnding: "CRLF", records: recs }); }
  { const rng = root.fork("06e-empty-col"); const recs = baseTable(rng, { ncol: 6, nrow: 25 });
    for (let r = 1; r < recs.length; r++) recs[r][3] = r % 4 === 0 ? "  " : "";
    add({ id: "empty_column_semicolon", class: "empty column", added, delimiter: ";", lineEnding: "LF", records: recs }); }
  { const rng = root.fork("06e-stray"); const recs = baseTable(rng, { ncol: 5, nrow: 20 });
    recs[7][1] = '15" screen'; recs[13][2] = 'say "hi" now';
    // Written by hand, not by serialize(): these quotes stay unquoted, as some exporters write them.
    const raw = recs.map((r) => r.join(",")).join("\n") + "\n";
    add({ id: "stray_quote_comma", class: "quote marks inside unquoted cells", added, rfcValid: false, delimiter: ",", lineEnding: "LF", records: recs,
      rawText: raw, issues: { strayQuote: 8 }, recordLines: recs.map((_, i) => i + 1),
      notes: "records 8 and 14 hold quote marks inside unquoted cells; the tokenizer keeps them as text" }); }
  { const rng = root.fork("06e-padded"); const recs = baseTable(rng, { ncol: 5, nrow: 20 });
    for (let r = 1; r < recs.length; r += 2) { recs[r][1] = `  ${recs[r][1]} `; recs[r][2] = `\t${recs[r][2]}`; }
    add({ id: "whitespace_padded_comma", class: "spaces and tabs around cells", added, delimiter: ",", lineEnding: "LF", records: recs }); }
  { const rng = root.fork("06e-quoted-cr"); const recs = injectIntoText(rng, baseTable(rng, { ncol: 5 }), (r, t) => `${t}\r${r.pick(WORDS)}\r\r${r.pick(WORDS)}`);
    add({ id: "quoted_lone_cr_in_lf_file", class: "lone CRs inside quoted cells", added, delimiter: ",", lineEnding: "LF", records: recs }); }
  return cases;
}

/** Record (1-based) that contains byte `offset`, from each serialized record's encoded length. */
function rowAtByte(records, ser, encoding, bomLen, offset) {
  let pos = bomLen;
  for (let i = 0; i < records.length; i++) {
    const e = ser.eolPerRecord ? ser.eolPerRecord[i] : ser.eol;
    const piece = serializeRecord(records[i], ser.delimiter ?? "", ser.quoteAll) + e;
    const len = encodeText(piece, encoding, false).length;
    if (offset < pos + len) return i + 1;
    pos += len;
  }
  return null;
}

/** Replace the first UTF-8 occurrence of `text` at or after `from` with `bytes`. */
function replaceUtf8WithBytes(buf, text, bytes, from = 0) {
  const needle = Buffer.from(text, "utf8");
  const at = buf.indexOf(needle, from);
  if (at < 0) throw new Error(`patch target not found: ${text}`);
  return Buffer.concat([buf.subarray(0, at), bytes, buf.subarray(at + needle.length)]);
}

// ---------- large files ----------
// Streams a UTF-8, comma-delimited, CRLF file of about `mib` MiB and returns its ground truth.
export async function writeLarge(file, mib, seed) {
  const rng = makeRng(seed ^ (mib * 7919));
  const target = mib * 1024 * 1024;
  const header = ["id", "name", "note", "amount", "date", "city", "code", "status"];
  const out = fs.createWriteStream(file);
  const hash = createHash("sha256");
  let bytes = 0, records = 0, fields = 0, h = FNV_OFFSET, buf = "", bufBytes = 0;
  const pool = [...WORDS, ...UTF8_ONLY, ...LATIN1_WORDS];
  const emit = (rec) => {
    for (let i = 0; i < rec.length; i++) { if (i) h = fnvUpdate(h, "\u001f"); h = fnvUpdate(h, rec[i]); }
    h = fnvUpdate(h, "\u001e");
    records++; fields += rec.length;
    const line = serialize([rec], { delimiter: ",", eol: "\r\n" });
    buf += line; bufBytes += Buffer.byteLength(line);
  };
  const flush = async () => {
    const chunk = Buffer.from(buf, "utf8"); buf = ""; bufBytes = 0; bytes += chunk.length; hash.update(chunk);
    if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
  };
  emit(header);
  let id = 0;
  while (bytes + bufBytes < target) {
    id++;
    let note = phrase(rng, pool, rng.int(2, 6));
    if (id % 50 === 0) note += `\r\n${rng.pick(pool)}`;          // quoted newline
    if (id % 7 === 0) note += `, ${rng.pick(WORDS)}`;            // quoted delimiter
    if (id % 31 === 0) note += ` "${rng.pick(WORDS)}"`;           // doubled quotes
    emit([String(id), phrase(rng, pool, 1), note, amount(rng, false), isoDate(rng), rng.pick(pool), `C-${rng.int(1000, 9999)}`, rng.pick(["open", "closed", "pending"])]);
    if (buf.length > 1 << 20) await flush();
  }
  await flush();
  await new Promise((r) => out.end(r));
  return { file: path.basename(file), mib, bytes, records, fields, checksum: h >>> 0, sha256: hash.digest("hex"),
    encoding: "utf-8", bom: false, delimiter: ",", lineEnding: "CRLF" };
}

// ---------- CLI ----------
async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith("--") ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
  const seed = Number(args.seed ?? 20261005);
  const outDir = args.out ?? "out/corpus";
  fs.mkdirSync(outDir, { recursive: true });
  const cases = buildCases(seed);
  const manifest = { generator: GENERATOR_VERSION, seed, created: "deterministic", cases: [], large: [] };
  for (const c of cases) {
    const file = `${c.id}.csv`;
    fs.writeFileSync(path.join(outDir, file), c.bytes);
    const { bytes, ...rest } = c;
    manifest.cases.push({ file, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, ...rest });
  }
  if (args.large) for (const mib of String(args.large).split(",").map(Number)) {
    manifest.large.push(await writeLarge(path.join(outDir, `large_${mib}mib.csv`), mib, seed));
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1));
  console.log(`${cases.length} cases${manifest.large.length ? ` + ${manifest.large.length} large files` : ""} → ${outDir}`);
}
if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) main();
