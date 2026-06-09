// Generate includes/catalog_columns.js (a STATIC array of documented {table, column} pairs) from
// catalog/dictionary.yaml. Dataform includes run in a vm2 sandbox without `fs`, so the dictionary is
// baked into a static include at build time. Run before `dataform compile`:
//   node scripts/gen_catalog_include.mjs
// The Node CI gate (scripts/check_catalog_drift.mjs) checks the YAML itself against live BigQuery.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const text = fs.readFileSync(path.join(ROOT, "catalog", "dictionary.yaml"), "utf8");
const pairs = [...text.matchAll(/table:\s*([A-Za-z0-9_]+),\s*column:\s*([A-Za-z0-9_]+)/g)]
  .map((m) => ({ table: m[1], column: m[2] }));

const out = `// AUTO-GENERATED from catalog/dictionary.yaml by scripts/gen_catalog_include.mjs — do not edit by hand.
// Static so it can be read inside the Dataform vm2 sandbox (which has no fs). Regenerate after editing
// the dictionary, then recompile.
module.exports = { pairs: ${JSON.stringify(pairs, null, 2)} };
`;
fs.writeFileSync(path.join(ROOT, "includes", "catalog_columns.js"), out);
console.log(`Wrote includes/catalog_columns.js with ${pairs.length} documented columns.`);
