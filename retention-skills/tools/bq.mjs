// bq.mjs — run a BigQuery SQL file through the `bq` CLI with a dry-run byte check first.
// Used by the retention-monthly-report skills. Node >= 18, no npm dependencies.
//
//   node bq.mjs <file.sql> [--month YYYY-MM] [--max-gb 3] [--out result.json]
//
// --month rewrites the `DECLARE month_start DATE DEFAULT DATE 'YYYY-MM-DD'` line, so the
// committed SQL in sql/reports/monthly/ is never edited. The query goes to bq on stdin
// (no BOM, no shell quoting), and the run is refused if the dry run exceeds --max-gb.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function setMonth(sql, month) {
  if (!month) return sql;
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error(`--month must be YYYY-MM, got ${month}`);
  const re = /(DECLARE\s+month_start\s+DATE\s+DEFAULT\s+DATE\s+')\d{4}-\d{2}-\d{2}(')/i;
  if (!re.test(sql)) throw new Error('SQL has no `DECLARE month_start DATE DEFAULT DATE \'YYYY-MM-DD\'` line to set');
  return sql.replace(re, `$1${month}-01$2`);
}

function bq(args, stdin) {
  // bq is a .cmd on Windows, so it must run through a shell; the SQL itself goes on stdin.
  const r = spawnSync('bq', args, { input: stdin, encoding: 'utf8', shell: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw r.error;
  return r;
}

/** Dry-runs, enforces the byte ceiling, runs, and returns { bytes, rows }. */
export function runSql(sql, { maxGb = 3 } = {}) {
  const dry = bq(['query', '--use_legacy_sql=false', '--dry_run', '--format=json'], sql);
  if (dry.status !== 0) throw new Error(`dry run failed:\n${dry.stderr || dry.stdout}`);
  let bytes = null;
  try { bytes = Number(JSON.parse(dry.stdout).statistics.totalBytesProcessed); } catch {
    const m = /(\d+) bytes/.exec(dry.stdout + dry.stderr); bytes = m ? Number(m[1]) : null;
  }
  if (bytes == null) throw new Error(`could not read dry-run bytes:\n${dry.stdout}${dry.stderr}`);
  if (bytes > maxGb * 1e9) throw new Error(`dry run says ${(bytes / 1e9).toFixed(2)} GB > ceiling ${maxGb} GB; refusing to run`);
  const run = bq(['query', '--use_legacy_sql=false', '--format=json', '--max_rows=10000',
    `--maximum_bytes_billed=${Math.ceil(maxGb * 1e9)}`], sql);
  if (run.status !== 0) throw new Error(`query failed:\n${run.stderr || run.stdout}`);
  // A plain query prints [ {row}, ... ]; a script (DECLARE ...) prints [ [rows of stmt 1], ..., [rows of
  // the final SELECT] ]. Normalise both to the final statement's rows.
  let parsed;
  try { parsed = JSON.parse(run.stdout.trim()); } catch {
    const arrays = topLevelJsonArrays(run.stdout);
    parsed = arrays.length ? JSON.parse(arrays[arrays.length - 1]) : [];
  }
  const rows = Array.isArray(parsed) && parsed.length && parsed.every(Array.isArray) ? parsed[parsed.length - 1] : parsed;
  return { bytes, rows };
}

/** Splits text into its top-level JSON array substrings (bracket depth, string-aware). */
function topLevelJsonArrays(text) {
  const out = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { if (depth > 0) inStr = true; continue; }
    if (c === '[' || c === '{') { if (depth === 0) { if (c !== '[') continue; start = i; } depth++; }
    else if ((c === ']' || c === '}') && depth > 0) { depth--; if (depth === 0) out.push(text.slice(start, i + 1)); }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file) { console.error('usage: node bq.mjs <file.sql> [--month YYYY-MM] [--max-gb 3] [--out out.json]'); process.exit(2); }
  const opt = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
  const sql = setMonth(readFileSync(file, 'utf8').replace(/^﻿/, ''), opt('--month'));
  const res = runSql(sql, { maxGb: Number(opt('--max-gb') || 3) });
  const json = JSON.stringify({ file, month: opt('--month') || null, bytes_processed: res.bytes, rows: res.rows }, null, 2);
  if (opt('--out')) writeFileSync(opt('--out'), json); else console.log(json);
}
