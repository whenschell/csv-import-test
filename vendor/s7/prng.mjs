// Seeded PRNG and content checksum for the CSV test corpus (mulberry32 + FNV-1a). Deterministic across Node and browsers.
// Moved from spike S7 (spike/05-csv, lib/prng.mjs) unchanged; the corpus depends on this exact sequence.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRng(seed) {
  const next = mulberry32(seed);
  const rng = {
    next,
    int(min, max) { return min + Math.floor(next() * (max - min + 1)); },
    pick(arr) { return arr[Math.floor(next() * arr.length)]; },
    chance(p) { return next() < p; },
    fork(label) {
      // Derive an independent stream for a sub-task, keyed by a label.
      let h = 2166136261 ^ (seed >>> 0);
      for (let i = 0; i < label.length; i++) { h ^= label.charCodeAt(i); h = Math.imul(h, 16777619); }
      return makeRng(h >>> 0);
    },
  };
  return rng;
}

// FNV-1a 32-bit over UTF-16 code units. Used as the ground-truth content checksum.
export const FNV_OFFSET = 2166136261;
export function fnvUpdate(h, s) {
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// Cells are separated by U+001F and records by U+001E inside the checksum stream.
export function checksumRecords(records, h = FNV_OFFSET) {
  for (const rec of records) {
    for (let i = 0; i < rec.length; i++) { if (i) h = fnvUpdate(h, "\u001f"); h = fnvUpdate(h, rec[i]); }
    h = fnvUpdate(h, "\u001e");
  }
  return h >>> 0;
}
