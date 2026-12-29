# R9 CSV import test – protocol (pre-registration)

**Version:** 1.0.0 · **Written:** 2026-12-21 · **Status:** APPROVED. Will Henschell approved the questions,
the case matrix, the readers, the metrics and the cell equality rule as drafted on 2026-12-22 ("Approve as
drafted"), including the extra-empty-record choice (silently wrong in the primary metric,
with the secondary metric that ignores those records). Every change after this approval is listed under
"Deviations".

This protocol contains no expected results. It says what is measured and how; the data says what happens.

## Questions

1. With its default settings, which readers return every row, column and cell of each file correctly?
2. For which encodings (UTF-8, UTF-8 with a byte-order mark, UTF-16LE with a byte-order mark,
   Windows-1252) does each reader fail with an error, and for which does it return text that has changed?
3. For which delimiters (comma, semicolon, tab, pipe) does each reader return the wrong shape?
4. Do embedded delimiters, embedded line breaks and doubled quotes inside quoted cells change any
   reader's result?
5. Does the line ending (LF or CRLF) change any reader's result?
6. What does each reader do with a repeated or an empty header name?
7. With a semicolon delimiter and a decimal comma, which readers keep the amounts' values?
8. How often is a read **silently wrong**: no error, but a wrong shape or a wrong cell? (The primary metric.)

## Scope

- A study of how tools read CSV files. It is **not** a practice dataset, an exercise set or a lesson; the
  files are synthetic probes and copy nothing from any teaching material.
- Default settings only. Each reader is called the way its documentation's first example calls it. No
  option that changes parsing is set.
- Excel and Google Sheets are out of scope unless the owner runs them by hand from this protocol;
  such rows would be labelled "owner-run" with the app version and date.

## Corpus

Generator `corpus/generate.mjs`, version `r9-1.0.0`, seed **20261221**. It extends spike S7's generator
(the seeded mulberry32 PRNG and the RFC 4180 writer are imported from `apps/web/test/corpus/csv/`).
Each case's content comes from its own PRNG fork keyed by the case id. `corpus/SHA256SUMS` pins every file.

Every file has a header row and **12 data rows × 6 columns**: `id` (integer 1–12), `label` and `city`
(text), `amount` (two decimal places, 1.00–999.99), `date` (ISO `YYYY-MM-DD`), `note` (text). Every record
ends with the file's line ending, the last one included. Quotes are used only where RFC 4180 needs them.

### Case matrix

| Factor | Levels |
|---|---|
| Encoding | UTF-8 · UTF-8 with BOM · UTF-16LE with BOM · Windows-1252 |
| Delimiter | `,` · `;` · tab · `\|` |
| Quoting (the `note` cell of even data rows) | none (nothing needs quoting) · an embedded delimiter · an embedded line break (the file's own line ending) · a double quote (written doubled) |
| Line ending | LF · CRLF |
| Header | normal · duplicate (column 6 repeats column 2's name) · blank (column 3's name is empty) |
| Script of the text cells (the markers) | ASCII · Latin accents · CJK · emoji |

Full factorial, except that Windows-1252 can't represent CJK or emoji, so those cells don't exist:
14 encoding × script pairs × 4 × 4 × 2 × 3 = **1,344 matrix cases**.

**Decimal comma set:** semicolon delimiter, normal header, amounts written with a decimal comma, every
encoding × script pair × quoting × line ending: **112 cases**. Total **1,456 files**.

## Readers

All run on Linux under the `C.UTF-8` locale with `TZ=UTC` (set by the harness; `PYTHONUTF8` unset).

| Id | Call | Notes |
|---|---|---|
| `python-csv` | `csv.reader(open(path, newline=""))` | Python's default text encoding (`locale.getpreferredencoding`, recorded) |
| `python-csv-sniffer` | the csv documentation's Sniffer example: `Sniffer().sniff(f.read(1024))`, then `csv.reader(f, dialect)` | |
| `pandas` | `pandas.read_csv(path)` | |
| `polars` | `polars.read_csv(path)` | |
| `duckdb` | `SELECT * FROM read_csv('<path>')` (auto-detect) | |
| `readr` | `readr::read_csv(path)` | `show_col_types`/`progress` off: messages only |
| `base-read-csv` | `utils::read.csv(path)` | |
| `papaparse` | `Papa.parse(text)` | the text a browser's `FileReader.readAsText(file)` would give (WHATWG decode: BOM sniffing, UTF-8 fallback) |
| `gft-csv` | Greatest File Tools' CSV core (not included in this repository): `scanBytes()` detects encoding and delimiter, `readRecords()` reads with them | what /tools/fix-csv/ does before the user confirms anything |

Versions are pinned (`requirements.txt`, `package-lock.json`, Ubuntu 24.04's `r-base-core 4.3.3`,
`r-cran-readr 2.1.5`, `r-cran-jsonlite 1.8.8`) and recorded per run in `env.json`.

**Deviation from 13's list, recorded before any run:** 13 T3 asked for papaparse "with its default settings
and with auto-detect". In papaparse 5.x the default configuration already auto-detects the delimiter and
line ending (`delimiter: ""`, `newline: ""`), so the two are one configuration, run once.

For readers that return every record (python-csv, python-csv-sniffer, papaparse, gft-csv) the first record
is taken as the header row. Readers that consume a header row (pandas, polars, duckdb, readr, base-read-csv)
report its names as the header. Nothing is post-processed before scoring.

## Metrics (per case × reader)

- `parsed`: the reader returned without an error.
- `shape_ok`: 6 header cells, 12 data rows, 6 cells in every data row.
- `header_exact`: the 6 header cells are strings equal to the written names.
- `cells_matched` / `cells_exact`: ground-truth data cells equal to the reader's cell at the same position,
  by the cell equality rule below; `cells_exact` = matched / 72.
- `markers_intact`: every marker text written in the file appears unchanged somewhere in the output.
- `mojibake`: parsed and not `markers_intact`.
- **`silent_wrong`** (primary): parsed, and the shape is wrong or a data cell is wrong. Header names are not
  part of it (`header_exact` covers them).
- Secondary, pre-registered: `extra_blank_rows` (trailing rows whose cells are all empty or null),
  `shape_ok_trimmed` and `silent_wrong_trimmed` (the same tests after dropping those rows). A reader may
  return a final empty record after the last line break; the secondary metrics let a reader tell that
  apart from other errors, while the primary metric scores the read as returned.
- `delimiter_detected`, `encoding_detected`: reported by the readers that report them.

### Cell equality

A reader's cell equals the ground-truth cell when: (1) it is a string equal to the written text; (2) it is
null and the written text is empty; (3) it is a number in the `id` or `amount` column equal to the
written value (so `974,20` read as the number 974.2 is equal); (4) it is a date equal to the written ISO
date, or a datetime at midnight of that date with no zone. Anything else is not equal.

## Repeats and stability

Every read is deterministic. Each publishable run reads every file 3 times; the three outputs of each
case × reader must be byte-identical (`summary.json → stability`). If not, the run is not publishable and
every value is kept and reported as a finding.

## Analysis plan

- Unit of analysis: case × reader, repeat 1.
- Per reader: counts and percentages (one decimal place, half away from zero) of `parsed`, failed,
  exact (parsed, `shape_ok`, `header_exact` and all 72 cells), `silent_wrong`, `silent_wrong_trimmed` and
  `mojibake`; the same broken down by each factor (`summary.csv`).
- The facts map in `summary.json` holds every number a page may print; its keys and formulas are in
  `harness/summarize.mjs`. A page prints numbers only through those facts (13 Task 5).
- No statistical test: the outcome of each cell is deterministic, so counts are reported as they are.
- Thresholds and tolerances: none for deterministic fields; they must match exactly on a re-run with the
  same versions (see REVIEW-1.0.0.md).

## Limitations known before the run

- Synthetic files of 12 rows: large files, very wide files, and the first-N-rows sampling that type and
  dialect sniffers use are not tested.
- Default settings only: every reader has options that read these files correctly.
- One machine and OS per run (Linux); Windows' default encodings and locales differ.
- Python's `csv` result depends on the locale's default encoding; the harness fixes `C.UTF-8`.
- papaparse is measured in Node with the browser's decoding rule, not in a browser.
- Excel and Google Sheets are not measured unless the owner runs them.

## Deviations

- 2026-12-25 (public copy only): references to the source repository's internal planning labels were
  removed, and the GFT core's internal path was replaced by "not included in this repository". No question,
  case, reader, metric or rule changed.
