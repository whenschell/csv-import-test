#!/usr/bin/env node
// R9 CSV import test: seeded synthetic corpus with a ground-truth manifest (13, T2).
//
//   node corpus/generate.mjs [--seed 20261221] [--out out/corpus]     write the files and manifest.json
//   node corpus/generate.mjs --verify                                  regenerate in memory and compare
//                                                                      every file's SHA-256 with corpus/SHA256SUMS
//   node corpus/generate.mjs --write-sums                              rewrite corpus/SHA256SUMS (only when
//                                                                      GENERATOR_VERSION changes)
//
// It extends spike S7's generator, which 06E moved to apps/web/test/corpus/csv/: the seeded PRNG
// (mulberry32 with labelled forks) and the RFC 4180 writer are imported from there, so the CSV
// core's tests and this study share one generator. apps/web never imports from research/.
//
// The files are synthetic probes for readers (encodings, delimiters, quoting, line endings, header
// shapes, scripts). They are not practice tables or exercises, and they contain no TDST material.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import iconv from "iconv-lite";
// In this standalone repository both files are vendored, unchanged, in vendor/s7/ (see the README).
import { makeRng } from "../vendor/s7/prng.mjs";
import { serialize } from "../vendor/s7/generate.mjs";

export const GENERATOR_VERSION = "r9-1.0.0";
export const DEFAULT_SEED = 20261221;
export const DATA_ROWS = 12;

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SUMS_FILE = path.join(HERE, "SHA256SUMS");

/** Factor levels (protocol.md, "Case matrix"). Order is part of the generator: never reorder. */
export const ENCODINGS = {
  utf8: { label: "utf-8", bom: false },
  utf8bom: { label: "utf-8", bom: true },
  utf16lebom: { label: "utf-16le", bom: true },
  cp1252: { label: "windows-1252", bom: false },
};
export const DELIMITERS = { comma: ",", semicolon: ";", tab: "\t", pipe: "|" };
export const QUOTING = ["none", "delimiter", "newline", "quotes"];
export const LINE_ENDINGS = { lf: "\n", crlf: "\r\n" };
export const HEADERS = ["normal", "duplicate", "blank"];
export const MARKERS = {
  ascii: ["alpha", "harbor", "maple", "quartz", "river", "signal", "timber", "violet"],
  latin: ["café", "naïve", "Müller", "façade", "Øresund", "señor", "Straße", "déjà vu"],
  cjk: ["東京", "大阪", "データ", "表計算", "北京", "上海"],
  emoji: ["😀 smile", "📈 chart", "🎉 party", "🌍 globe"],
};
/** Windows-1252 can't represent CJK or emoji, so those cells don't exist (protocol.md). */
export const REPRESENTABLE = { utf8: ["ascii", "latin", "cjk", "emoji"], utf8bom: ["ascii", "latin", "cjk", "emoji"], utf16lebom: ["ascii", "latin", "cjk", "emoji"], cp1252: ["ascii", "latin"] };

export const COLUMNS = ["id", "label", "city", "amount", "date", "note"];
/** Column kinds: how a typed value from a reader is compared with the ground truth (protocol.md). */
export const KINDS = ["integer", "text", "text", "decimal", "date", "text"];
const HEADER_ROWS = {
  normal: ["id", "label", "city", "amount", "date", "note"],
  duplicate: ["id", "label", "city", "amount", "date", "label"],
  blank: ["id", "label", "", "amount", "date", "note"],
};

function pad(n, w) { return String(n).padStart(w, "0"); }

/** The text in a `note` cell for one quoting level. Only even data rows (2, 4, …) carry it. */
function noteText(rng, words, quoting, delimiter, eol, used) {
  const a = rng.pick(words), b = rng.pick(words);
  used.add(a);
  if (quoting !== "none") used.add(b);
  switch (quoting) {
    case "delimiter": return `${a}${delimiter} ${b}`;
    case "newline": return `${a}${eol}${b}`;
    case "quotes": return `${a} "${b}"`;
    default: return a;
  }
}

/** One case: ground truth records (header first) plus the typed values of the numeric columns. */
function buildRecords(rng, { quoting, delimiter, eol, header, marker, decimalComma }) {
  const words = MARKERS[marker];
  const used = new Set();
  const pick = () => { const w = rng.pick(words); used.add(w); return w; };
  const rows = [];
  const typed = [];
  for (let r = 1; r <= DATA_ROWS; r++) {
    const cents = rng.int(100, 99999);
    const amount = (cents / 100).toFixed(2);
    const date = `20${pad(rng.int(18, 26), 2)}-${pad(rng.int(1, 12), 2)}-${pad(rng.int(1, 28), 2)}`;
    const note = r % 2 === 0 ? noteText(rng, words, quoting, delimiter, eol, used) : pick();
    const label = pick(), city = pick();
    rows.push([String(r), label, city, decimalComma ? amount.replace(".", ",") : amount, date, note]);
    typed.push({ id: r, amount: cents / 100 });
  }
  return { records: [HEADER_ROWS[header].slice(), ...rows], typed, markers: [...used].sort() };
}

function encode(text, encKey) {
  const enc = ENCODINGS[encKey];
  if (enc.label === "utf-8") {
    const body = Buffer.from(text, "utf8");
    return enc.bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
  }
  if (enc.label === "utf-16le") return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
  const buf = iconv.encode(text, enc.label);
  if (iconv.decode(buf, enc.label) !== text) throw new Error(`text not representable in ${enc.label}`);
  return buf;
}

/** Every case of the matrix, in a fixed order. Each case's content comes from its own PRNG fork. */
export function caseSpecs() {
  const specs = [];
  for (const enc of Object.keys(ENCODINGS)) for (const delim of Object.keys(DELIMITERS)) for (const quoting of QUOTING)
    for (const eol of Object.keys(LINE_ENDINGS)) for (const header of HEADERS) for (const marker of REPRESENTABLE[enc])
      specs.push({ id: `${enc}_${delim}_${quoting}_${eol}_${header}_${marker}`, set: "matrix", enc, delim, quoting, eol, header, marker, decimalComma: false });
  // Decimal comma: semicolon-delimited, normal header, every encoding × quoting × line ending × script.
  for (const enc of Object.keys(ENCODINGS)) for (const quoting of QUOTING) for (const eol of Object.keys(LINE_ENDINGS)) for (const marker of REPRESENTABLE[enc])
    specs.push({ id: `deccomma_${enc}_semicolon_${quoting}_${eol}_normal_${marker}`, set: "decimal-comma", enc, delim: "semicolon", quoting, eol, header: "normal", marker, decimalComma: true });
  return specs;
}

export function buildCase(seed, spec) {
  const rng = makeRng(seed).fork(spec.id);
  const delimiter = DELIMITERS[spec.delim];
  const eol = LINE_ENDINGS[spec.eol];
  const { records, typed, markers } = buildRecords(rng, { ...spec, delimiter, eol });
  const text = serialize(records, { delimiter, eol });
  const bytes = encode(text, spec.enc);
  return {
    ...spec,
    file: `${spec.id}.csv`,
    encoding: ENCODINGS[spec.enc].label,
    bom: ENCODINGS[spec.enc].bom,
    delimiter,
    lineEnding: spec.eol.toUpperCase(),
    columns: COLUMNS.length,
    dataRows: DATA_ROWS,
    kinds: KINDS,
    headerRow: records[0],
    rows: records.slice(1),
    typed,
    markers,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

export function buildCorpus(seed = DEFAULT_SEED) {
  return caseSpecs().map((s) => buildCase(seed, s));
}

export function sumsText(cases) {
  return cases.map((c) => `${c.sha256}  ${c.file}\n`).join("");
}

export function writeCorpus(outDir, seed = DEFAULT_SEED) {
  fs.mkdirSync(outDir, { recursive: true });
  const cases = buildCorpus(seed);
  const manifest = { generator: GENERATOR_VERSION, seed, dataRows: DATA_ROWS, columns: COLUMNS, kinds: KINDS, cases: [] };
  for (const c of cases) {
    fs.writeFileSync(path.join(outDir, c.file), c.bytes);
    const { bytes, ...rest } = c;
    manifest.cases.push({ ...rest, size: bytes.length });
  }
  const json = JSON.stringify(manifest, null, 1);
  fs.writeFileSync(path.join(outDir, "manifest.json"), json);
  fs.writeFileSync(path.join(outDir, "SHA256SUMS"), sumsText(cases));
  return { cases: cases.length, manifestSha256: createHash("sha256").update(json).digest("hex") };
}

function args() {
  const a = process.argv.slice(2);
  const get = (k, d) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : d; };
  return { seed: Number(get("seed", DEFAULT_SEED)), out: get("out", "out/corpus"), verify: a.includes("--verify"), writeSums: a.includes("--write-sums") };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = args();
  if (o.verify || o.writeSums) {
    const text = sumsText(buildCorpus(o.seed));
    if (o.writeSums) { fs.writeFileSync(SUMS_FILE, text); console.log(`wrote ${SUMS_FILE}`); }
    else {
      const pinned = fs.readFileSync(SUMS_FILE, "utf8");
      if (pinned !== text) { console.error("corpus differs from corpus/SHA256SUMS"); process.exit(1); }
      console.log(`corpus matches corpus/SHA256SUMS (${text.split("\n").length - 1} files, seed ${o.seed})`);
    }
  } else {
    const r = writeCorpus(o.out, o.seed);
    console.log(`${r.cases} files + manifest.json → ${o.out} (seed ${o.seed}, ${GENERATOR_VERSION}, manifest sha256 ${r.manifestSha256})`);
  }
}
