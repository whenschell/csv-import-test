// R9 harness: the environment record (env.json, 13 Task 3.3). It never holds the host name, the
// user name, home paths, IP or MAC addresses (test/env.test.mjs checks the first two).
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
// In this standalone repository the research folder is the repository root.
const REPO = ROOT;
const require = createRequire(import.meta.url);

const tryRun = (cmd, args, opts = {}) => {
  try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], ...opts }).trim(); } catch { return null; }
};

function pkgVersion(name) {
  try { return JSON.parse(fs.readFileSync(require.resolve(`${name}/package.json`), "utf8")).version; } catch { return null; }
}

/** Git state of the repository: commit, a dirty flag, and the tree hash of the GFT CSV core. */
export function gitState() {
  const sha = tryRun("git", ["-C", REPO, "rev-parse", "HEAD"]);
  const status = tryRun("git", ["-C", REPO, "status", "--porcelain"]);
  const csvTree = tryRun("git", ["-C", REPO, "rev-parse", "HEAD:apps/web/lib/data/csv"]);
  return { sha, dirty: status === null ? null : status.length > 0, gftCsvTree: csvTree };
}

export function pythonVersions(python) {
  const code = [
    "import json, sys, locale, platform",
    "out = {'python': platform.python_version(), 'preferred_encoding': locale.getpreferredencoding(False), 'utf8_mode': sys.flags.utf8_mode}",
    "import importlib.metadata as m",
    "for p in ['pandas', 'polars', 'duckdb', 'numpy']:",
    "    try: out[p] = m.version(p)",
    "    except Exception: out[p] = None",
    "print(json.dumps(out))",
  ].join("\n");
  const s = tryRun(python, ["-c", code], { env: runEnv() });
  return s ? JSON.parse(s) : null;
}

export function rVersions(rscript = "Rscript") {
  const code = 'cat(jsonlite::toJSON(list(r = paste(R.version$major, R.version$minor, sep = "."), readr = as.character(packageVersion("readr")), vroom = as.character(packageVersion("vroom")), jsonlite = as.character(packageVersion("jsonlite")), utf8_locale = l10n_info()[["UTF-8"]]), auto_unbox = TRUE))';
  const s = tryRun(rscript, ["-e", code], { env: runEnv() });
  return s ? JSON.parse(s) : null;
}

/** The environment every reader runs in (protocol.md, "Environment"): C.UTF-8 locale, UTC. */
export function runEnv() {
  const env = { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC" };
  delete env.PYTHONUTF8;
  delete env.PYTHONIOENCODING;
  return env;
}

export function collectEnv({ python, rscript, startedAt, protocolVersion, harnessVersion, generatorVersion, seed, corpusSumsSha256, gftEngine, readers, notRun, powerSource = "not recorded" }) {
  const cpus = os.cpus();
  return {
    started_utc: startedAt,
    git: gitState(),
    versions: {
      harness: harnessVersion,
      protocol: protocolVersion,
      generator: generatorVersion,
      node: process.versions.node,
      papaparse: pkgVersion("papaparse"),
      "iconv-lite": pkgVersion("iconv-lite"),
      ajv: pkgVersion("ajv"),
      "gft-csv": gftEngine,
      python: pythonVersions(python),
      r: rscript ? rVersions(rscript) : null,
    },
    readers,
    not_run: notRun,
    locale: { LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC" },
    os: { platform: os.platform(), release: os.release(), version: os.version(), arch: os.arch() },
    cpu: { model: cpus[0]?.model ?? null, logical_cores: cpus.length },
    ram_gb: Math.round(os.totalmem() / 1024 ** 3),
    power_source: powerSource,
    corpus: { seed, sha256sums_sha256: corpusSumsSha256 },
  };
}
