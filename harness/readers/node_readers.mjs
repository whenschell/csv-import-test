// R9 harness: the JavaScript readers, each with its default settings (protocol.md, "Readers").
//
//   node harness/readers/node_readers.mjs <corpus_dir> <out.jsonl> [reader ...]
//
// Same output as python_readers.py: one JSON line per file × reader, cells as [kind, text].
// - papaparse: Papa.parse(text) with its default config (delimiter and newline auto-detected,
//   header: false, dynamicTyping: false). The text is what a browser's FileReader.readAsText(file)
//   gives papaparse for a File: the WHATWG Encoding Standard's "decode" with UTF-8 as the fallback
//   (a byte-order mark picks UTF-8, UTF-16LE or UTF-16BE and is removed).
// - gft-csv: Greatest File Tools' CSV core (apps/web/lib/data/csv, 06E), as /tools/fix-csv/ uses it
//   before the user confirms anything: scan() detects the encoding and delimiter, then readRecords()
//   reads every record with them.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Papa from "papaparse";

// Greatest File Tools' CSV core is not part of this standalone repository. To run gft-csv, set
// GFT_CSV_CORE to the path of the core's index.ts; without it, the harness records gft-csv under
// not_run (so a run here is never publishable) and its published rows stay as they are in results/.
const GFT_CSV_CORE = process.env.GFT_CSV_CORE;
const core = GFT_CSV_CORE ? await import(pathToFileURL(path.resolve(GFT_CSV_CORE)).href) : null;
export const GFT_AVAILABLE = core !== null;
export const GFT_NOT_AVAILABLE_REASON = "Greatest File Tools' CSV core is not in this repository (set GFT_CSV_CORE)";

export const READERS = ["papaparse", "gft-csv"];
export const GFT_ENGINE = core?.ENGINE ?? null;

const DELIMITER_NAMES = { ",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe" };
const str = (s) => ["str", s];

/** WHATWG "decode" (Encoding Standard §6): BOM sniffing first, otherwise the fallback encoding. */
export function whatwgDecode(bytes, fallback = "utf-8") {
  let label = fallback, start = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) { label = "utf-8"; start = 3; }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { label = "utf-16be"; start = 2; }
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) { label = "utf-16le"; start = 2; }
  return new TextDecoder(label, { ignoreBOM: true }).decode(bytes.subarray(start));
}

function split(records) {
  if (!records.length) return { header: [], rows: [] };
  return { header: records[0].map(str), rows: records.slice(1).map((r) => r.map(str)) };
}

export async function readPapaparse(bytes) {
  const res = Papa.parse(whatwgDecode(bytes));
  return { ...split(res.data), detected: { delimiter: DELIMITER_NAMES[res.meta.delimiter] ?? res.meta.delimiter } };
}

export async function readGft(bytes) {
  if (!core) throw new Error(GFT_NOT_AVAILABLE_REASON);
  const { scanBytes, readRecords, bytesToStream } = core;
  const scan = await scanBytes(bytes);
  const records = [];
  await readRecords(bytesToStream(bytes), { encoding: scan.encoding.encoding, delimiter: scan.dialect.delimiter }, (fields) => { records.push(fields.slice()); });
  return {
    ...split(records),
    detected: {
      delimiter: scan.dialect.delimiter === null ? "none" : DELIMITER_NAMES[scan.dialect.delimiter],
      encoding: scan.encoding.encoding,
    },
  };
}

const FUNCS = { papaparse: readPapaparse, "gft-csv": readGft };

export async function runNodeReaders(corpus, out, readers = READERS) {
  const cases = JSON.parse(fs.readFileSync(path.join(corpus, "manifest.json"), "utf8")).cases;
  const lines = [];
  for (const c of cases) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(corpus, c.file)));
    for (const r of readers) {
      const rec = { case: c.id, reader: r };
      try {
        const { header, rows, detected } = await FUNCS[r](bytes);
        Object.assign(rec, { parsed: true, error: "", header, rows, detected });
      } catch (e) {
        Object.assign(rec, { parsed: false, error: e?.code ? `${e.name}:${e.code}` : (e?.name ?? "Error"), header: [], rows: [], detected: {} });
      }
      lines.push(JSON.stringify(rec));
    }
  }
  fs.writeFileSync(out, lines.join("\n") + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const [corpus, out, ...readers] = process.argv.slice(2);
  await runNodeReaders(corpus, out, readers.length ? readers : READERS);
}
