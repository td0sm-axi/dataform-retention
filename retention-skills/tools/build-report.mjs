// build-report.mjs — assemble, QA and render the Retention Monthly Report for one month.
//
//   node retention-skills/tools/build-report.mjs --month 2026-10 [--app "<path to 'monthly reporting'>"] [--force]
//
// Reads   retention-skills/output/<M>/{bq.json, push.json, operational.json, inputs.json, summary.md}
// Writes  retention-skills/output/<M>/{facts.json, record.json, qa.json, qa.md,
//                                      retention-monthly-report-<M>.html | .DRAFT.html}
//
// The HTML is produced by the report app's OWN renderer (monthly reporting/js/render.js, run headlessly
// in a Node vm), so the design is identical to reports made in index.html. This script only adds:
// month-over-month deltas on Email / Push / OneZero data rows, and a Sources & Definitions note.
// Exit codes: 0 PASS (final HTML) · 1 QA FAIL (DRAFT written) · 2 usage/missing input · 3 summary.md missing (DRAFT + facts.json written).
import vm from 'node:vm';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILLS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(SKILLS, '..');
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const month = opt('--month');
const APP = resolve(opt('--app') || process.env.RETENTION_REPORT_APP || join(REPO, '..', 'monthly reporting'));
if (!/^\d{4}-\d{2}$/.test(month || '')) { console.error('usage: node build-report.mjs --month YYYY-MM [--app <dir>] [--force]'); process.exit(2); }
const dir = join(SKILLS, 'output', month);
const [Y, M] = month.split('-').map(Number);
const prevYM = new Date(Date.UTC(Y, M - 2, 1)).toISOString().slice(0, 7);
const [PY, PM] = prevYM.split('-').map(Number);

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); // tolerate BOMs from Windows editors
const need = (f) => { const p = join(dir, f); if (!existsSync(p)) { console.error(`missing ${p}`); process.exit(2); } return readJson(p); };
const maybe = (f) => { const p = join(dir, f); return existsSync(p) ? readJson(p) : null; };
const bq = need('bq.json');
const push = need('push.json');
const inputs = need('inputs.json');
const operational = maybe('operational.json');
// Standing settings (config/report-settings.json), overridable per month from inputs.json.
const settingsPath = join(SKILLS, 'config', 'report-settings.json');
const standing = existsSync(settingsPath) ? readJson(settingsPath) : {};
const displayMap = Object.fromEntries(['platform', 'category', 'requestor'].map((d) =>
  [d, { ...(standing.operational_display_map?.[d] || {}), ...(inputs.operational_display_map?.[d] || {}) }]));
const summaryPath = join(dir, 'summary.md');
const summaryText = existsSync(summaryPath)
  ? readFileSync(summaryPath, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n').trim()
  : null;

// ---------------------------------------------------------------- app runtime (headless)
const app = { console };
app.window = app;
vm.createContext(app);
for (const f of ['js/vendor/chart-source.js', 'js/format.js', 'js/calculations.js', 'js/charts.js', 'js/analysis.js', 'js/render.js']) {
  const p = join(APP, f);
  if (!existsSync(p)) { console.error(`report app file not found: ${p} (pass --app)`); process.exit(2); }
  vm.runInContext(readFileSync(p, 'utf8'), app, { filename: f });
}
const { Format, Calc, Analysis, Render } = app;

// ---------------------------------------------------------------- QA collector
const qa = [];
const check = (section, name, ok, detail = '', failStatus = 'FAIL') => qa.push({ section, check: name, status: ok ? 'PASS' : failStatus, detail });
const info = (section, name, detail) => qa.push({ section, check: name, status: 'INFO', detail });

// ---------------------------------------------------------------- section extracts
const emailX = (r) => r && { sends: r.sends, delivered: r.delivered, uniqueOpens: r.unique_opens, otherOpens: r.other_opens,
  uniqueClicks: r.unique_clicks, bounces: r.bounced, unsubscribes: r.unsubscribes };

const OZ_EVENTS = { 'Trading Activity Recorded': 'tradingActivityRecorded', 'User Reactivated': 'userReactivated',
  'Makes Any Purchase': 'madePurchase', 'FirstDepositSucceeded': 'firstDepositSucceeded' };
const ozX = (r, revenue) => {
  if (!r) return null;
  const x = { sends: r.sends, deliveries: r.delivered, deliveryRate: Calc.safeRate(r.delivered, r.sends), uniqueOpens: r.unique_opens,
    uniqueOpenRate: Calc.safeRate(r.unique_opens, r.delivered), clickToOpenRate: Calc.safeRate(r.unique_clicks, r.unique_opens),
    totalRevenue: revenue ?? null };
  for (const k of Object.values(OZ_EVENTS)) x[k] = 0;
  for (const c of r.conversions || []) if (OZ_EVENTS[c.event]) x[OZ_EVENTS[c.event]] = c.conversions;
  return x;
};

function operationalX(op, map = {}) {
  if (!op) return null;
  const total = op.total_items;
  const group = (rows, m = {}) => {
    const acc = new Map();
    for (const r of rows || []) { const k = m[r.value] ?? r.value ?? 'Uncategorised'; acc.set(k, (acc.get(k) || 0) + r.items); }
    return [...acc].map(([key, count]) => ({ key, count, percentage: total ? (count / total) * 100 : null }))
      .sort((a, b) => (a.key === 'Uncategorised') - (b.key === 'Uncategorised') || b.count - a.count);
  };
  return { totalRequests: total, requestorBreakdown: group(op.requestor_breakdown, map.requestor),
    categoryBreakdown: group(op.category_breakdown, map.category), platformBreakdown: group(op.platform_breakdown, map.platform) };
}

const fyQuarter = (y, m) => `FY${String(m >= 7 ? y + 1 : y).slice(-2)} Q${Math.floor(((m - 7 + 12) % 12) / 3) + 1}`;
const today = new Date();
const ddmmyyyy = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;

function makeRecord(year, month1, e, p, oz, op, att, summary) {
  const cat = (extracted) => ({ confirmed: !!extracted, skipped: !extracted, extracted: extracted || {} });
  return {
    key: `${year}-${String(month1).padStart(2, '0')}`,
    report: { month: month1, year, fiscalQuarter: inputs.report?.fiscal_quarter || fyQuarter(year, month1),
      submissionDate: inputs.report?.submission_date || ddmmyyyy, teamLead: inputs.report?.team_lead || '',
      contributors: inputs.report?.contributors || '' },
    operational: cat(op), email: cat(e), push: cat(p), onezero: cat(oz),
    initiatives: inputs.initiatives || [], attrition: cat(att), priorities: inputs.priorities || [],
    context: { notes: inputs.context_notes || [] }, analysis: { positives: [], attention: [], operational: [], strategic: [] },
    executiveSummary: { text: summary || '', overridden: true },
  };
}

const a = inputs.attrition;
const attX = a && a.current ? {
  acPrev: a.current.ac_prev, ntc: a.current.ntc, ra: a.current.ra, at: a.current.at, ac: a.current.ac,
  attritionPctOfficial: a.current.attrition_pct_official,
  ...(a.previous ? { priorPeriodLabel: a.previous.label || Format.monthShort(PM, PY), priorAcPrev: a.previous.ac_prev, priorNtc: a.previous.ntc,
    priorRa: a.previous.ra, priorAt: a.previous.at, priorAc: a.previous.ac, priorAttritionPctOfficial: a.previous.attrition_pct_official } : {}),
} : null;
const settings = { attritionTarget: a?.target_pct ?? 14 };

const cur = {
  email: emailX(bq.email.current),
  push: push.current,
  onezero: ozX(bq.onezero.current, inputs.onezero?.revenue_usd),
};
const prv = {
  email: emailX(bq.email.previous),
  push: push.previous || null,
  onezero: ozX(bq.onezero.previous, inputs.onezero?.revenue_usd_previous),
};
const opX = operationalX(operational, displayMap);

const record = makeRecord(Y, M, cur.email, cur.push, cur.onezero, opX, attX, summaryText || '(Executive summary pending — write summary.md from facts.json, then re-run build-report.)');
Analysis.recompute(record, settings);
const prevRecord = makeRecord(PY, PM, prv.email, prv.push, prv.onezero, null, null, '');
Analysis.recompute(prevRecord, settings);

// ---------------------------------------------------------------- month-over-month deltas (same source both months)
const prevShort = Format.MONTH_NAMES[PM - 1].slice(0, 3);
function countDelta(c, p) {
  if (c == null || p == null) return null;
  const d = Calc.absPctChange(c, p);
  return { ...d, display: d.percentage == null ? `${d.absolute >= 0 ? '+' : ''}${Format.num(d.absolute)}` : `${d.percentage >= 0 ? '+' : ''}${d.percentage.toFixed(1)}%` };
}
function rateDelta(c, p) {
  if (c == null || p == null) return null;
  const d = Calc.ppChange(c, p);
  return { ...d, display: Format.pp(d.pointChange) };
}
const SPEC = {
  email: { src: (r) => ({ ...r.email.extracted, ...r.email.calculated }), rows: [
    ['Total Sends', 'sends', 'c'], ['Delivered', 'delivered', 'c'], ['Avg Sends / Day', 'avgSendsPerDay', 'c'], ['Bounced', 'bounces', 'c'],
    ['Unsubscribes', 'unsubscribes', 'c'], ['Delivery Rate', 'deliveryRate', 'r'], ['Unique Open Rate', 'uniqueOpenRate', 'r'],
    ['Other Open Rate', 'otherOpenRate', 'r'], ['Unique Click Rate', 'uniqueClickRate', 'r'], ['Click-to-Open Rate', 'clickToOpenRate', 'r'],
    ['Bounce Rate', 'bounceRate', 'r'], ['Unsubscribe Rate', 'unsubscribeRate', 'r']] },
  push: { src: (r) => ({ ...r.push.extracted, ...r.push.calculated }), rows: [
    ['Total Sends', 'sends', 'c'], ['Delivered', 'delivered', 'c'], ['Bounced', 'bounced', 'c'], ['Total Opens', 'totalOpens', 'c'],
    ['Direct Opens', 'directOpens', 'c'], ['Influenced Opens', 'influencedOpens', 'c'], ['Delivery Rate', 'deliveryRate', 'r'],
    ['Bounce Rate', 'bounceRate', 'r'], ['Direct Open Rate', 'directOpenRate', 'r'], ['Influenced Open Rate', 'influencedOpenRate', 'r'],
    ['Total Open Rate', 'totalOpenRate', 'r']] },
  onezero: { src: (r) => ({ ...r.onezero.extracted }), rows: [
    ['Sends', 'sends', 'c'], ['Deliveries', 'deliveries', 'c'], ['Delivery Rate', 'deliveryRate', 'r'], ['Unique Opens', 'uniqueOpens', 'c'],
    ['Unique Open Rate', 'uniqueOpenRate', 'r'], ['Click-to-Open Rate', 'clickToOpenRate', 'r'], ['Total Revenue', 'totalRevenue', 'c'],
    ['Trading Activity Recorded', 'tradingActivityRecorded', 'c'], ['User Reactivated', 'userReactivated', 'c'],
    ['Made Purchase', 'madePurchase', 'c'], ['First Deposit Succeeded', 'firstDepositSucceeded', 'c']] },
};
const deltas = {};
for (const [sec, spec] of Object.entries(SPEC)) {
  deltas[sec] = {};
  if (record[sec].skipped || prevRecord[sec].skipped) continue;
  const c = spec.src(record), p = spec.src(prevRecord);
  for (const [label, key, kind] of spec.rows) {
    const d = kind === 'c' ? countDelta(c[key], p[key]) : rateDelta(c[key], p[key]);
    if (d) deltas[sec][key] = { label, kind, ...d };
  }
}

// ---------------------------------------------------------------- facts.json (the only numbers the summary may use)
const fmtVal = (v, kind, key) => v == null ? null : key === 'totalRevenue' ? Format.currency(v) : kind === 'r' ? Format.pct(v) : Format.num(v);
const facts = { month: month, month_label: Format.monthLabel(M, Y), previous_month_label: Format.monthLabel(PM, PY),
  fiscal_quarter: record.report.fiscalQuarter, sections: {} };
for (const [sec, spec] of Object.entries(SPEC)) {
  if (record[sec].skipped) continue;
  const c = spec.src(record), p = prevRecord[sec].skipped ? {} : spec.src(prevRecord);
  facts.sections[sec] = Object.fromEntries(spec.rows.map(([label, key, kind]) => [key, {
    label, current: c[key] ?? null, current_display: fmtVal(c[key], kind, key), current_compact: kind === 'c' && c[key] != null ? Format.compact(c[key]) : undefined,
    previous: p[key] ?? null, previous_display: fmtVal(p[key], kind, key), change_display: deltas[sec][key]?.display ?? null }]));
}
if (opX) facts.sections.operational = { total_requests: opX.totalRequests, requestors: opX.requestorBreakdown.map((r) => ({ ...r, display: `${r.count} (${Format.pct(r.percentage, 0)})` })),
  categories: opX.categoryBreakdown, platforms: opX.platformBreakdown };
if (attX) {
  const ac = record.attrition.calculated, comp = record.attrition.comparison || {};
  facts.sections.attrition = { target_pct: settings.attritionTarget, target_display: Format.pct(settings.attritionTarget, 0),
    current_label: Format.monthShort(M, Y), current_pct: attX.attritionPctOfficial, current_display: Format.pct(attX.attritionPctOfficial),
    previous_label: attX.priorPeriodLabel || null, previous_pct: attX.priorAttritionPctOfficial ?? null, previous_display: Format.pct(attX.priorAttritionPctOfficial),
    change_pp_display: comp.attritionPctOfficial ? Format.pp(comp.attritionPctOfficial.pointChange) : null,
    variance_vs_target_display: ac.variance != null ? Format.pp(ac.variance) : null, alert_level: ac.alertLevel,
    volumes: Object.fromEntries(['acPrev', 'ntc', 'ra', 'at', 'ac'].map((k) => [k, { current: attX[k], previous: attX['prior' + k[0].toUpperCase() + k.slice(1)] ?? null,
      change: comp[k] || null }])) };
}
facts.push_source = push.source;
facts.rules = ['Use only numbers present in this file (any *_display / *_compact / change value, or the same value rounded to fewer decimals).',
  'Describe changes as "up/down vs <previous month>"; never claim a cause.', 'Attrition: official % is authoritative.'];
writeFileSync(join(dir, 'facts.json'), JSON.stringify(facts, null, 2));

// ---------------------------------------------------------------- QA: data identities
const e = cur.email, ep = prv.email;
if (e) {
  check('email', 'delivered ≤ sends, bounced ≤ sends', e.delivered <= e.sends && e.bounces <= e.sends, `${e.delivered} / ${e.bounces} vs ${e.sends}`);
  check('email', 'unique clicks ≤ unique opens ≤ delivered', e.uniqueClicks <= e.uniqueOpens && e.uniqueOpens <= e.delivered);
  const sqlRates = { deliveryRate: 'delivery_rate', uniqueOpenRate: 'unique_open_rate', otherOpenRate: 'other_open_rate', uniqueClickRate: 'click_rate',
    clickToOpenRate: 'click_to_open_rate', bounceRate: 'bounce_rate', unsubscribeRate: 'unsubscribe_rate' };
  const bad = Object.entries(sqlRates).filter(([k, s]) => Math.abs(record.email.calculated[k] - bq.email.current[s] * 100) > 0.006);
  check('email', 'app formulas (Calc.email) reproduce the SQL rates', !bad.length, bad.map(([k]) => k).join(', '));
  info('email', 'unaccounted sends (sends − delivered − bounced)', `${Format.num(e.sends - e.delivered - e.bounces)} (${Format.pct((e.sends - e.delivered - e.bounces) / e.sends * 100)}) — no delivery or bounce event in Currents`);
} else check('email', 'email rows present for month', false);
check('email', 'previous month present (MoM)', !!ep, '', 'WARN');

const p = cur.push;
if (p) {
  check('push', 'delivered = sends − bounced', p.delivered === p.sends - p.bounced);
  if (p.influencedOpens != null) check('push', 'total opens = direct + influenced', p.totalOpens === p.directOpens + p.influencedOpens);
  check('push', `source is Braze MCP (influenced opens available)`, push.source === 'braze_mcp', `source = ${push.source}`, 'WARN');
  for (const c of push.checks || []) qa.push({ section: 'push', check: c.check, status: c.status, detail: c.detail });
  const pc = bq.push_currents.current;
  if (push.source === 'braze_mcp' && pc) info('push', 'Braze MCP vs Currents sends', `${Format.num(p.sends)} vs ${Format.num(pc.sends)} (${((p.sends / pc.sends - 1) * 100).toFixed(1)}%)`);
} else check('push', 'push figures present', false);
check('push', 'previous month present (MoM)', !!prv.push, push.previous_from || '', 'WARN');

const oz = cur.onezero;
if (oz) {
  check('onezero', 'deliveries ≤ sends, unique opens ≤ deliveries', oz.deliveries <= oz.sends && oz.uniqueOpens <= oz.deliveries);
  const unknown = (bq.onezero.current.conversions || []).filter((c) => !OZ_EVENTS[c.event]);
  if (unknown.length) info('onezero', 'conversion events not shown in the report', unknown.map((c) => `${c.event}: ${c.conversions}`).join('; '));
  const zero = Object.entries(OZ_EVENTS).filter(([, k]) => !oz[k]).map(([n]) => n);
  check('onezero', 'all four report conversion events have data', !zero.length, zero.join(', '), 'WARN');
  check('onezero', 'revenue supplied (inputs.onezero.revenue_usd)', oz.totalRevenue != null, oz.totalRevenue == null ? 'shown as "—"' : Format.currency(oz.totalRevenue), 'WARN');
}

if (opX) {
  const sums = ['requestorBreakdown', 'categoryBreakdown', 'platformBreakdown'].map((k) => [k, opX[k].reduce((s, r) => s + r.count, 0)]);
  check('operational', 'each breakdown sums to total items', sums.every(([, s]) => s === opX.totalRequests), sums.map(([k, s]) => `${k}=${s}`).join(', ') + ` total=${opX.totalRequests}`);
  for (const v of Object.entries(operational.validation || {})) info('operational', `Monday skill: ${v[0]}`, typeof v[1] === 'string' ? v[1] : JSON.stringify(v[1]));
  const applied = [['platform', 'platform_breakdown'], ['category', 'category_breakdown'], ['requestor', 'requestor_breakdown']].flatMap(([d, k]) =>
    (operational[k] || []).filter((r) => displayMap[d][r.value] && displayMap[d][r.value] !== r.value).map((r) => `${d}: ${r.value} (${r.items}) → ${displayMap[d][r.value]}`));
  if (applied.length) info('operational', 'display mapping applied (config/report-settings.json + inputs)', applied.join('; '));
} else check('operational', 'operational.json present (skill 01 output)', false, 'section omitted', 'WARN');

if (attX) {
  const ident = (x) => x.ac_prev + x.ntc + x.ra - x.at;
  const rate = (x) => Calc.round2((x.at - x.ra) / x.ac_prev * 100);
  for (const [lbl, x] of [['current', a.current], ['previous', a.previous]].filter(([, x]) => x)) {
    check('attrition', `${lbl}: AC = AC(n-1) + NTC + RA − AT`, ident(x) === x.ac, `${Format.num(ident(x))} vs AC ${Format.num(x.ac)}`);
    check('attrition', `${lbl}: official % = (AT − RA) / AC(n-1)`, Math.abs(rate(x) - x.attrition_pct_official) <= 0.01, `${Format.pct(rate(x))} vs official ${Format.pct(x.attrition_pct_official)}`, 'WARN');
  }
  if (a.previous) check('attrition', 'continuity: previous AC = current AC(n-1)', a.previous.ac === a.current.ac_prev, `${Format.num(a.previous.ac)} vs ${Format.num(a.current.ac_prev)}`);
} else check('attrition', 'attrition supplied (inputs.attrition)', false, 'section omitted', 'WARN');

check('priorities', 'priorities supplied', (inputs.priorities || []).length > 0, '', 'WARN');
check('report', 'team lead supplied', !!inputs.report?.team_lead, '', 'WARN');

// ---------------------------------------------------------------- QA: executive summary traceability
if (summaryText) {
  const allowed = new Set();
  const add = (s) => { if (s == null) return; const n = String(s).replace(/^[+\-−]/, '').replace(/\s/g, ''); allowed.add(n); };
  const addNum = (v, kind) => {
    if (v == null || !Number.isFinite(v)) return;
    const av = Math.abs(v);
    add(Format.num(av)); add(String(av)); add(Format.compact(av));
    if (av >= 1e6) add(`${(av / 1e6).toFixed(1)}M`); if (av >= 1e3) { add(`${(av / 1e3).toFixed(0)}k`); add(`${(av / 1e3).toFixed(0)}K`); }
    if (kind !== 'count') for (const d of [0, 1, 2]) { add(`${av.toFixed(d)}%`); add(`${av.toFixed(d)}pp`); add(av.toFixed(d)); }
    add(Format.currency(av)); add(Format.currency(Math.round(av)));
  };
  const walk = (o) => {
    if (o == null) return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'number') addNum(v, /rate|pct|percentage|pointChange/i.test(k) ? 'rate' : /percentage/i.test(k) ? 'rate' : 'count');
        else if (typeof v === 'string' && /display|compact/.test(k)) add(v);
        else walk(v);
      }
    }
  };
  walk(facts); walk(deltas);
  for (const sec of Object.values(facts.sections)) for (const m of Object.values(sec)) if (m && typeof m === 'object' && m.current != null && m.label && /Rate/.test(m.label)) { addNum(m.current, 'rate'); addNum(m.previous, 'rate'); }
  for (const d of Object.values(deltas).flatMap((x) => Object.values(x))) { if (d.percentage != null) addNum(d.percentage, 'rate'); if (d.pointChange != null) addNum(d.pointChange, 'rate'); }
  [Y, PY].forEach((y) => add(String(y)));
  const tokens = [...summaryText.matchAll(/(?<![A-Za-z0-9.])\$?[+\-−]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?(?:%|pp|M|k|K)(?![A-Za-z]))?/g)].map((m) => m[0]);
  const untraced = [...new Set(tokens.filter((t) => !allowed.has(t.replace(/^[+\-−]/, '').replace(/\s/g, '').replace(/^\$([+\-−])/, '$'))))];
  check('summary', 'every number in summary.md traces to facts.json', !untraced.length, untraced.length ? `untraced: ${untraced.join(', ')}` : `${tokens.length} numbers checked`);
  const causal = summaryText.match(/\b(caus(e|ed|es|ing)|due to|because|drove|driven by|resulted in|led to|thanks to)\b/gi);
  check('summary', 'no causal claims', !causal, causal ? causal.join(', ') : '', 'WARN');
} else check('summary', 'summary.md written', false, 'write summary.md from facts.json', 'FAIL');

// ---------------------------------------------------------------- render with the app's renderer
const { defs } = Render.buildReportParts(record);
const badCharts = defs.filter((d) => d.datasets.some((ds) => ds.data.length !== d.labels.length || ds.data.some((v) => v != null && !Number.isFinite(v))));
check('charts', 'every chart dataset is finite and matches its labels', !badCharts.length, badCharts.map((d) => d.canvasId).join(', '));

let html = Render.buildReportHTML(record, settings);

// MoM deltas on data rows (neutral grey; up is not always good, e.g. unsubscribes).
let injected = 0, expected = 0;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const [sec, ds] of Object.entries(deltas)) {
  html = html.replace(new RegExp(`<section class="section" id="${sec}">[\\s\\S]*?</section>`), (block) => {
    for (const d of Object.values(ds)) {
      expected++;
      const re = new RegExp(`(<div class="data-row"><span>${reEsc(Render.esc(d.label))}</span><span class="v">)([^<]*)(</span></div>)`);
      if (re.test(block)) { injected++; block = block.replace(re, `$1$2<span class="d">${Render.esc(d.display)} vs ${prevShort}</span>$3`); }
    }
    return block;
  });
}
check('render', 'all MoM deltas placed on their data rows', injected === expected, `${injected}/${expected}`);

const srcItems = [
  `<strong>Email:</strong> Braze Currents in BigQuery (<code>sql/reports/monthly/email_monthly.sql</code>), Europe/London days. Differs from the Braze dashboard: sends ≈ −0.5%, opens and unsubscribes lower (only raw unsubscribe events are counted).`,
  push.source === 'braze_mcp'
    ? `<strong>Push:</strong> Braze (${Render.esc(push.workspace || 'workspace')}) canvas and campaign statistics for every canvas/campaign that sent push this month, counted on Braze's own calendar days (workspace time zone, ahead of London), cross-checked against Currents per canvas.`
    : `<strong>Push:</strong> Braze Currents in BigQuery. Influenced and total opens are not available from Currents; sends run below the Braze dashboard.`,
  `<strong>OneZero · Autochartist:</strong> Currents, email campaigns named <code>OneZero_Autochartist*</code>; conversions counted at conversion time.${inputs.onezero?.revenue_usd != null ? ' Revenue as reported by Braze, entered manually.' : ''}`,
  ...(opX ? [`<strong>Operational:</strong> Monday.com Email Blasts board, FY + Month filters.`] : []),
  ...(attX ? [`<strong>Attrition:</strong> official figures, entered manually. Attrition % = (AT − RA) / AC(n-1).`] : []),
  `<strong>Changes vs ${Format.monthLabel(PM, PY)}</strong> compare both months from the same source.`,
];
const SRC_CSS = `.data-row .v .d{font-weight:400;font-size:11px;color:var(--g600);margin-left:8px;white-space:nowrap;} .src-note{font-size:11px;color:var(--g600);line-height:1.6;max-width:760px;} .src-note li{margin:4px 0 4px 16px;} .src-note code{font-size:10px;}`;
html = html.replace('</style>', `${SRC_CSS}</style>`).replace('</main>',
  `<section class="section" id="sources"><div class="sec-label">Sources &amp; Definitions</div><ul class="src-note">${srcItems.map((s) => `<li>${s}</li>`).join('')}</ul></section>\n</main>`);

check('render', 'no "undefined" / "NaN" in the HTML body', !/undefined|NaN/.test(html.replace(/<script>[\s\S]*?<\/script>/g, '')));
const dashes = (html.match(/<span class="v">—/g) || []).length;
check('render', 'no missing values ("—") on data rows', dashes === 0, `${dashes} row(s) show "—"`, 'WARN');

// ---------------------------------------------------------------- write outputs
const fails = qa.filter((q) => q.status === 'FAIL');
const status = !summaryText ? 'SUMMARY_PENDING' : fails.length && !args.includes('--force') ? 'FAIL' : 'PASS';
const outName = status === 'PASS' ? `retention-monthly-report-${month}.html` : `retention-monthly-report-${month}.DRAFT.html`;
writeFileSync(join(dir, outName), html);
writeFileSync(join(dir, 'record.json'), JSON.stringify({ record, previous: prevRecord, deltas, push_source: push.source }, null, 2));
writeFileSync(join(dir, 'qa.json'), JSON.stringify({ month, status, generated_at: new Date().toISOString(), app: APP, checks: qa }, null, 2));
const icon = { PASS: '✅', WARN: '⚠️', FAIL: '❌', INFO: 'ℹ️' };
writeFileSync(join(dir, 'qa.md'), `# QA — Retention Monthly Report ${Format.monthLabel(M, Y)}\n\nStatus: **${status}** · output: \`${outName}\` · push source: \`${push.source}\`\n\n| | Section | Check | Detail |\n|---|---|---|---|\n` +
  qa.map((q) => `| ${icon[q.status]} ${q.status} | ${q.section} | ${q.check} | ${String(q.detail || '').replace(/\|/g, '\\|')} |`).join('\n') + '\n');
console.log(JSON.stringify({ status, html: join(dir, outName), qa: join(dir, 'qa.md'),
  counts: Object.fromEntries(['PASS', 'WARN', 'FAIL', 'INFO'].map((s) => [s, qa.filter((q) => q.status === s).length])),
  fails: fails.map((f) => `${f.section}: ${f.check} — ${f.detail}`) }, null, 2));
process.exit(status === 'PASS' ? 0 : status === 'SUMMARY_PENDING' ? 3 : 1);
