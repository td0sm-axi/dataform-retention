// Harvest the Braze design-time canvas step dictionary (step id -> name / type / routing) from the
// REST API and emit NDJSON for `bq load`. Read surface verified in probe 13:
//   host https://rest.iad-06.braze.com ; key carries canvas.list + canvas.details.
// The key is read from the git-ignored .env (BRAZE_API_KEY / BRAZE_REST_HOST) and is NEVER printed.
//
// Usage:  node scripts/harvest_braze_canvas_dictionary.mjs
// Output: scripts/out/canvas_dictionary.ndjson  (+ a console summary, no secrets)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// --- minimal .env loader (no dependency) ---
function loadEnv() {
  const envPath = path.join(ROOT, ".env");
  const env = {};
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return env;
}

const env = loadEnv();
const HOST = (env.BRAZE_REST_HOST || process.env.BRAZE_REST_HOST || "").replace(/\/+$/, "");
const KEY = env.BRAZE_API_KEY || process.env.BRAZE_API_KEY || "";
if (!HOST || !KEY) {
  console.error("Missing BRAZE_REST_HOST / BRAZE_API_KEY in .env — cannot harvest. (Key never printed.)");
  process.exit(2);
}

const HEADERS = { Authorization: `Bearer ${KEY}` };
const MAX_PAGES = 100;          // safety cap on /canvas/list pagination (100 canvases/page)
const DETAIL_CONCURRENCY = 5;   // polite parallelism; canvas.details limit is 250k/hr

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.replace(/canvas_id=[^&]*/, "canvas_id=…")}`);
  return res.json();
}

async function listCanvases() {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await getJson(`${HOST}/canvas/list?page=${page}`);
    const batch = data.canvases || [];
    if (batch.length === 0) break;
    for (const c of batch) out.push({ id: c.id, name: c.name });
    if (batch.length < 100) break;
  }
  return out;
}

// Flatten one /canvas/details response into per-step dictionary rows.
function flattenDetails(canvasId, canvasName, details) {
  const rows = [];
  const steps = Array.isArray(details.steps) ? details.steps : [];
  for (const s of steps) {
    const nextIds = Array.isArray(s.next_step_ids) ? s.next_step_ids
      : Array.isArray(s.next_paths) ? s.next_paths.map((p) => p.next_step_id).filter(Boolean)
      : [];
    rows.push({
      canvas_id: canvasId,
      canvas_name: canvasName ?? details.name ?? null,
      canvas_step_id: s.id ?? null,
      canvas_step_name: s.name ?? null,
      step_type: s.type ?? null,
      channels: Array.isArray(s.channels) ? s.channels.join(",") : (s.channels ?? null),
      next_step_ids: JSON.stringify(nextIds),
      next_paths_json: s.next_paths ? JSON.stringify(s.next_paths) : null,
    });
  }
  // Fall back to a single canvas-level row if a canvas exposes no steps[] (still records the canvas).
  if (rows.length === 0) {
    rows.push({
      canvas_id: canvasId, canvas_name: canvasName ?? details.name ?? null,
      canvas_step_id: null, canvas_step_name: null, step_type: null,
      channels: Array.isArray(details.channels) ? details.channels.join(",") : null,
      next_step_ids: "[]", next_paths_json: null,
    });
  }
  return rows;
}

async function mapLimit(items, limit, fn) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try { results[idx] = await fn(items[idx]); }
      catch (e) { results[idx] = { __error: String(e.message || e) }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function main() {
  console.log(`Harvesting canvas dictionary from ${HOST} …`);
  const canvases = await listCanvases();
  console.log(`/canvas/list -> ${canvases.length} canvases`);

  const perCanvas = await mapLimit(canvases, DETAIL_CONCURRENCY, async (c) => {
    const details = await getJson(`${HOST}/canvas/details?canvas_id=${encodeURIComponent(c.id)}`);
    return flattenDetails(c.id, c.name, details);
  });

  const rows = [];
  let errors = 0;
  for (const r of perCanvas) {
    if (r && r.__error) { errors++; continue; }
    if (Array.isArray(r)) rows.push(...r);
  }

  const outDir = path.join(__dirname, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "canvas_dictionary.ndjson");
  fs.writeFileSync(outFile, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

  console.log(`Wrote ${rows.length} step rows (${errors} canvas detail errors) -> ${outFile}`);
}

main().catch((e) => { console.error("Harvest failed:", e.message); process.exit(1); });
