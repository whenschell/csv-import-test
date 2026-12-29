// Corpus: determinism, the pinned checksums, the matrix, and a round trip of every file through a
// reference parser that is independent of every reader under test.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import iconv from "iconv-lite";
import { buildCorpus, caseSpecs, sumsText, SUMS_FILE, DEFAULT_SEED, MARKERS, DATA_ROWS, COLUMNS } from "../corpus/generate.mjs";
import { parseCsv } from "../harness/csv.mjs";

const corpus = buildCorpus(DEFAULT_SEED);

test("same seed, same bytes: two builds agree and match corpus/SHA256SUMS", () => {
  const again = buildCorpus(DEFAULT_SEED);
  assert.equal(sumsText(again), sumsText(corpus));
  assert.equal(sumsText(corpus), fs.readFileSync(SUMS_FILE, "utf8"));
});

test("another seed gives other bytes", () => {
  assert.notEqual(sumsText(buildCorpus(DEFAULT_SEED + 1)), sumsText(corpus));
});

test("the matrix: 1,344 matrix cases + 112 decimal-comma cases, unique ids", () => {
  const specs = caseSpecs();
  assert.equal(specs.length, 1456);
  assert.equal(specs.filter((s) => s.set === "matrix").length, 1344);
  assert.equal(specs.filter((s) => s.set === "decimal-comma").length, 112);
  assert.equal(new Set(specs.map((s) => s.id)).size, specs.length);
  // Windows-1252 has no CJK or emoji, so those cells don't exist.
  assert.equal(specs.filter((s) => s.enc === "cp1252" && (s.marker === "cjk" || s.marker === "emoji")).length, 0);
});

function decode(c) {
  if (c.encoding === "utf-16le") { assert.deepEqual([...c.bytes.subarray(0, 2)], [0xff, 0xfe]); return c.bytes.subarray(2).toString("utf16le"); }
  if (c.encoding === "windows-1252") return iconv.decode(c.bytes, "windows-1252");
  if (c.bom) { assert.deepEqual([...c.bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); return c.bytes.subarray(3).toString("utf8"); }
  return c.bytes.toString("utf8");
}

test("every file parses back to its ground truth with the reference RFC 4180 parser", () => {
  for (const c of corpus) {
    const text = decode(c);
    const eol = c.lineEnding === "CRLF" ? "\r\n" : "\n";
    assert.ok(text.endsWith(eol), `${c.id} ends with its line ending`);
    const recs = parseCsv(text, c.delimiter);
    assert.deepEqual(recs, [c.headerRow, ...c.rows], c.id);
    assert.equal(c.rows.length, DATA_ROWS);
    assert.ok(c.rows.every((r) => r.length === COLUMNS.length));
  }
});

test("line endings: CRLF files hold no bare LF outside quoted cells, LF files no CR outside them", () => {
  for (const c of corpus.filter((x) => x.quoting !== "newline")) {
    const text = decode(c);
    if (c.lineEnding === "CRLF") assert.equal(text.replace(/\r\n/g, "").includes("\n"), false, c.id);
    else assert.equal(text.includes("\r"), false, c.id);
  }
});

test("quoting levels put what they say in the note cells, and 'none' needs no quotes at all", () => {
  for (const c of corpus) {
    const text = decode(c);
    const notes = c.rows.filter((_, i) => i % 2 === 1).map((r) => r[5]);
    if (c.quoting === "none") assert.equal(text.includes('"'), false, c.id);
    if (c.quoting === "delimiter") assert.ok(notes.every((n) => n.includes(c.delimiter)), c.id);
    if (c.quoting === "newline") assert.ok(notes.every((n) => n.includes(c.lineEnding === "CRLF" ? "\r\n" : "\n")), c.id);
    if (c.quoting === "quotes") assert.ok(notes.every((n) => n.includes('"')), c.id);
  }
});

test("markers: every listed marker is in the file's text, and they come from the case's script", () => {
  for (const c of corpus) {
    assert.ok(c.markers.length > 0, c.id);
    assert.ok(c.markers.every((m) => MARKERS[c.marker].includes(m)), c.id);
    const text = decode(c);
    assert.ok(c.markers.every((m) => text.includes(m)), c.id);
  }
});

test("header variants and decimal comma", () => {
  for (const c of corpus) {
    if (c.header === "duplicate") assert.equal(c.headerRow[5], c.headerRow[1]);
    if (c.header === "blank") assert.equal(c.headerRow[2], "");
    if (c.header === "normal") assert.equal(new Set(c.headerRow).size, 6);
    for (let r = 0; r < DATA_ROWS; r++) {
      assert.equal(Number(c.rows[r][3].replace(",", ".")), c.typed[r].amount, c.id);
      assert.equal(c.rows[r][3].includes(","), c.decimalComma, c.id);
      assert.equal(Number(c.rows[r][0]), c.typed[r].id);
    }
  }
});
