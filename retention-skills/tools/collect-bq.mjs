// collect-bq.mjs — run every BigQuery input of the Retention Monthly Report for one month.
//
//   node retention-skills/tools/collect-bq.mjs --month 2026-10 [--max-gb 3]
//
// Writes retention-skills/output/<YYYY-MM>/bq.json with month M and M-1 for:
//   email     sql/reports/monthly/email_monthly.sql
//   onezero   sql/reports/monthly/onezero_autochartist_monthly.sql
//   push_currents  sql/reports/monthly/push_monthly.sql   (cross-check / fallback for push)
//   push_targets   retention-skills/sql/push_targets_monthly.sql (id list for the Braze MCP pull)
// Every query is dry-run first and refused above the byte ceiling (CLAUDE.md cost rule).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setMonth, runSql } from './bq.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILLS = resolve(HERE, '..');
const REPO = resolve(SKILLS, '..');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const month = opt('--month');
const maxGb = Number(opt('--max-gb') || 3);
if (!/^\d{4}-\d{2}$/.test(month || '')) { console.error('usage: node collect-bq.mjs --month YYYY-MM [--max-gb 3]'); process.exit(2); }

const prevMonth = (() => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 7); })();

const QUERIES = {
  email: join(REPO, 'sql/reports/monthly/email_monthly.sql'),
  onezero: join(REPO, 'sql/reports/monthly/onezero_autochartist_monthly.sql'),
  push_currents: join(REPO, 'sql/reports/monthly/push_monthly.sql'),
  push_targets: join(SKILLS, 'sql/push_targets_monthly.sql'),
};

/** bq --format=json returns every scalar as a string; turn numeric strings back into numbers. */
function coerce(v) {
  if (Array.isArray(v)) return v.map(coerce);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, coerce(x)]));
  if (typeof v === 'string' && /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(v)) return Number(v);
  return v;
}

const out = { month, previous_month: prevMonth, generated_at: new Date().toISOString(), queries: {} };
for (const [key, file] of Object.entries(QUERIES)) {
  const sql = setMonth(readFileSync(file, 'utf8').replace(/^﻿/, ''), month);
  process.stderr.write(`[collect-bq] ${key}: dry run + run (${file.replace(REPO, '.')}) ... `);
  const { bytes, rows } = runSql(sql, { maxGb });
  process.stderr.write(`${(bytes / 1e9).toFixed(2)} GB, ${rows.length} rows\n`);
  out.queries[key] = { file: file.replace(REPO + '\\', '').replace(REPO + '/', '').replace(/\\/g, '/'), bytes_processed: bytes, row_count: rows.length };
  const data = coerce(rows);
  if (key === 'push_targets') {
    out[key] = data;
  } else {
    out[key] = {
      current: data.find((r) => String(r.month_start).startsWith(month)) || null,
      previous: data.find((r) => String(r.month_start).startsWith(prevMonth)) || null,
    };
  }
}

const dir = join(SKILLS, 'output', month);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'bq.json'), JSON.stringify(out, null, 2));
const missing = ['email', 'onezero', 'push_currents'].filter((k) => !out[k].current);
console.log(JSON.stringify({ written: join(dir, 'bq.json'), missing_current_month: missing,
  push_targets: { ids_current: new Set(out.push_targets.filter((r) => String(r.month_start).startsWith(month)).map((r) => r.id)).size,
                  ids_previous: new Set(out.push_targets.filter((r) => String(r.month_start).startsWith(prevMonth)).map((r) => r.id)).size } }, null, 2));
if (missing.length) process.exit(1);
