// CI drift gate: every catalog/dictionary column must resolve to a real agent_* mart column, and
// every agent_* mart column must be documented in the dictionary (no drift in either direction).
// Also checks every metric's source_mart exists and its filter columns are real.
// Run AFTER the marts are built:  node scripts/check_catalog_drift.mjs   (exit 0 = in sync, 1 = drift)
//
// Uses regex extraction over the controlled YAML (no YAML dep) + `bq` for INFORMATION_SCHEMA.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATASET = "retention_agent";
const PROJECT = "owox-bi-439508";

function read(f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); }

// --- dictionary (table, column) pairs ---
const dictText = read("catalog/dictionary.yaml");
const dictPairs = [...dictText.matchAll(/table:\s*([A-Za-z0-9_]+),\s*column:\s*([A-Za-z0-9_]+)/g)]
  .map((m) => ({ table: m[1], column: m[2] }));

// --- metrics: source_mart + filters ---
const metricsText = read("catalog/metrics.yaml");
const metricBlocks = metricsText.split(/\n\s*-\s+name:\s*/).slice(1);
const metrics = metricBlocks.map((b) => {
  const name = (b.match(/^([A-Za-z0-9_]+)/) || [])[1];
  const sourceMart = (b.match(/source_mart:\s*([A-Za-z0-9_]+)/) || [])[1];
  const filtersRaw = (b.match(/filters:\s*\[([^\]]*)\]/) || [])[1] || "";
  const filters = filtersRaw.split(",").map((s) => s.trim()).filter(Boolean);
  return { name, sourceMart, filters };
});

// --- live BigQuery columns ---
const sql =
  `SELECT table_name, column_name FROM \`${PROJECT}.${DATASET}\`.INFORMATION_SCHEMA.COLUMNS ` +
  `WHERE table_name LIKE 'agent_%'`;
let rows;
try {
  // bq is bq.cmd on Windows -> needs a shell; pass the SQL over stdin to avoid quoting.
  const out = execFileSync("bq", ["query", "--use_legacy_sql=false", "--format=json", "--max_rows=10000"],
    { input: sql, encoding: "utf8", shell: true });
  rows = JSON.parse(out);
} catch (e) {
  console.error("Could not read INFORMATION_SCHEMA (are the agent marts built yet?):", e.message);
  process.exit(2);
}
const bqCols = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
const bqColsByTable = {};
for (const r of rows) (bqColsByTable[r.table_name] ||= new Set()).add(r.column_name);

const errors = [];

// 1) dictionary -> BQ
for (const { table, column } of dictPairs) {
  if (!bqCols.has(`${table}.${column}`)) errors.push(`dictionary references missing column ${table}.${column}`);
}
// 2) BQ -> dictionary
const documented = new Set(dictPairs.map((p) => `${p.table}.${p.column}`));
for (const col of bqCols) {
  if (!documented.has(col)) errors.push(`undocumented agent-mart column (no dictionary entry): ${col}`);
}
// 3) metrics -> BQ
for (const m of metrics) {
  if (!m.sourceMart) { errors.push(`metric '${m.name}' has no source_mart`); continue; }
  if (!bqColsByTable[m.sourceMart]) { errors.push(`metric '${m.name}' source_mart '${m.sourceMart}' is not an agent_* table`); continue; }
  for (const f of m.filters) {
    if (!bqColsByTable[m.sourceMart].has(f)) errors.push(`metric '${m.name}' filter '${f}' is not a column of ${m.sourceMart}`);
  }
}

console.log(`Checked ${dictPairs.length} dictionary columns, ${metrics.length} metrics against ${bqCols.size} live agent-mart columns.`);
if (errors.length) {
  console.error(`\nCATALOG DRIFT (${errors.length}):`);
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
console.log("OK — catalog/dictionary and agent marts are in sync.");
