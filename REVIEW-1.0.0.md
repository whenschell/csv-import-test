# R9 CSV import test – independent re-run of results 1.0.0

**Verdict: confirmed with notes.** Every re-run value matches the committed results. The notes are about
what the README and protocol leave out, not about the data. See "Gaps in the README and protocol".

| | |
|---|---|
| Reviewer | An independent Claude Code session (Claude Opus 5.5). It did not produce the run and worked only from `protocol.md`, this README and the code the README says to run. It did not read the project's planning notes, the page, the producer's log entries or any summary narrative before it finished the re-run. |
| Date | 2026-12-23 |
| Run under review | `results/1.0.0/`, run `20261223T040141Z-181e089` (commit `181e08921a18312fba47ddf4c4a51f2aa42cbc4a`, per `env.json`) |
| Checkout reviewed | the study's working branch in the source repository at `11f4d43284a3371a8eb3425555b33b251dcae760`, cloned fresh into a new folder |

## Checkout and code under test

- This is a fresh `git clone` and a checkout of that branch in an empty folder. The tree was clean before and after every run (`git status --porcelain` printed nothing, and `out/`, `.venv/` and `node_modules/` are git-ignored).
- The checkout is three commits plus a merge of `main` past the run commit `181e089`. `git diff 181e089 HEAD` does not touch `corpus/`, `harness/`, `apps/web/lib/data/csv/` or `apps/web/test/corpus/csv/`. It changes only the committed results, one added test in `test/data.test.mjs` and one script line in `apps/web/package.json`. The GFT CSV core's tree hash is `e44e94415aec425840179d1d5dcbf81c75394e83` both in the committed `env.json` and here.
- `results/1.0.0/`: `sha256sum -c SHA256SUMS` passes for all six files.

## Environment

The environment matches the committed `env.json` except for the commit and the start time:

| Component | Re-run | Committed `env.json` |
|---|---|---|
| OS | Ubuntu 24.04.5 LTS, Linux 6.18.44-fc-v5705, x64; Intel Xeon @ 2.10GHz, 4 logical cores, 16 GB | linux 6.18.44-fc-v5705 x64, same CPU, 16 GB |
| Node.js | 22.24.0 | 22.24.0 |
| papaparse / iconv-lite / ajv | 5.7.2 / 0.7.3 / 8.20.0 | 5.7.2 / 0.7.3 / 8.20.0 |
| gft-csv | gft-csv/1.0.0, tree e44e94415aec | same |
| Python | 3.13.18 (`/usr/bin/python3.13`, package `3.13.18-1+noble1`), fresh venv from `requirements.txt` | 3.13.18 |
| pandas / polars / duckdb / numpy | 3.1.2 / 2.2.0 / 2.0.1 / 2.5.5 (`pip freeze` equals `requirements.txt` exactly) | same |
| preferred encoding, UTF-8 mode | UTF-8, 0 | UTF-8, 0 |
| R / readr / vroom / jsonlite | 4.3.3 (r-base-core 4.3.3-2build2) / 2.1.5 / 1.6.5 / 1.8.8, Ubuntu packages | same |
| Locale for readers | `LANG=LC_ALL=C.UTF-8`, `TZ=UTC`, `PYTHONUTF8` unset (the harness's `runEnv()`) | same |

Nothing was installed beyond what the README lists. R and Python 3.13 were already in this workspace.

## Commands run

The README's "Reproduce" steps, as written:

```
cd apps/web && npm ci && cd ../../research/csv-import
npm ci
python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt
npm test                        # 28 tests: 27 pass, 1 skipped (no run in out/ yet); after the runs below, 28 pass, 0 skipped
npm run corpus:verify           # "corpus matches corpus/SHA256SUMS (1456 files, seed 20261221)"
npm run bench -- --out out/smoke --subset smoke --repeats 1   # 112 cases × 9 readers, repeats agree, not publishable (as designed)
npm run bench -- --out out/run --dataset-version 1.0.0        # 1,456 cases × 9 readers × 3 repeats, repeats agree, publishable: true
```

The independent sample re-run and checks below use the reviewer's own scripts. They are kept outside the repo and not committed.

- `review.mjs` (sha256 `353fcf50…73b2`): it generates the corpus with `corpus/generate.mjs`, draws the sample, and hashes every sampled file against `corpus/SHA256SUMS` itself. It then runs the three reader scripts unchanged (`harness/readers/python_readers.py`, `r_readers.R`, `node_readers.mjs`) three times under the harness's `runEnv()`. It scores each read with `harness/score.mjs`, builds raw rows the way `harness/run.mjs` does, and compares every raw column except `run_id` with `results/1.0.0/raw.json`. It also compares the summary rows. The script was run twice, with identical output.
- `indep_score.py` (sha256 `0ae5b25d…7977`): a second scorer written from the protocol's "Metrics" and "Cell equality" text only, not from `score.mjs`. It scores the re-run's repeat-1 reads directly.
- A Python recount of the committed `summary.csv` (216 rows) and the `facts` map (120 keys) from the committed `raw.json`, without `summarize.mjs`. It uses half-away-from-zero rounding on the exact ratio.

## Sample design and size

- **Size:** 196 of 1,456 cases (13.5%), above both the 10% floor and the 30-case minimum. Every sampled case was read by all 9 readers, 3 repeats each: 5,292 raw rows.
- **Strata:**
  - Matrix set: encoding × script × delimiter, 56 strata of 24 cases each, with 3 cases drawn per stratum (168 cases).
  - Decimal-comma set: encoding × script, 14 strata of 8 cases each, with 2 drawn per stratum (28 cases).
  - Within a stratum, the draw is a Fisher–Yates shuffle with the reviewer's own mulberry32 PRNG and seed `20261223`. That PRNG is written in the review script, not imported from the generator. Strata are taken in sorted key order.
- **Coverage:** every level of every factor is in the sample.

  | Factor | Cases per level |
  |---|---|
  | Set | matrix 168, decimal-comma 28 |
  | Encoding | utf8 56, utf8bom 56, utf16lebom 56, cp1252 28 |
  | Delimiter | semicolon 70, comma 42, tab 42, pipe 42 |
  | Quoting | none 46, delimiter 47, newline 50, quotes 53 |
  | Line ending | LF 86, CRLF 110 |
  | Header | normal 80, duplicate 62, blank 54 |
  | Script | ascii 56, latin 56, cjk 42, emoji 42 |

  The sample also covers all 14 encoding × script pairs.
- **Engines and pathway:** all 9 engines (python-csv, python-csv-sniffer, pandas, polars, duckdb, readr, base-read-csv, papaparse, gft-csv). The results have one pathway, `default`, and it is covered.
- **The sample is not all easy cases.** Repeat-1 outcomes in the sample alone (n = 196 per reader):

  | Reader | Parsed | Exact | Silent wrong | Mojibake |
  |---|---|---|---|---|
  | python-csv | 126 | 15 | 99 | 0 |
  | python-csv-sniffer | 126 | 70 | 0 | 0 |
  | pandas | 126 | 7 | 99 | 8 |
  | polars | 97 | 17 | 70 | 10 |
  | duckdb | 126 | 55 | 0 | 0 |
  | readr | 140 | 7 | 113 | 14 |
  | base-read-csv | 139 | 7 | 114 | 21 |
  | papaparse | 196 | 0 | 196 | 14 |
  | gft-csv | 196 | 196 | 0 | 0 |

  These are sample counts only, for this review. They are not the study's figures, which live in `results/1.0.0/summary.json → facts`.

<details><summary>The 196 sampled case ids</summary>

deccomma_cp1252_semicolon_newline_crlf_normal_ascii, deccomma_cp1252_semicolon_delimiter_crlf_normal_ascii, deccomma_cp1252_semicolon_quotes_crlf_normal_latin, deccomma_cp1252_semicolon_newline_crlf_normal_latin, deccomma_utf16lebom_semicolon_newline_lf_normal_ascii, deccomma_utf16lebom_semicolon_newline_crlf_normal_ascii, deccomma_utf16lebom_semicolon_delimiter_lf_normal_cjk, deccomma_utf16lebom_semicolon_newline_lf_normal_cjk, deccomma_utf16lebom_semicolon_quotes_lf_normal_emoji, deccomma_utf16lebom_semicolon_none_crlf_normal_emoji, deccomma_utf16lebom_semicolon_delimiter_lf_normal_latin, deccomma_utf16lebom_semicolon_newline_crlf_normal_latin, deccomma_utf8bom_semicolon_none_crlf_normal_ascii, deccomma_utf8bom_semicolon_newline_lf_normal_ascii, deccomma_utf8bom_semicolon_delimiter_lf_normal_cjk, deccomma_utf8bom_semicolon_none_lf_normal_cjk, deccomma_utf8bom_semicolon_newline_crlf_normal_emoji, deccomma_utf8bom_semicolon_delimiter_lf_normal_emoji, deccomma_utf8bom_semicolon_none_crlf_normal_latin, deccomma_utf8bom_semicolon_delimiter_lf_normal_latin, deccomma_utf8_semicolon_quotes_crlf_normal_ascii, deccomma_utf8_semicolon_delimiter_crlf_normal_ascii, deccomma_utf8_semicolon_delimiter_lf_normal_cjk, deccomma_utf8_semicolon_newline_crlf_normal_cjk, deccomma_utf8_semicolon_delimiter_lf_normal_emoji, deccomma_utf8_semicolon_delimiter_crlf_normal_emoji, deccomma_utf8_semicolon_newline_crlf_normal_latin, deccomma_utf8_semicolon_none_crlf_normal_latin, cp1252_comma_newline_crlf_blank_ascii, cp1252_comma_quotes_lf_normal_ascii, cp1252_comma_quotes_lf_blank_ascii, cp1252_pipe_delimiter_crlf_normal_ascii, cp1252_pipe_newline_crlf_duplicate_ascii, cp1252_pipe_quotes_lf_normal_ascii, cp1252_semicolon_delimiter_crlf_normal_ascii, cp1252_semicolon_none_lf_normal_ascii, cp1252_semicolon_none_crlf_normal_ascii, cp1252_tab_none_lf_duplicate_ascii, cp1252_tab_delimiter_lf_duplicate_ascii, cp1252_tab_none_crlf_normal_ascii, cp1252_comma_newline_crlf_duplicate_latin, cp1252_comma_quotes_crlf_blank_latin, cp1252_comma_delimiter_crlf_normal_latin, cp1252_pipe_delimiter_lf_duplicate_latin, cp1252_pipe_newline_lf_blank_latin, cp1252_pipe_delimiter_crlf_blank_latin, cp1252_semicolon_quotes_crlf_blank_latin, cp1252_semicolon_newline_lf_duplicate_latin, cp1252_semicolon_quotes_crlf_normal_latin, cp1252_tab_newline_lf_blank_latin, cp1252_tab_none_crlf_blank_latin, cp1252_tab_quotes_crlf_duplicate_latin, utf16lebom_comma_none_lf_blank_ascii, utf16lebom_comma_none_crlf_duplicate_ascii, utf16lebom_comma_delimiter_lf_normal_ascii, utf16lebom_pipe_quotes_lf_blank_ascii, utf16lebom_pipe_quotes_lf_normal_ascii, utf16lebom_pipe_none_lf_duplicate_ascii, utf16lebom_semicolon_none_lf_normal_ascii, utf16lebom_semicolon_quotes_crlf_normal_ascii, utf16lebom_semicolon_newline_crlf_duplicate_ascii, utf16lebom_tab_none_crlf_normal_ascii, utf16lebom_tab_none_lf_duplicate_ascii, utf16lebom_tab_delimiter_crlf_blank_ascii, utf16lebom_comma_newline_crlf_duplicate_cjk, utf16lebom_comma_newline_lf_duplicate_cjk, utf16lebom_comma_delimiter_crlf_duplicate_cjk, utf16lebom_pipe_none_lf_duplicate_cjk, utf16lebom_pipe_delimiter_crlf_duplicate_cjk, utf16lebom_pipe_newline_crlf_blank_cjk, utf16lebom_semicolon_delimiter_crlf_blank_cjk, utf16lebom_semicolon_delimiter_crlf_duplicate_cjk, utf16lebom_semicolon_delimiter_lf_blank_cjk, utf16lebom_tab_delimiter_lf_blank_cjk, utf16lebom_tab_delimiter_crlf_blank_cjk, utf16lebom_tab_quotes_crlf_duplicate_cjk, utf16lebom_comma_none_crlf_duplicate_emoji, utf16lebom_comma_none_lf_duplicate_emoji, utf16lebom_comma_quotes_lf_duplicate_emoji, utf16lebom_pipe_newline_crlf_blank_emoji, utf16lebom_pipe_newline_lf_blank_emoji, utf16lebom_pipe_quotes_crlf_duplicate_emoji, utf16lebom_semicolon_delimiter_crlf_blank_emoji, utf16lebom_semicolon_delimiter_crlf_duplicate_emoji, utf16lebom_semicolon_none_lf_normal_emoji, utf16lebom_tab_none_lf_normal_emoji, utf16lebom_tab_quotes_lf_normal_emoji, utf16lebom_tab_quotes_crlf_duplicate_emoji, utf16lebom_comma_newline_crlf_duplicate_latin, utf16lebom_comma_none_crlf_blank_latin, utf16lebom_comma_quotes_lf_blank_latin, utf16lebom_pipe_none_crlf_duplicate_latin, utf16lebom_pipe_delimiter_crlf_normal_latin, utf16lebom_pipe_none_crlf_blank_latin, utf16lebom_semicolon_newline_crlf_normal_latin, utf16lebom_semicolon_newline_lf_duplicate_latin, utf16lebom_semicolon_none_crlf_normal_latin, utf16lebom_tab_quotes_lf_normal_latin, utf16lebom_tab_quotes_crlf_blank_latin, utf16lebom_tab_delimiter_crlf_normal_latin, utf8bom_comma_newline_crlf_blank_ascii, utf8bom_comma_none_lf_duplicate_ascii, utf8bom_comma_delimiter_crlf_duplicate_ascii, utf8bom_pipe_newline_crlf_normal_ascii, utf8bom_pipe_newline_lf_normal_ascii, utf8bom_pipe_none_crlf_normal_ascii, utf8bom_semicolon_quotes_crlf_blank_ascii, utf8bom_semicolon_none_lf_blank_ascii, utf8bom_semicolon_newline_crlf_normal_ascii, utf8bom_tab_quotes_lf_blank_ascii, utf8bom_tab_newline_crlf_duplicate_ascii, utf8bom_tab_quotes_lf_normal_ascii, utf8bom_comma_none_crlf_normal_cjk, utf8bom_comma_none_lf_duplicate_cjk, utf8bom_comma_newline_lf_duplicate_cjk, utf8bom_pipe_quotes_crlf_normal_cjk, utf8bom_pipe_none_crlf_normal_cjk, utf8bom_pipe_newline_crlf_blank_cjk, utf8bom_semicolon_quotes_lf_blank_cjk, utf8bom_semicolon_delimiter_crlf_duplicate_cjk, utf8bom_semicolon_newline_lf_duplicate_cjk, utf8bom_tab_newline_lf_blank_cjk, utf8bom_tab_quotes_lf_duplicate_cjk, utf8bom_tab_delimiter_lf_normal_cjk, utf8bom_comma_quotes_crlf_duplicate_emoji, utf8bom_comma_newline_lf_normal_emoji, utf8bom_comma_none_crlf_duplicate_emoji, utf8bom_pipe_delimiter_crlf_duplicate_emoji, utf8bom_pipe_quotes_crlf_duplicate_emoji, utf8bom_pipe_newline_lf_normal_emoji, utf8bom_semicolon_quotes_lf_duplicate_emoji, utf8bom_semicolon_delimiter_crlf_normal_emoji, utf8bom_semicolon_quotes_crlf_normal_emoji, utf8bom_tab_none_crlf_normal_emoji, utf8bom_tab_quotes_crlf_blank_emoji, utf8bom_tab_delimiter_lf_normal_emoji, utf8bom_comma_delimiter_lf_duplicate_latin, utf8bom_comma_delimiter_lf_blank_latin, utf8bom_comma_none_crlf_blank_latin, utf8bom_pipe_newline_crlf_duplicate_latin, utf8bom_pipe_quotes_lf_duplicate_latin, utf8bom_pipe_newline_crlf_blank_latin, utf8bom_semicolon_quotes_crlf_duplicate_latin, utf8bom_semicolon_newline_lf_blank_latin, utf8bom_semicolon_quotes_crlf_blank_latin, utf8bom_tab_none_crlf_duplicate_latin, utf8bom_tab_quotes_crlf_duplicate_latin, utf8bom_tab_newline_lf_duplicate_latin, utf8_comma_delimiter_lf_duplicate_ascii, utf8_comma_newline_lf_blank_ascii, utf8_comma_none_lf_duplicate_ascii, utf8_pipe_none_crlf_normal_ascii, utf8_pipe_newline_crlf_blank_ascii, utf8_pipe_quotes_crlf_duplicate_ascii, utf8_semicolon_quotes_lf_duplicate_ascii, utf8_semicolon_newline_lf_duplicate_ascii, utf8_semicolon_none_lf_duplicate_ascii, utf8_tab_quotes_crlf_normal_ascii, utf8_tab_quotes_crlf_duplicate_ascii, utf8_tab_none_crlf_duplicate_ascii, utf8_comma_delimiter_crlf_blank_cjk, utf8_comma_none_lf_duplicate_cjk, utf8_comma_quotes_lf_blank_cjk, utf8_pipe_newline_crlf_blank_cjk, utf8_pipe_quotes_lf_blank_cjk, utf8_pipe_delimiter_crlf_normal_cjk, utf8_semicolon_quotes_crlf_normal_cjk, utf8_semicolon_quotes_lf_normal_cjk, utf8_semicolon_quotes_lf_blank_cjk, utf8_tab_newline_lf_normal_cjk, utf8_tab_quotes_lf_duplicate_cjk, utf8_tab_delimiter_crlf_duplicate_cjk, utf8_comma_quotes_lf_normal_emoji, utf8_comma_newline_lf_normal_emoji, utf8_comma_quotes_crlf_blank_emoji, utf8_pipe_quotes_crlf_blank_emoji, utf8_pipe_delimiter_crlf_blank_emoji, utf8_pipe_newline_lf_normal_emoji, utf8_semicolon_delimiter_lf_blank_emoji, utf8_semicolon_none_lf_duplicate_emoji, utf8_semicolon_newline_crlf_blank_emoji, utf8_tab_newline_crlf_duplicate_emoji, utf8_tab_quotes_lf_blank_emoji, utf8_tab_quotes_crlf_normal_emoji, utf8_comma_none_crlf_blank_latin, utf8_comma_quotes_crlf_normal_latin, utf8_comma_delimiter_crlf_normal_latin, utf8_pipe_delimiter_crlf_blank_latin, utf8_pipe_delimiter_lf_blank_latin, utf8_pipe_newline_crlf_duplicate_latin, utf8_semicolon_delimiter_crlf_normal_latin, utf8_semicolon_quotes_crlf_blank_latin, utf8_semicolon_none_lf_duplicate_latin, utf8_tab_none_crlf_normal_latin, utf8_tab_none_lf_normal_latin, utf8_tab_none_lf_blank_latin

</details>

## Agreement results

| Check | Compared | Disagreements | Agreement |
|---|---|---|---|
| Sampled corpus files vs `corpus/SHA256SUMS` and the manifest's `sha256` (reviewer's own hashing) | 196 files | 0 | 100% |
| Sample raw rows: each case × reader × repeat row present in the committed `raw.json` | 5,292 rows | 0 missing | 100% |
| Sample raw rows, field by field, all 34 dictionary columns except `run_id` | 179,928 fields | 0 | 100% |
| Per reader (each 588 rows = 196 cases × 3 repeats): python-csv, python-csv-sniffer, pandas, polars, duckdb, readr, base-read-csv, papaparse, gft-csv | 588 rows each | 0 for every reader | 100% each |
| Stability of the reviewer's own 3 repeats (byte-identical reads per case × reader) | 1,764 case × reader pairs | 0 unstable | 100% |
| Summary rows (`summarize.mjs`) on the sample: re-run vs committed rows of the same cases | 216 rows | 0 | 100% |
| Independent scorer (`indep_score.py`, from the protocol text) vs committed rows, repeat 1, 10 metrics (`parsed`, `shape_ok`, `header_exact`, `cells_matched`, `markers_intact`, `mojibake`, `silent_wrong`, `extra_blank_rows`, `shape_ok_trimmed`, `silent_wrong_trimmed`) | 1,764 reads, 17,640 values | 0 | 100% |
| Full README run (`out/run`) vs `results/1.0.0/raw.json`, all columns except `run_id` | 39,312 rows | 0 | 100% |
| Full run `raw.csv` vs committed, with `run_id` masked | whole file | identical | 100% |
| Full run `summary.csv` vs committed | whole file | byte-identical | 100% |
| Full run `summary.json` vs committed | all keys | differs only in `run_id` | 100% |
| Full run `dictionary.json` vs committed | whole file | identical | 100% |
| Committed `summary.csv` recounted in Python from committed `raw.json` | 216 rows × 7 counts = 1,512 values | 0 | 100% |
| Committed `facts` recomputed in Python from committed `raw.json` | 120 keys | 0 | 100% |
| `summary.json → rows` vs `summary.csv` | 216 rows | 0 | 100% |
| `npm test` | 28 tests | 0 failures | 28 pass (1 skipped before an `out/` run existed, 0 after) |
| `npm run corpus:verify` | 1,456 files | 0 | passes |

## Disagreements

The data has none: the reviewer found no value of any reader, case, repeat, summary row or fact that
differs from the committed run. The full listing of every difference found, however small:

1. **`run_id`** differs in every row and in `summary.json`. This is by design: it carries the start time and the commit. The re-runs are `20261223T043820Z-11f4d43` (full) and `20261223T043813Z-11f4d43` (smoke); the committed run is `20261223T040141Z-181e089`.
2. **`env.json`**: `git.sha` (`11f4d43…` vs `181e089…`) and `started_utc` (`2026-12-23T04:38:20Z` vs `2026-12-23T04:01:41Z`) differ. Every version, the locale, the OS release, the CPU, RAM, the corpus checksum and the GFT CSV tree are equal.
3. **A comparison artefact, not a data difference.** On the first comparison of summary rows, the reviewer's sample summary did not equal the committed one. The cause is that `summaryRows()` lists engines and levels in the order it first meets them in its input. The reviewer's rows were in read order; `run.mjs` sorts them by case, engine and repeat. After sorting the same way, the rows are identical, and they are also identical as an unordered set. See gap 6.

## Gaps in the README and protocol

The README and protocol were enough to reproduce the committed run exactly. Gaps 1 and 2 meant the
reviewer had to write its own sampling and comparison scripts.

1. **The protocol has no review section and no sampling procedure.** The only mention of the re-run is the "Analysis plan" line: values "must match exactly on a re-run with the same versions". The protocol does not state the 10% / minimum-30 stratified-sample rule, the strata, who draws the sample, or which files to compare. The reviewer chose those (above).
2. **The harness has no way to run a chosen case list.** `--subset` takes only `smoke`: every 13th case, 112 cases (7.7%), fixed, not random and below 10%. A reviewer has to write a driver around the readers, as here, or run the full corpus. A `--cases <file>` option, plus a sentence in the README, would close this.
3. **Python 3.13 is assumed, not explained.** Ubuntu 24.04's own Python is 3.12. The README lists "Python 3.13" but not where to get it, nor that `python3.13 -m venv` needs the `python3.13-venv` package. In this workspace both were already installed as `3.13.18-1+noble1`, a third-party build, not from the Ubuntu archive. A reader on a stock Ubuntu 24.04 machine would be stuck at step 3.
4. **It does not say which commit to check out.** The README does not say that a re-run should check out the run's commit, which is in `env.json → git.sha`, or that a later commit is fine only if `corpus/`, `harness/` and `apps/web/lib/data/csv/` are unchanged. This review checked that by hand with `git diff 181e089 HEAD`.
5. **`markers_intact` for failed reads is not defined.** For a read with `parsed = false`, the committed rows have `markers_intact = false`; all 10,833 failed reads have it. The protocol defines the metric over "the output" and does not say what it is when there is none. It does not affect `mojibake` or `silent_wrong`, which both require `parsed`, but a reader of the raw data could take it as a finding. One line in the protocol or `dictionary.json` would settle it.
6. **`summaryRows()` depends on the order of its input.** `summaryRows()` keeps engines and levels in first-seen order, so anyone who recomputes summary rows from a subset or a re-sorted `raw.json` must sort it as `run.mjs` does first. Neither the protocol's "Analysis plan" nor the README says so. Values are unaffected.
7. **The README's description of `npm test` hides one test until a run exists.** The test "a run's raw.csv and raw.json agree, when a run is present in out/" is skipped on a fresh checkout and runs only after a bench run. That is expected, but the README doesn't say it, so a first `npm test` shows "skipped 1" with no explanation.
8. **Smaller points:**
   - `apps/web`'s `npm ci` prints `npm audit` warnings. They are not relevant to the run, but a reviewer may wonder.
   - The protocol's "Readers" section says the locale is "set by the harness". That is true: `runEnv()` in `harness/env.mjs` sets it. A run that calls a reader script directly, outside the harness, would not get it.
   - The results have a single `pathway` value, `default`. The protocol does not use the word "pathway", so "every pathway" here means that one value.

## Verdict

**Confirmed with notes.**

- The independent stratified re-run reproduced every committed value exactly: 196 cases (13.5%), every factor level, all 9 readers, 3 repeats, 179,928 compared fields.
- A scorer written from the protocol text alone agrees with all 17,640 committed metric values it checked.
- The README's full run reproduces `raw.csv`/`raw.json` (39,312 rows) and `summary.csv` byte for byte, and `summary.json` except for `run_id`.
- The notes are documentation gaps (1–8 above). None changes a number.
