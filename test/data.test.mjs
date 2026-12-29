// Data format (13 Task 4): dictionary ↔ schema ↔ raw columns, CSV ↔ JSON parity, summary rounding,
// facts, env redaction, and the JavaScript readers on a few cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Ajv from "ajv";
import { toCsv, parseCsv } from "../harness/csv.mjs";
import { pct, facts, summaryRows, isExact } from "../harness/summarize.mjs";
import { collectEnv } from "../harness/env.mjs";
import { RAW_COLUMNS, ALL_READERS } from "../harness/run.mjs";
import { whatwgDecode, readGft, readPapaparse, GFT_AVAILABLE } from "../harness/readers/node_readers.mjs";
import { buildCase, caseSpecs, DEFAULT_SEED } from "../corpus/generate.mjs";
import { scoreRead } from "../harness/score.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const dictionary = JSON.parse(fs.readFileSync(path.join(ROOT, "dictionary.json"), "utf8"));
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "schemas/raw-row.schema.json"), "utf8"));

function sampleRow(over = {}) {
  return {
    dataset_version: "1.0.0", run_id: "20261221T000000Z-abcdef0", case_id: "utf8_comma_none_lf_normal_ascii", corpus_file: "utf8_comma_none_lf_normal_ascii.csv",
    corpus_sha256: "0".repeat(64), engine: "pandas", engine_version: "3.1.2", os: "linux 6.8.0", pathway: "default", repeat: 1, set: "matrix",
    encoding: "utf-8", bom: false, delimiter: "comma", quoting: "none", line_ending: "LF", header_variant: "normal", script: "ascii", parsed: true,
    error_class: "", rows_read: 12, columns_read: 6, extra_blank_rows: 0, header_exact: true, shape_ok: true, cells_matched: 72, cells_total: 72,
    cells_exact: 1, markers_intact: true, mojibake: false, silent_wrong: false, shape_ok_trimmed: true, silent_wrong_trimmed: false,
    delimiter_detected: "", encoding_detected: "", ...over,
  };
}

test("every raw column is in the dictionary and the schema, in the same order", () => {
  assert.deepEqual(RAW_COLUMNS, dictionary.columns.map((c) => c.name));
  assert.deepEqual(schema.required, RAW_COLUMNS);
  assert.deepEqual(Object.keys(schema.properties), RAW_COLUMNS);
  for (const c of dictionary.columns) for (const k of ["type", "unit", "description", "allowed", "computed"]) assert.ok(k in c, `${c.name}.${k}`);
  const engines = dictionary.columns.find((c) => c.name === "engine").allowed;
  assert.deepEqual([...engines].sort(), [...ALL_READERS].sort());
});

test("the schema accepts a valid row and refuses a wrong one", () => {
  const validate = new Ajv({ allErrors: true }).compile(schema);
  assert.equal(validate(sampleRow()), true);
  assert.equal(validate(sampleRow({ extra: 1 })), false);
  assert.equal(validate(sampleRow({ engine: "excel" })), false);
  assert.equal(validate(sampleRow({ cells_matched: 73 })), false);
});

test("CSV and JSON hold identical rows (quotes, commas and line breaks survive)", () => {
  const rows = [sampleRow(), sampleRow({ error_class: 'a,"b"\r\nc', parsed: false, repeat: 2 })];
  const csv = toCsv(RAW_COLUMNS, rows);
  const back = parseCsv(csv);
  assert.deepEqual(back[0], RAW_COLUMNS);
  const asText = (v) => (typeof v === "boolean" ? (v ? "true" : "false") : String(v));
  assert.deepEqual(back.slice(1), rows.map((r) => RAW_COLUMNS.map((c) => asText(r[c]))));
  assert.ok(/^[\x20-\x7e\r\n]*$/.test(toCsv(RAW_COLUMNS, [sampleRow()])), "identifiers are ASCII");
});

test("a run's raw.csv and raw.json agree, when a run is present in out/", { skip: !fs.existsSync(path.join(ROOT, "out/smoke/raw.json")) }, () => {
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, "out/smoke/raw.json"), "utf8"));
  const csv = parseCsv(fs.readFileSync(path.join(ROOT, "out/smoke/raw.csv"), "utf8"));
  const asText = (v) => (typeof v === "boolean" ? (v ? "true" : "false") : String(v));
  assert.deepEqual(csv.slice(1), json.map((r) => RAW_COLUMNS.map((c) => asText(r[c]))));
});

// Every committed publishable run (results/<version>/): the checksums hold, CSV and JSON agree, every
// row fits the schema, and summary.json's facts and rows are what summarize.mjs computes from raw.json.
const RESULTS = path.join(ROOT, "results");
const committedRuns = fs.existsSync(RESULTS) ? fs.readdirSync(RESULTS).filter((d) => fs.existsSync(path.join(RESULTS, d, "summary.json"))) : [];
for (const version of committedRuns) {
  test(`results/${version}: checksums, CSV ↔ JSON, schema, facts and rows recompute`, async () => {
    const dir = path.join(RESULTS, version);
    const { createHash } = await import("node:crypto");
    const sums = fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((l) => l.split(/\s+/));
    assert.deepEqual(sums.map(([, f]) => f).sort(), ["dictionary.json", "env.json", "raw.csv", "raw.json", "summary.csv", "summary.json"]);
    for (const [hash, f] of sums) assert.equal(createHash("sha256").update(fs.readFileSync(path.join(dir, f))).digest("hex"), hash, f);
    const json = JSON.parse(fs.readFileSync(path.join(dir, "raw.json"), "utf8"));
    const csv = parseCsv(fs.readFileSync(path.join(dir, "raw.csv"), "utf8"));
    const asText = (v) => (typeof v === "boolean" ? (v ? "true" : "false") : String(v));
    assert.deepEqual(csv[0], RAW_COLUMNS);
    assert.deepEqual(csv.slice(1), json.map((r) => RAW_COLUMNS.map((c) => asText(r[c]))));
    const validate = new Ajv({ allErrors: true }).compile(schema);
    assert.equal(json.filter((r) => !validate(r)).length, 0);
    const summary = JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));
    assert.equal(summary.dataset_version, version);
    assert.equal(summary.publishable, true);
    assert.deepEqual(summary.facts, facts(json));
    assert.deepEqual(summary.rows, summaryRows(json));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "dictionary.json"), "utf8")), dictionary);
  });
}

test("pct rounds half away from zero to one decimal place", () => {
  assert.equal(pct(1, 3), 33.3);
  assert.equal(pct(2, 3), 66.7);
  assert.equal(pct(1, 8), 12.5);
  assert.equal(pct(1, 16), 6.3);
  assert.equal(pct(0, 5), 0);
  assert.equal(pct(3, 0), 0);
});

test("facts and summary rows count repeat 1 only", () => {
  const rows = [
    sampleRow(), sampleRow({ repeat: 2 }),
    sampleRow({ case_id: "b", silent_wrong: true, shape_ok: false, cells_matched: 60 }),
    sampleRow({ case_id: "c", parsed: false, error_class: "E", shape_ok: false, header_exact: false, cells_matched: 0 }),
  ];
  const f = facts(rows);
  assert.equal(f["corpus.cases"], 3);
  assert.equal(f["observations.count"], 3);
  assert.equal(f["pandas.parsed"], 2);
  assert.equal(f["pandas.failed"], 1);
  assert.equal(f["pandas.exact"], 1);
  assert.equal(f["pandas.silent_wrong"], 1);
  assert.equal(f["pandas.silent_wrong_pct"], 33.3);
  assert.equal(isExact(rows[0]), true);
  const all = summaryRows(rows).find((r) => r.factor === "all");
  assert.deepEqual([all.n, all.parsed, all.exact, all.silent_wrong], [3, 2, 1, 1]);
});

test("env.json holds no host name, user name or home path", () => {
  const env = collectEnv({ python: "python3-not-here", rscript: null, startedAt: "2026-12-21T00:00:00Z", protocolVersion: "x", harnessVersion: "x", generatorVersion: "x", seed: 1, corpusSumsSha256: "x", gftEngine: "x", readers: [], notRun: {} });
  const text = JSON.stringify(env);
  const user = os.userInfo().username;
  assert.equal(text.includes(os.hostname()), false);
  if (user.length > 3) assert.equal(text.includes(user), false);
  assert.equal(text.includes(os.homedir()), false);
});

test("WHATWG decode: a BOM picks the encoding and is removed; no BOM means UTF-8", () => {
  assert.equal(whatwgDecode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), "a");
  assert.equal(whatwgDecode(new Uint8Array([0xff, 0xfe, 0x61, 0x00])), "a");
  assert.equal(whatwgDecode(new Uint8Array([0xfe, 0xff, 0x00, 0x61])), "a");
  assert.equal(whatwgDecode(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), "caf\ufffd");
});

test("the JavaScript readers run on the real files and are scored (no expected result is asserted)", async () => {
  for (const id of ["utf8_comma_none_lf_normal_ascii", "utf16lebom_tab_newline_crlf_blank_emoji", "cp1252_semicolon_quotes_lf_duplicate_latin"]) {
    const c = buildCase(DEFAULT_SEED, caseSpecs().find((s) => s.id === id));
    // gft-csv only when GFT_CSV_CORE points at the core (it is not in this repository).
    for (const read of [...(GFT_AVAILABLE ? [await readGft(new Uint8Array(c.bytes))] : []), await readPapaparse(new Uint8Array(c.bytes))]) {
      const s = scoreRead(c, { parsed: true, ...read });
      assert.equal(s.cells_total, 72);
      assert.equal(typeof s.silent_wrong, "boolean");
    }
  }
});
