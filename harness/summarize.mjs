// R9 harness: summary tables and the named `facts` map (protocol.md, "Analysis plan").
// Every number a research page may print comes from `facts` (13 Task 5, research:verify).
// Pure functions over raw rows; repeat 1 is summarised (the repeats must be identical, or the run
// is flagged and not publishable).

export const FACTORS = ["all", "encoding_bom", "delimiter", "quoting", "line_ending", "header_variant", "script", "set"];

const levelOf = (row, factor) => {
  if (factor === "all") return "all";
  if (factor === "encoding_bom") return row.bom ? `${row.encoding}+bom` : row.encoding;
  return String(row[factor]);
};

/** exact: read with no error, right shape, every data cell and every header name equal. */
export const isExact = (r) => r.parsed && r.shape_ok && r.header_exact && r.cells_matched === r.cells_total;

/** Percentage rounded to one decimal place (half away from zero, on the exact ratio). */
export function pct(n, d) {
  if (!d) return 0;
  const x = (1000 * n) / d;
  return Math.sign(x) * Math.round(Math.abs(x)) / 10;
}

function tally(rows) {
  return {
    n: rows.length,
    parsed: rows.filter((r) => r.parsed).length,
    exact: rows.filter(isExact).length,
    silent_wrong: rows.filter((r) => r.silent_wrong).length,
    silent_wrong_trimmed: rows.filter((r) => r.silent_wrong_trimmed).length,
    mojibake: rows.filter((r) => r.mojibake).length,
    header_exact: rows.filter((r) => r.header_exact).length,
  };
}

/** summary rows: engine × factor × level with counts (summary.csv). */
export function summaryRows(raw) {
  const first = raw.filter((r) => r.repeat === 1);
  const engines = [...new Set(first.map((r) => r.engine))];
  const out = [];
  for (const engine of engines) {
    const er = first.filter((r) => r.engine === engine);
    for (const factor of FACTORS) {
      const levels = [...new Set(er.map((r) => levelOf(r, factor)))];
      for (const level of levels) {
        const t = tally(er.filter((r) => levelOf(r, factor) === level));
        out.push({ engine, factor, level, ...t });
      }
    }
  }
  return out;
}

/**
 * The facts map. Keys and formulas (protocol.md lists the same):
 *   corpus.cases                       distinct case_id
 *   readers.count                      distinct engine
 *   observations.count                 rows with repeat = 1
 *   <engine>.cases                     rows of the engine
 *   <engine>.parsed / .failed          parsed = true / false
 *   <engine>.exact                     isExact
 *   <engine>.silent_wrong / .mojibake  silent_wrong / mojibake = true
 *   <engine>.silent_wrong_trimmed      silent_wrong_trimmed = true (secondary)
 *   <engine>.<metric>_pct              pct(count, <engine>.cases), one decimal place
 */
export function facts(raw) {
  const first = raw.filter((r) => r.repeat === 1);
  const f = {
    "corpus.cases": new Set(first.map((r) => r.case_id)).size,
    "readers.count": new Set(first.map((r) => r.engine)).size,
    "observations.count": first.length,
  };
  for (const engine of [...new Set(first.map((r) => r.engine))].sort()) {
    const t = tally(first.filter((r) => r.engine === engine));
    f[`${engine}.cases`] = t.n;
    f[`${engine}.parsed`] = t.parsed;
    f[`${engine}.failed`] = t.n - t.parsed;
    f[`${engine}.exact`] = t.exact;
    f[`${engine}.silent_wrong`] = t.silent_wrong;
    f[`${engine}.mojibake`] = t.mojibake;
    f[`${engine}.silent_wrong_trimmed`] = t.silent_wrong_trimmed;
    for (const k of ["parsed", "failed", "exact", "silent_wrong", "silent_wrong_trimmed", "mojibake"]) f[`${engine}.${k}_pct`] = pct(f[`${engine}.${k}`], t.n);
  }
  return f;
}
