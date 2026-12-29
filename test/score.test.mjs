// Scoring rules (protocol.md, "Cell equality" and "Metrics").
import { test } from "node:test";
import assert from "node:assert/strict";
import { cellEqual, trailingBlankRows, scoreRead, delimiterName } from "../harness/score.mjs";
import { buildCase, caseSpecs, DEFAULT_SEED } from "../corpus/generate.mjs";

test("cell equality: strings, nulls, numbers, dates", () => {
  assert.equal(cellEqual(["str", "café"], "café", "text"), true);
  assert.equal(cellEqual(["str", "cafÃ©"], "café", "text"), false);
  assert.equal(cellEqual(["str", "974.20"], "974.20", "decimal", 974.2), true);
  assert.equal(cellEqual(["float", "974.2"], "974.20", "decimal", 974.2), true);
  assert.equal(cellEqual(["float", "974.2"], "974,20", "decimal", 974.2), true, "a decimal comma read as the same number is equal");
  assert.equal(cellEqual(["float", "97420"], "974,20", "decimal", 974.2), false);
  assert.equal(cellEqual(["int", "3"], "3", "integer", 3), true);
  assert.equal(cellEqual(["float", "3"], "3", "integer", 3), true);
  assert.equal(cellEqual(["int", "3"], "3", "text"), false, "a number in a text column is never equal");
  assert.equal(cellEqual(["null", ""], "", "text"), true);
  assert.equal(cellEqual(["null", ""], "alpha", "text"), false);
  assert.equal(cellEqual(["date", "2020-08-12"], "2020-08-12", "date"), true);
  assert.equal(cellEqual(["datetime", "2020-08-12T00:00:00"], "2020-08-12", "date"), true);
  assert.equal(cellEqual(["datetime", "2020-08-12T01:00:00"], "2020-08-12", "date"), false);
  assert.equal(cellEqual(["date", "2020-08-12"], "2020-08-12", "text"), false);
  assert.equal(cellEqual(["bool", "true"], "true", "text"), false);
  assert.equal(cellEqual(undefined, "x", "text"), false);
});

test("trailing blank rows", () => {
  assert.equal(trailingBlankRows([[["str", "a"]], [["str", ""]]]), 1);
  assert.equal(trailingBlankRows([[["str", "a"]], [["null", ""], ["str", ""]], [["str", ""]]]), 2);
  assert.equal(trailingBlankRows([[["str", ""]], [["str", "a"]]]), 0);
  assert.equal(trailingBlankRows([]), 0);
});

test("delimiter names are ASCII", () => {
  assert.equal(delimiterName(","), "comma");
  assert.equal(delimiterName("\t"), "tab");
  assert.equal(delimiterName("none"), "none");
  assert.equal(delimiterName(""), "");
  assert.equal(delimiterName("a"), "U+0061");
  assert.equal(delimiterName(" "), "U+0020");
});

const truth = buildCase(DEFAULT_SEED, caseSpecs().find((s) => s.id === "utf8_comma_quotes_crlf_normal_latin"));
const asRead = (records) => ({ parsed: true, header: records[0].map((h) => ["str", h]), rows: records.slice(1).map((r) => r.map((x) => ["str", x])), detected: {} });

test("a perfect read is exact on every metric", () => {
  const s = scoreRead(truth, asRead([truth.headerRow, ...truth.rows]));
  assert.deepEqual([s.parsed, s.shape_ok, s.header_exact, s.cells_matched, s.cells_exact, s.markers_intact, s.mojibake, s.silent_wrong], [true, true, true, 72, 1, true, false, false]);
});

test("a trailing blank record: silent_wrong, but not silent_wrong_trimmed", () => {
  const s = scoreRead(truth, asRead([truth.headerRow, ...truth.rows, [""]]));
  assert.equal(s.extra_blank_rows, 1);
  assert.equal(s.shape_ok, false);
  assert.equal(s.silent_wrong, true);
  assert.equal(s.shape_ok_trimmed, true);
  assert.equal(s.silent_wrong_trimmed, false);
});

test("a header taken as data shifts every row: silent_wrong", () => {
  const read = { parsed: true, header: truth.headerRow.map((_, i) => ["str", `column${i}`]), rows: [truth.headerRow, ...truth.rows].map((r) => r.map((x) => ["str", x])), detected: {} };
  const s = scoreRead(truth, read);
  assert.equal(s.shape_ok, false);
  assert.equal(s.header_exact, false);
  assert.equal(s.silent_wrong, true);
  assert.equal(s.markers_intact, true, "markers are found wherever they landed");
  assert.equal(s.mojibake, false);
});

test("renamed duplicate headers change header_exact only", () => {
  const header = [...truth.headerRow];
  header[5] = `${header[5]}.1`;
  const s = scoreRead(truth, asRead([header, ...truth.rows]));
  assert.equal(s.header_exact, false);
  assert.equal(s.silent_wrong, false);
});

test("mangled accents: mojibake and silent_wrong", () => {
  const mangle = (x) => Buffer.from(x, "utf8").toString("latin1");
  const s = scoreRead(truth, asRead([truth.headerRow, ...truth.rows.map((r) => r.map(mangle))]));
  assert.equal(s.mojibake, true);
  assert.equal(s.silent_wrong, true);
  assert.ok(s.cells_matched < 72);
});

test("an error is not silent", () => {
  const s = scoreRead(truth, { parsed: false, error: "builtins.UnicodeDecodeError", header: [], rows: [], detected: {} });
  assert.deepEqual([s.parsed, s.error_class, s.silent_wrong, s.mojibake, s.cells_matched], [false, "builtins.UnicodeDecodeError", false, false, 0]);
});

test("typed values: numbers and dates count as equal", () => {
  const read = asRead([truth.headerRow, ...truth.rows]);
  read.rows = read.rows.map((r, i) => [["int", String(i + 1)], r[1], r[2], ["float", String(truth.typed[i].amount)], ["date", truth.rows[i][4]], r[5]]);
  assert.equal(scoreRead(truth, read).cells_matched, 72);
});
