# R9 – CSV import test (research workspace)

A research study: *which encodings, delimiters and quoting patterns do common data tools
read correctly with their default settings?* A study of readers, not a practice dataset: the corpus is
synthetic test files built to probe readers.

- **Protocol (pre-registration):** [protocol.md](protocol.md) — version 1.0.0, approved by Will Henschell on 2026-12-22.
- **Data dictionary:** [dictionary.json](dictionary.json) · **Schema:** [schemas/raw-row.schema.json](schemas/raw-row.schema.json)
- **Status:** results 1.0.0 in [results/1.0.0/](results/1.0.0/) (run 2026-12-23), re-run and confirmed in
  [REVIEW-1.0.0.md](REVIEW-1.0.0.md), and reviewed by Will Henschell.
- **Excel and Google Sheets:** left out. There are no owner-run rows.

This repository is a standalone copy of the study's folder (`research/csv-import/`) in Greatest File Tools'
source repository, which is not public. There, the folder imports from the web app in two places:

- the S7 generator's PRNG and writer (`apps/web/test/corpus/csv/prng.mjs` and `generate.mjs`): here they are
  vendored, unchanged, in `vendor/s7/`, so the corpus is generated from this repository alone;
- the CSV core under test, reader `gft-csv` (`apps/web/lib/data/csv/`): it is **not** included. Without it,
  a run records `gft-csv` under `not_run` and is never marked publishable; its published rows are in
  `results/1.0.0/`. To run it, set `GFT_CSV_CORE` to the path of the core's `index.ts`.

Commit hashes in `REVIEW-1.0.0.md` and `results/1.0.0/env.json` are commits of that source repository.

## Layout

```
corpus/generate.mjs      seeded generator + ground-truth manifest (r9-1.0.0, seed 20261221)
vendor/s7/               the S7 generator's PRNG and RFC 4180 writer, vendored unchanged
corpus/SHA256SUMS        the pinned checksum of every generated file
harness/readers/         python_readers.py · r_readers.R · node_readers.mjs (one JSON line per file × reader)
harness/score.mjs        metrics and the cell equality rule
harness/summarize.mjs    summary rows and the facts map
harness/env.mjs          env.json (no host or user names)
harness/run.mjs          one run: corpus → reads × repeats → raw/summary/env/dictionary/SHA256SUMS
test/                    node:test unit tests
results/1.0.0/           the publishable run 1.0.0 (seven files; SHA256SUMS checks the other six)
.github/workflows/ci.yml unit tests, checksums and a smoke run, on push and tag only
LICENSE · DATA_LICENSE   MIT (code) · CC BY 4.0 (data)
CITATION.cff             how to cite
```

## Reproduce

Requirements: Node.js ≥ 22.18 (runs `.ts` from `apps/web` directly), Python 3.13, R 4.3 with readr and
jsonlite (on Ubuntu 24.04: `apt-get install --no-install-recommends r-base-core r-cran-readr r-cran-jsonlite`;
without `--no-install-recommends` apt also pulls in several hundred recommended R packages the harness
doesn't use).

```
npm ci
python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt
npm test                                    # unit tests (corpus, scoring, data format, env redaction)
npm run corpus:verify                       # the generator reproduces corpus/SHA256SUMS
(cd results/1.0.0 && sha256sum -c SHA256SUMS)                 # the committed results are intact
npm run bench -- --out out/smoke --subset smoke --repeats 1   # quick check, never publishable
npm run bench -- --out out/run --dataset-version 1.0.0        # a full run (3 repeats)
```

A run is marked publishable in `summary.json` only with a clean git tree, the full case list, every
reader and three repeats that agree. A reader that can't run is recorded under `not_run` in `env.json`.
In this repository that includes `gft-csv` unless `GFT_CSV_CORE` is set (see above), so a run here
reproduces the other eight readers and is not marked publishable.

A run writes its generated corpus and per-repeat reads next to its results, so runs go to `out/` (kept
out of git). A publishable run's seven result files (`raw.csv`, `raw.json`, `summary.csv`,
`summary.json`, `env.json`, `dictionary.json`, `SHA256SUMS`) are then copied unchanged into
`results/<version>/` and committed; `sha256sum -c SHA256SUMS` inside that folder checks them.

## Licences

Code (generator, harness, vendor/) under MIT; data (corpus files, results, dictionary) and the data
format in schemas/ under CC BY 4.0.

The licence texts are in [LICENSE](LICENSE) (MIT) and [DATA_LICENSE](DATA_LICENSE) (CC BY 4.0).
