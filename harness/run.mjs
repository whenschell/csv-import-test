#!/usr/bin/env node
// R9 harness: one run (13 T3/T4). Generates the corpus, checks it against corpus/SHA256SUMS, has every
// reader read every file `--repeats` times, scores each read and writes:
//   <out>/raw.csv  raw.json  summary.csv  summary.json (with `facts` and `stability`)  env.json
//   dictionary.json  SHA256SUMS
//
//   node harness/run.mjs --out out/run [--repeats 3] [--subset smoke] [--python .venv/bin/python]
//                        [--rscript Rscript] [--dataset-version 1.0.0] [--power-source "mains"]
//
// A run is publishable only with a clean git tree, the full case list, every reader and 3 repeats
// that agree (summary.json → publishable). Nothing here writes findings text.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import Ajv from "ajv";
import { buildCorpus, writeCorpus, sumsText, SUMS_FILE, GENERATOR_VERSION, DEFAULT_SEED } from "../corpus/generate.mjs";
import { scoreRead } from "./score.mjs";
import { summaryRows, facts } from "./summarize.mjs";
import { toCsv } from "./csv.mjs";
import { collectEnv, runEnv, gitState, ROOT } from "./env.mjs";
import { READERS as NODE_READERS, GFT_ENGINE, GFT_AVAILABLE, GFT_NOT_AVAILABLE_REASON, runNodeReaders } from "./readers/node_readers.mjs";

export const HARNESS_VERSION = "1.0.0";
export const PROTOCOL_VERSION = "1.0.0";
export const PY_READERS = ["python-csv", "python-csv-sniffer", "pandas", "polars", "duckdb"];
export const R_READERS = ["readr", "base-read-csv"];
export const ALL_READERS = [...PY_READERS, ...R_READERS, ...NODE_READERS];

const DICTIONARY = JSON.parse(fs.readFileSync(path.join(ROOT, "dictionary.json"), "utf8"));
export const RAW_COLUMNS = DICTIONARY.columns.map((c) => c.name);
const SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, "schemas/raw-row.schema.json"), "utf8"));

const DELIMITER_KEYS = { ",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe" };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

function parseArgs(argv) {
  const get = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
  return {
    out: get("out", "out/run"),
    repeats: Number(get("repeats", 3)),
    subset: get("subset", "full"),
    python: get("python", path.join(ROOT, ".venv/bin/python")),
    rscript: get("rscript", "Rscript"),
    datasetVersion: get("dataset-version", "0.0.0-dev"),
    powerSource: get("power-source", "not recorded"),
  };
}

/** The smoke subset: every 13th case (112 of 1,456), for quick checks. Never publishable. */
export const smokeFilter = (_c, i) => i % 13 === 0;

function has(cmd, args) {
  try { execFileSync(cmd, args, { stdio: "ignore", env: runEnv() }); return true; } catch { return false; }
}

function readJsonl(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

export async function run(opts) {
  const startedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const out = path.resolve(opts.out);
  fs.rmSync(out, { recursive: true, force: true });
  const corpusDir = path.join(out, "corpus");

  // Corpus: generate, then check every file against the pinned checksums.
  writeCorpus(corpusDir, DEFAULT_SEED);
  const pinned = fs.readFileSync(SUMS_FILE, "utf8");
  if (sumsText(buildCorpus(DEFAULT_SEED)) !== pinned) throw new Error("the generated corpus differs from corpus/SHA256SUMS");
  const manifest = JSON.parse(fs.readFileSync(path.join(corpusDir, "manifest.json"), "utf8"));
  if (opts.subset === "smoke") {
    manifest.cases = manifest.cases.filter(smokeFilter);
    fs.writeFileSync(path.join(corpusDir, "manifest.json"), JSON.stringify(manifest, null, 1));
  }
  const truthById = new Map(manifest.cases.map((c) => [c.id, c]));

  // Readers that can't run here are recorded as "not run", never silently dropped.
  const notRun = {};
  const pyOk = has(opts.python, ["-c", "import pandas, polars, duckdb"]);
  const rOk = has(opts.rscript, ["-e", "library(readr); library(jsonlite)"]);
  if (!pyOk) for (const r of PY_READERS) notRun[r] = "Python with the pinned requirements is not available";
  if (!rOk) for (const r of R_READERS) notRun[r] = "R with readr and jsonlite is not installed";
  if (!GFT_AVAILABLE) notRun["gft-csv"] = GFT_NOT_AVAILABLE_REASON;
  const readers = ALL_READERS.filter((r) => !notRun[r]);

  const env = collectEnv({
    python: opts.python, rscript: rOk ? opts.rscript : null, startedAt, protocolVersion: PROTOCOL_VERSION, harnessVersion: HARNESS_VERSION,
    generatorVersion: GENERATOR_VERSION, seed: DEFAULT_SEED, corpusSumsSha256: sha256(pinned), gftEngine: GFT_ENGINE, readers, notRun, powerSource: opts.powerSource,
  });
  const engineVersion = {
    "python-csv": `python ${env.versions.python?.python}`, "python-csv-sniffer": `python ${env.versions.python?.python}`,
    pandas: env.versions.python?.pandas, polars: env.versions.python?.polars, duckdb: env.versions.python?.duckdb,
    readr: env.versions.r?.readr, "base-read-csv": `R ${env.versions.r?.r}`,
    papaparse: env.versions.papaparse, "gft-csv": `${GFT_ENGINE} (tree ${env.git.gftCsvTree?.slice(0, 12) ?? "unknown"})`,
  };
  const runId = `${startedAt.replace(/[-:]/g, "")}-${(env.git.sha ?? "0000000").slice(0, 7)}`;
  const osLabel = `${env.os.platform} ${env.os.release}`;

  // Reads, repeated. A read's fingerprint (everything but the repeat) must agree across repeats.
  const raw = [];
  const fingerprints = new Map();
  for (let rep = 1; rep <= opts.repeats; rep++) {
    const dir = path.join(out, "reads", `repeat-${rep}`);
    fs.mkdirSync(dir, { recursive: true });
    const files = [];
    if (pyOk) {
      const f = path.join(dir, "python.jsonl");
      execFileSync(opts.python, [path.join(ROOT, "harness/readers/python_readers.py"), corpusDir, f, ...PY_READERS], { stdio: ["ignore", "ignore", "inherit"], env: runEnv() });
      files.push(f);
    }
    if (rOk) {
      const f = path.join(dir, "r.jsonl");
      execFileSync(opts.rscript, [path.join(ROOT, "harness/readers/r_readers.R"), corpusDir, f, ...R_READERS], { stdio: ["ignore", "ignore", "ignore"], env: runEnv() });
      files.push(f);
    }
    { const f = path.join(dir, "node.jsonl"); await runNodeReaders(corpusDir, f, NODE_READERS.filter((r) => !notRun[r])); files.push(f); }
    for (const f of files) for (const read of readJsonl(f)) {
      const key = `${read.case}\u0000${read.reader}`;
      const fp = sha256(JSON.stringify(read));
      if (!fingerprints.has(key)) fingerprints.set(key, new Set());
      fingerprints.get(key).add(fp);
      const t = truthById.get(read.case);
      raw.push({
        dataset_version: opts.datasetVersion, run_id: runId, case_id: t.id, corpus_file: t.file, corpus_sha256: t.sha256,
        engine: read.reader, engine_version: String(engineVersion[read.reader] ?? "unknown"), os: osLabel, pathway: "default", repeat: rep,
        set: t.set, encoding: t.encoding, bom: t.bom, delimiter: DELIMITER_KEYS[t.delimiter], quoting: t.quoting, line_ending: t.lineEnding,
        header_variant: t.header, script: t.marker,
        ...scoreRead(t, read),
      });
    }
  }
  // Keep the column order of the dictionary.
  const rawRows = raw.map((r) => Object.fromEntries(RAW_COLUMNS.map((c) => [c, r[c]]))).sort((a, b) =>
    a.case_id < b.case_id ? -1 : a.case_id > b.case_id ? 1 : a.engine < b.engine ? -1 : a.engine > b.engine ? 1 : a.repeat - b.repeat);

  const ajv = new Ajv({ allErrors: true });
  const validate = ajv.compile(SCHEMA);
  const invalid = rawRows.filter((r) => !validate(r));
  if (invalid.length) throw new Error(`${invalid.length} raw rows fail the schema: ${ajv.errorsText(validate.errors)}`);

  const unstable = [...fingerprints].filter(([, s]) => s.size > 1).map(([k]) => k.replace("\u0000", " × "));
  const expectedReads = manifest.cases.length * readers.length;
  const complete = fingerprints.size === expectedReads;
  const git = gitState();
  const publishable = opts.subset === "full" && opts.repeats >= 3 && readers.length === ALL_READERS.length && complete && unstable.length === 0 && git.dirty === false;
  const summary = {
    dataset_version: opts.datasetVersion, run_id: runId, protocol: PROTOCOL_VERSION, subset: opts.subset, repeats: opts.repeats,
    publishable, reasons_not_publishable: [
      ...(opts.subset !== "full" ? ["subset run"] : []), ...(opts.repeats < 3 ? ["fewer than 3 repeats"] : []),
      ...(readers.length !== ALL_READERS.length ? ["a reader did not run"] : []), ...(!complete ? ["reads missing"] : []),
      ...(unstable.length ? ["repeats disagree"] : []), ...(git.dirty !== false ? ["git tree not clean"] : []),
    ],
    stability: { stable: unstable.length === 0, unstable },
    facts: facts(rawRows),
    rows: summaryRows(rawRows),
  };

  fs.writeFileSync(path.join(out, "raw.csv"), toCsv(RAW_COLUMNS, rawRows));
  fs.writeFileSync(path.join(out, "raw.json"), JSON.stringify(rawRows, null, 1) + "\n");
  const sumCols = ["engine", "factor", "level", "n", "parsed", "exact", "silent_wrong", "silent_wrong_trimmed", "mojibake", "header_exact"];
  fs.writeFileSync(path.join(out, "summary.csv"), toCsv(sumCols, summary.rows));
  fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 1) + "\n");
  fs.writeFileSync(path.join(out, "env.json"), JSON.stringify(env, null, 1) + "\n");
  fs.copyFileSync(path.join(ROOT, "dictionary.json"), path.join(out, "dictionary.json"));
  const files = ["raw.csv", "raw.json", "summary.csv", "summary.json", "env.json", "dictionary.json"];
  fs.writeFileSync(path.join(out, "SHA256SUMS"), files.map((f) => `${sha256(fs.readFileSync(path.join(out, f)))}  ${f}\n`).join(""));
  return { out, runId, cases: manifest.cases.length, readers, notRun, observations: rawRows.length, stable: unstable.length === 0, publishable, reasons: summary.reasons_not_publishable };
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const r = await run(parseArgs(process.argv.slice(2)));
  console.log(`run ${r.runId}: ${r.cases} cases × ${r.readers.length} readers, ${r.observations} observations → ${r.out}`);
  if (Object.keys(r.notRun).length) console.log(`not run: ${Object.entries(r.notRun).map(([k, v]) => `${k} (${v})`).join("; ")}`);
  console.log(`repeats agree: ${r.stable}; publishable: ${r.publishable}${r.reasons.length ? ` (${r.reasons.join(", ")})` : ""}`);
}
