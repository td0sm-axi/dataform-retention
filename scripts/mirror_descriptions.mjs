// Mirror catalog/dictionary.yaml column descriptions into BigQuery column descriptions on the agent
// marts (build checklist B4). Run AFTER the marts are built:  node scripts/mirror_descriptions.mjs
// Table-level descriptions are already set by each Dataform model's `description`.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT = "owox-bi-439508";
const DATASET = "retention_agent";

// dictionary: table -> { column -> description }
const text = fs.readFileSync(path.join(ROOT, "catalog", "dictionary.yaml"), "utf8");
const byTable = {};
for (const m of text.matchAll(/table:\s*([A-Za-z0-9_]+),\s*column:\s*([A-Za-z0-9_]+),\s*is_pii:\s*\w+,\s*description:\s*"([^"]*)"/g)) {
  (byTable[m[1]] ||= {})[m[2]] = m[3];
}

let updated = 0;
for (const [table, cols] of Object.entries(byTable)) {
  const fq = `${PROJECT}:${DATASET}.${table}`;
  let schema;
  try {
    // bq is bq.cmd on Windows -> shell:true so it resolves on PATH.
    schema = JSON.parse(execFileSync("bq", ["show", "--schema", "--format=json", fq], { encoding: "utf8", shell: true }));
  } catch (e) {
    console.error(`skip ${table}: ${e.message.split("\n")[0]}`);
    continue;
  }
  for (const field of schema) {
    if (cols[field.name]) field.description = cols[field.name];
  }
  const tmp = path.join(os.tmpdir(), `schema_${table}.json`);
  fs.writeFileSync(tmp, JSON.stringify(schema));
  execFileSync("bq", ["update", fq, tmp], { encoding: "utf8", shell: true });
  updated++;
  console.log(`updated column descriptions: ${table} (${Object.keys(cols).length} documented)`);
}
console.log(`Done. ${updated} agent tables updated.`);
