// push.mjs — Push section of the Retention Monthly Report (skill 02-braze-push-monthly).
//
//   node push.mjs plan      --month 2026-10 [--with-previous] [--batch 10]
//       Reads output/<M>/bq.json (push_targets) and writes output/<M>/push-plan.json: the exact read-only Braze MCP
//       calls to make (canvas data summary per ≤11-day window, campaign data series per month), split into batches.
//   node push.mjs extract   --month 2026-10 [--transcripts <dir>]
//       Reads the Braze MCP responses verbatim from the Claude Code session transcripts (main session + subagents,
//       including outputs persisted to tool-results files) and writes output/<M>/push-mcp/extracted.jsonl.
//       No number is ever copied by a model.
//   node push.mjs aggregate --month 2026-10
//       Sums extracted.jsonl per month, checks coverage (every planned call answered) and cross-checks every id
//       against Currents; writes output/<M>/push.json (source "braze_mcp").
//   node push.mjs currents  --month 2026-10
//       Fallback (user's OK only): push.json from Currents (bq.json), influenced/total opens null.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const SKILLS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(SKILLS, '..');
const [mode, ...args] = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const flag = (k) => args.includes(k);
const month = opt('--month');
if (!['plan', 'extract', 'aggregate', 'currents'].includes(mode) || !/^\d{4}-\d{2}$/.test(month || '')) {
  console.error('usage: node push.mjs plan|extract|aggregate|currents --month YYYY-MM'); process.exit(2);
}
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));
const shift = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const prev = shift(month, -1);
const dir = join(SKILLS, 'output', month);
const mdir = join(dir, 'push-mcp');
const bqPath = join(dir, 'bq.json');
if (!existsSync(bqPath)) { console.error(`missing ${bqPath}: run collect-bq.mjs --month ${month} first`); process.exit(1); }
const bq = readJson(bqPath);
const settingsPath = join(SKILLS, 'config', 'report-settings.json');
const settings = existsSync(settingsPath) ? readJson(settingsPath) : {};
const APP_GROUP = opt('--app-group') || settings.braze?.app_group_id;

// ---------------------------------------------------------------- time windows (Europe/London)
function londonOffset(y, m, d) {
  const off = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', timeZoneName: 'shortOffset' })
    .formatToParts(new Date(Date.UTC(y, m - 1, d, 12))).find((p) => p.type === 'timeZoneName').value; // GMT | GMT+1
  const h = off === 'GMT' ? 0 : Number(off.replace('GMT', ''));
  return `${h >= 0 ? '+' : '-'}${String(Math.abs(h)).padStart(2, '0')}:00`;
}
const londonMidnight = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  const [yy, mm, dd] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}T00:00:00${londonOffset(yy, mm, dd)}`;
};
const londonNoon = (y, m, d) => londonMidnight(y, m, d).replace('T00:00:00', 'T12:00:00');
const daysIn = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
/** Braze canvas data summary is DAY-granular with BOTH ends inclusive (verified 2026-11-23: windows sharing a
 * boundary date double-count it) and the range must be < 14 days. So: non-overlapping date windows of ≤ 11 dates,
 * each bounded by noon timestamps so the date is unambiguous in any time zone. */
function canvasWindows(ym) {
  const [y, m] = ym.split('-').map(Number), n = daysIn(ym), k = Math.ceil(n / 11), out = [];
  let start = 1;
  for (let i = 0; i < k; i++) {
    const len = Math.floor(n / k) + (i < n % k ? 1 : 0), last = start + len - 1;
    const iso = (d) => `${ym}-${String(d).padStart(2, '0')}`;
    out.push({ window: i, first_date: iso(start), last_date: iso(last), starting_at: londonNoon(y, m, start), ending_at: londonNoon(y, m, last) });
    start += len;
  }
  return out;
}
const dateOf = (ts) => String(ts).slice(0, 10);
/** Campaign data series: daily buckets labelled by date, the last one being ending_at's date; filter to the month. */
const campaignSeries = (ym) => { const [y, m] = ym.split('-').map(Number); return { length: daysIn(ym) + 1, ending_at: londonMidnight(y, m + 1, 1) }; };

const targetsFor = (ym) => {
  const byId = new Map();
  for (const r of bq.push_targets.filter((r) => String(r.month_start).startsWith(ym))) {
    const t = byId.get(r.id) || { kind: r.kind, id: r.id, name: r.name, currents_sends: 0, currents_bounces: 0, currents_direct_opens: 0 };
    t.currents_sends += r.sends; t.currents_bounces += r.bounces; t.currents_direct_opens += r.direct_opens;
    byId.set(r.id, t);
  }
  return [...byId.values()].sort((a, b) => b.currents_sends - a.currents_sends);
};
const totals = (o) => ({ sends: o.sends, bounced: o.bounced, delivered: o.sends - o.bounced, directOpens: o.directOpens,
  influencedOpens: o.influencedOpens ?? null, totalOpens: o.influencedOpens == null ? null : o.directOpens + o.influencedOpens });

// ---------------------------------------------------------------- plan
if (mode === 'plan') {
  if (!APP_GROUP) { console.error('no Braze app_group_id: set braze.app_group_id in config/report-settings.json or pass --app-group'); process.exit(2); }
  const size = Number(opt('--batch') || 10);
  const months = flag('--with-previous') ? [month, prev] : [month];
  // Optional --prior <dir>: an earlier pull (push-plan.json + extracted.jsonl). A canvas call is skipped when an
  // earlier window that CONTAINS all its dates returned no push stats (a subset of an empty range is empty).
  const priorDir = opt('--prior');
  const priorEmpty = [];
  if (priorDir) {
    const pp = readJson(join(priorDir, 'push-plan.json'));
    const px = readFileSync(join(priorDir, 'extracted.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    for (const s of px.filter((l) => l.status === 'no_push' && l.kind === 'canvas')) {
      const w = pp.windows[s.month].find((x) => x.window === s.window);
      priorEmpty.push({ id: s.id, first: w.first_date || dateOf(w.starting_at), last: w.last_date || dateOf(w.ending_at) });
    }
  }
  const batches = [], skipped = [];
  for (const ym of months) {
    const ids = targetsFor(ym), pending = [];
    for (const t of ids) {
      if (t.kind === 'canvas') for (const w of canvasWindows(ym)) {
        const call = { tool: 'mcp__braze__get_canvas_data_summary', id: t.id, name: t.name,
          args: { app_group_id: APP_GROUP, canvas_id: t.id, starting_at: w.starting_at, ending_at: w.ending_at, include_step_breakdown: true, include_deleted_step_data: true } };
        const sup = priorEmpty.find((p) => p.id === t.id && p.first <= w.first_date && w.last_date <= p.last);
        if (sup) skipped.push({ ...call, month: ym, window: w.window, reason: `no push stats in prior window ${sup.first}..${sup.last}` });
        else pending.push(call);
      } else pending.push({ tool: 'mcp__braze__get_campaign_dataseries', id: t.id, name: t.name, args: { app_group_id: APP_GROUP, campaign_id: t.id, ...campaignSeries(ym) } });
    }
    for (let i = 0; i < pending.length; i += size * 3) batches.push({ batch: batches.length + 1, month: ym, calls: pending.slice(i, i + size * 3) });
  }
  const plan = { month, months, app_group_id: APP_GROUP, workspace: settings.braze?.workspace_name || null, generated_at: new Date().toISOString(),
    windows: Object.fromEntries(months.map((ym) => [ym, canvasWindows(ym)])), campaign_series: Object.fromEntries(months.map((ym) => [ym, campaignSeries(ym)])),
    prior: priorDir || null, skipped, batches };
  mkdirSync(mdir, { recursive: true });
  writeFileSync(join(dir, 'push-plan.json'), JSON.stringify(plan, null, 2));
  console.log(JSON.stringify({ written: join(dir, 'push-plan.json'), months, app_group_id: APP_GROUP, windows: plan.windows,
    batches: batches.map((b) => `${b.batch}:${b.month}:${b.calls.length}`).join(' '), calls: batches.reduce((s, b) => s + b.calls.length, 0), skipped: skipped.length }, null, 2));
}

// ---------------------------------------------------------------- extract (from transcripts, verbatim)
if (mode === 'extract') {
  const plan = readJson(join(dir, 'push-plan.json'));
  const slug = REPO.replace(/[^A-Za-z0-9]/g, '-');
  const tdir = opt('--transcripts') || join(homedir(), '.claude', 'projects', slug);
  const since = Date.parse(plan.generated_at) - 6 * 3600e3;
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); const s = statSync(p); if (s.isDirectory()) walk(p); else if (f.endsWith('.jsonl') && s.mtimeMs >= since) files.push(p); } };
  walk(tdir);
  // Index the plan: canvas (id, starting_at, ending_at) → month/window; campaign (id, ending_at) → month.
  const want = new Map();
  for (const b of plan.batches) for (const c of b.calls) {
    const key = c.tool.endsWith('canvas_data_summary') ? `cv|${c.args.canvas_id}|${c.args.starting_at}|${c.args.ending_at}` : `cp|${c.args.campaign_id}|${c.args.ending_at}|${c.args.length}`;
    want.set(key, { month: b.month, kind: c.tool.endsWith('canvas_data_summary') ? 'canvas' : 'campaign', id: c.id,
      window: c.tool.endsWith('canvas_data_summary') ? plan.windows[b.month].find((w) => w.starting_at === c.args.starting_at).window : 0 });
  }
  const results = new Map(); // planKey → { ts, ok, data|error, source }
  let unmatched = 0, otherWorkspace = 0;
  for (const f of files) {
    const uses = new Map();
    const rows = readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    for (const e of rows) for (const c of (Array.isArray(e.message?.content) ? e.message.content : [])) {
      if (c?.type === 'tool_use' && /^mcp__braze__get_(canvas_data_summary|campaign_dataseries)$/.test(c.name)) uses.set(c.id, c);
    }
    for (const e of rows) for (const c of (Array.isArray(e.message?.content) ? e.message.content : [])) {
      if (c?.type !== 'tool_result' || !uses.has(c.tool_use_id)) continue;
      const u = uses.get(c.tool_use_id), a = u.input || {};
      if (a.app_group_id !== plan.app_group_id) { otherWorkspace++; continue; }
      const key = u.name.endsWith('canvas_data_summary') ? `cv|${a.canvas_id}|${a.starting_at}|${a.ending_at}` : `cp|${a.campaign_id}|${a.ending_at}|${a.length}`;
      if (!want.has(key)) { unmatched++; continue; }
      let text = Array.isArray(c.content) ? c.content.map((x) => x.text ?? '').join('') : String(c.content ?? '');
      // Large outputs are saved by the harness (sometimes flagged is_error purely for size); read the saved file.
      const persisted = /saved to:?\s*(\S.*?\.(?:json|txt))\b/i.exec(text);
      let fromFile = false;
      if (persisted && existsSync(persisted[1].trim())) {
        const raw = readFileSync(persisted[1].trim(), 'utf8').replace(/^﻿/, '');
        let pj; try { pj = JSON.parse(raw); } catch { pj = null; }
        text = Array.isArray(pj) ? pj.map((x) => x.text ?? '').join('') : pj ? JSON.stringify(pj) : raw;
        fromFile = true;
      }
      let rec;
      try {
        const body = JSON.parse(text);
        rec = (!c.is_error || fromFile) && body.message === 'success' ? { ok: true, data: body.data } : { ok: false, error: text.slice(0, 300) };
      } catch { rec = { ok: false, error: text.slice(0, 300) }; }
      const ts = Date.parse(e.timestamp || 0) || 0;
      const prevRec = results.get(key);
      if (!prevRec || (rec.ok && (!prevRec.ok || ts >= prevRec.ts)) || (!rec.ok && !prevRec.ok && ts >= prevRec.ts)) results.set(key, { ...rec, ts, source: `${f.replace(tdir, '').replace(/\\/g, '/')}#${c.tool_use_id}` });
    }
  }
  const lines = [];
  const num = (v) => (v == null ? null : Number(v));
  for (const [key, w] of want) {
    const r = results.get(key);
    const base = { month: w.month, kind: w.kind, id: w.id, window: w.window };
    if (!r) continue; // shows up as missing in aggregate
    if (!r.ok) { lines.push({ ...base, status: 'error', error: r.error, source: r.source }); continue; }
    let n = 0;
    if (w.kind === 'canvas') {
      for (const [stepId, st] of Object.entries(r.data?.step_stats || {})) for (const [k, arr] of Object.entries(st?.messages || {})) {
        if (!k.endsWith('_push') || !Array.isArray(arr)) continue;
        for (const el of arr) { n++; lines.push({ ...base, step_id: stepId, platform: k.replace(/_push$/, ''), sent: num(el.sent), direct_opens: num(el.direct_opens ?? el.opens),
          influenced_opens: num(el.influenced_opens), total_opens: el.total_opens == null ? null : num(el.total_opens), bounces: num(el.bounces) }); }
      }
    } else {
      for (const day of Array.isArray(r.data) ? r.data : []) {
        if (!String(day.time).startsWith(w.month)) continue;
        for (const [k, arr] of Object.entries(day.messages || {})) {
          if (!k.endsWith('_push') || !Array.isArray(arr)) continue;
          for (const el of arr) { n++; lines.push({ ...base, step_id: `${day.time}|${el.variation_api_id ?? ''}`, platform: k.replace(/_push$/, ''), sent: num(el.sent),
            direct_opens: num(el.direct_opens), influenced_opens: null, total_opens: num(el.total_opens), bounces: num(el.bounces) }); }
        }
      }
    }
    lines.push({ ...base, status: n ? 'ok' : 'no_push', source: r.source });
  }
  for (const s of plan.skipped || []) lines.push({ month: s.month, kind: 'canvas', id: s.id, window: s.window, status: 'no_push', source: `not called: ${s.reason}` });
  writeFileSync(join(mdir, 'extracted.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  console.log(JSON.stringify({ written: join(mdir, 'extracted.jsonl'), transcripts_scanned: files.length, planned_calls: want.size,
    answered: results.size, errors: [...results.values()].filter((r) => !r.ok).length, unmatched_calls: unmatched, other_workspace_calls: otherWorkspace }, null, 2));
}

// ---------------------------------------------------------------- currents fallback
if (mode === 'currents') {
  const pc = bq.push_currents;
  const map = (r) => r && totals({ sends: r.sends, bounced: r.bounced, directOpens: r.direct_opens, influencedOpens: null });
  const out = { month, source: 'currents', generated_at: new Date().toISOString(), current: map(pc.current), previous: map(pc.previous),
    checks: [{ check: 'Influenced / total opens', status: 'WARN', detail: 'Not in Braze Currents; shown as "—". Braze MCP pull not used.' }] };
  writeFileSync(join(dir, 'push.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ written: join(dir, 'push.json'), source: 'currents', current: out.current }, null, 2));
}

// ---------------------------------------------------------------- aggregate
if (mode === 'aggregate') {
  const plan = readJson(join(dir, 'push-plan.json'));
  const xp = join(mdir, 'extracted.jsonl');
  if (!existsSync(xp)) { console.error(`missing ${xp}: run push.mjs extract first`); process.exit(1); }
  const lines = readFileSync(xp, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
  const z = (v) => (v == null ? 0 : v);
  const checks = [], result = {};
  for (const ym of plan.months) {
    const data = lines.filter((l) => l.month === ym && l.status == null);
    const status = lines.filter((l) => l.month === ym && l.status != null);
    const planned = plan.batches.filter((b) => b.month === ym).flatMap((b) => b.calls.map((c) => `${c.id}|${c.tool.endsWith('canvas_data_summary') ? plan.windows[ym].find((w) => w.starting_at === c.args.starting_at).window : 0}`))
      .concat((plan.skipped || []).filter((s) => s.month === ym).map((s) => `${s.id}|${s.window}`));
    const answered = new Set(status.filter((s) => s.status !== 'error').map((s) => `${s.id}|${s.window}`));
    const missing = planned.filter((k) => !answered.has(k));
    const errors = status.filter((s) => s.status === 'error');
    checks.push({ check: `${ym} coverage (planned Braze calls answered)`, status: missing.length ? 'FAIL' : 'PASS',
      detail: `${planned.length} planned; ${answered.size} answered (${status.filter((s) => s.status === 'no_push').length} with no push stats); ${errors.length} errors; ${missing.length} missing` +
        (missing.length ? ` → ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ' …' : ''}` : '') });
    const agg = { sends: 0, bounced: 0, directOpens: 0, influencedOpens: 0 };
    const perId = new Map(), perPlatform = {};
    for (const l of data) {
      const infl = l.influenced_opens != null ? l.influenced_opens : l.total_opens != null ? l.total_opens - z(l.direct_opens) : 0;
      agg.sends += z(l.sent); agg.bounced += z(l.bounces); agg.directOpens += z(l.direct_opens); agg.influencedOpens += infl;
      perId.set(l.id, (perId.get(l.id) || 0) + z(l.sent));
      const p = (perPlatform[l.platform] ||= { sends: 0, bounced: 0, directOpens: 0, influencedOpens: 0 });
      p.sends += z(l.sent); p.bounced += z(l.bounces); p.directOpens += z(l.direct_opens); p.influencedOpens += infl;
    }
    result[ym] = { ...totals(agg), by_platform: perPlatform };
    const off = targetsFor(ym).filter((t) => t.currents_sends >= 1000).map((t) => ({ ...t, mcp: perId.get(t.id) || 0 }))
      .map((t) => ({ ...t, ratio: t.mcp / t.currents_sends })).filter((t) => t.ratio < 0.8 || t.ratio > 1.3);
    checks.push({ check: `${ym} per-id sends vs Currents (ids ≥1,000 Currents sends, band 0.8–1.3)`, status: off.length ? 'WARN' : 'PASS',
      detail: off.length ? off.slice(0, 15).map((x) => `${x.name} (${x.kind} ${x.id}): Braze ${x.mcp} vs Currents ${x.currents_sends} = ${x.ratio.toFixed(2)}`).join('; ') : 'all within band' });
    const cur = ym === month ? bq.push_currents.current : bq.push_currents.previous;
    if (cur) checks.push({ check: `${ym} total sends vs Currents`, status: 'INFO',
      detail: `Braze MCP ${agg.sends.toLocaleString('en-US')} vs Currents ${cur.sends.toLocaleString('en-US')} (${((agg.sends / cur.sends - 1) * 100).toFixed(1)}%)` });
  }
  let previous = result[prev] || null, previousFrom = previous ? 'braze_mcp (this run)' : null;
  const prevFile = join(SKILLS, 'output', prev, 'push.json');
  if (!previous && existsSync(prevFile)) { const p = readJson(prevFile); if (p.source === 'braze_mcp' && p.current) { previous = p.current; previousFrom = `output/${prev}/push.json`; } }
  checks.push({ check: 'Previous month (for MoM)', status: previous ? 'PASS' : 'WARN',
    detail: previous ? `from ${previousFrom}` : `no Braze MCP figures for ${prev}; push MoM deltas omitted (plan --with-previous to pull them)` });
  const out = { month, source: 'braze_mcp', app_group_id: plan.app_group_id, workspace: plan.workspace, generated_at: new Date().toISOString(),
    current: result[month], previous, previous_from: previousFrom, checks };
  writeFileSync(join(dir, 'push.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ written: join(dir, 'push.json'), current: out.current, previous: out.previous, checks }, null, 2));
  if (checks.some((c) => c.status === 'FAIL')) process.exit(1);
}
