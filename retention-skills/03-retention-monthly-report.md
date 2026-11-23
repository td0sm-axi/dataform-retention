# retention-monthly-report

Builds the Retention Monthly Report (the layout of `monthly reporting/reports/retention-monthly-report-2026-10.html`)
for one month from BigQuery, the Monday MCP and the Braze MCP, plus a few figures the user types in. The HTML is
rendered by the report app's **own** renderer (`monthly reporting/js/render.js`, run headlessly by
`tools/build-report.mjs`), so it looks exactly like reports made in `index.html` and can be imported into the
app's Past Reports.

## How to use this skill
- `Build the retention monthly report for October 2026.`
- Run it once the month is closed and Currents shards have landed (≥ 5 days after month end).
- Everything lands in `retention-skills/output/<YYYY-MM>/` (local, untracked). Nothing is committed, pushed,
  or copied into `monthly reporting/` unless the user asks.

## 1. Sections and sources

| Section | Source | How |
|---|---|---|
| Header, footer | `inputs.json` | Team lead / contributors (default: last month's); FY quarter derived (July–June FY) |
| Executive summary | Claude, from `facts.json` only | §5; every number checked by `build-report.mjs` |
| Operational | Monday MCP | Skill **01** `monday-email-blast-report` → `operational.json` |
| Email | BigQuery (Currents) | `sql/reports/monthly/email_monthly.sql` |
| Push | **Braze MCP** (Currents fallback) | Skill **02** `braze-push-monthly` → `push.json` |
| OneZero · Autochartist | BigQuery (Currents) + manual revenue | `sql/reports/monthly/onezero_autochartist_monthly.sql`; revenue typed in |
| Attrition | Manual (official figures) | Current + previous month typed in; identities checked |
| Priorities, initiatives, context | Manual | Typed in |
| Sources & Definitions | Generated | Added under the last section |

**Month-over-month (decision 2026-11-16):** Email, Push and OneZero show "±x% / ±x.xxpp vs <prev month>" on every
data row, and the summary may compare months. Both months always come from the **same source** (SQL returns M and
M−1; push uses this run's or last month's Braze MCP figures). This deliberately extends the app's rule that only
Attrition compares months (`monthly reporting/docs/ANALYSIS_RULES.md`); the app itself is unchanged.

```mermaid
flowchart LR
  BQ["BigQuery: Currents email / push / conversions"] -->|"collect-bq.mjs"| BQJ["bq.json"]
  MON["Monday MCP: Email Blasts board"] -->|"skill 01"| OPJ["operational.json"]
  BRZ["Braze MCP: canvas and campaign stats"] -->|"skill 02 + push.mjs"| PUJ["push.json"]
  BQJ -->|"push id list and cross-check"| PUJ
  USR["User: attrition, revenue, priorities"] --> INJ["inputs.json"]
  BQJ --> BLD["build-report.mjs"]
  OPJ --> BLD
  PUJ --> BLD
  INJ --> BLD
  BLD -->|"facts.json"| SUM["Claude writes summary.md"]
  SUM --> BLD
  BLD -->|"app render.js + QA"| OUT["report HTML and qa.md"]
```

## 2. Steps
1. **Month.** Parse to `YYYY-MM`. If today is < 5 days after month end, warn that late shards may still land.
2. **BigQuery.** `node retention-skills/tools/collect-bq.mjs --month <YYYY-MM>` (dry-runs every query, 3 GB
   ceiling; ~3 GB total). Writes `bq.json`. Stop on error.
3. **Operational.** Run skill 01 for the month and write its JSON (§8 of 01) to `output/<YYYY-MM>/operational.json`.
   If the Monday connector is unavailable, ask whether to omit the section.
4. **Push.** Run skill 02 (Braze MCP). Use `--with-previous` if `output/<prev>/push.json` with
   `source: "braze_mcp"` does not exist. Currents fallback only with the user's OK.
5. **Manual inputs.** Ask in one round (AskUserQuestion / chat), pre-filling from `output/<prev>/inputs.json`:
   team lead, contributors; OneZero revenue (USD, Braze campaign revenue for `OneZero_Autochartist*`) for M and,
   if available, M−1; attrition for M and M−1 (AC(n-1), NTC, RA, AT, AC, official %; M−1 defaults to last month's
   M); attrition target (default 14%); next month's priorities (title + description); optional initiatives and
   context notes. Operational display names come from `config/report-settings.json` (standing, e.g.
   `ATP BRAZE` → `V2`, merged with `V2`); ask only about new Monday labels, and put one-month overrides in
   `inputs.json` → `operational_display_map`. Write `inputs.json`
   (shape: `templates/inputs.example.json`). Never invent a value: blank stays blank and shows as "—".
6. **First build.** `node retention-skills/tools/build-report.mjs --month <YYYY-MM>` → exit 3 with `facts.json` and a
   `.DRAFT.html`. Fix any input FAIL now (§4).
7. **Summary.** Write `summary.md` from `facts.json` (§5).
8. **Final build.** Run `build-report.mjs` again. Exit 0 = PASS → `retention-monthly-report-<YYYY-MM>.html`.
   Exit 1 = FAIL → `.DRAFT.html` + `qa.md`; fix the cause and rebuild. `--force` only if the user explicitly
   accepts a named FAIL.
9. **Deliver.** Report: path to the HTML, QA counts, every FAIL/WARN in one line each, the push source, and
   differences vs last month's published report worth knowing. Offer (don't do) to copy the HTML into
   `monthly reporting/reports/` and import it via the app's Past Reports → Import.

## 3. Files in `output/<YYYY-MM>/`
| File | Written by | Content |
|---|---|---|
| `bq.json` | collect-bq.mjs | Email, OneZero, Currents push for M and M−1; push id list |
| `operational.json` | skill 01 | Requestor / category / platform breakdowns |
| `push-plan.json`, `push-mcp/*.jsonl`, `push.json` | skill 02 / push.mjs | Braze MCP pull, raw lines, totals + checks |
| `inputs.json` | Claude, from the user | Manual figures |
| `facts.json` | build-report.mjs | Every displayable number, its previous value and change |
| `summary.md` | Claude | Executive summary, paragraphs separated by a blank line |
| `record.json` | build-report.mjs | The app record (current + previous) and the deltas |
| `qa.json`, `qa.md` | build-report.mjs | QA results |
| `retention-monthly-report-<YYYY-MM>[.DRAFT].html` | build-report.mjs | The report |

## 4. QA (build-report.mjs; PASS / WARN / FAIL / INFO)
- **Email:** delivered ≤ sends; clicks ≤ opens ≤ delivered; the app's `Calc.email` reproduces the SQL rates;
  INFO: sends with neither delivery nor bounce.
- **Push:** delivered = sends − bounced; total = direct + influenced; skill 02 checks carried over; WARN if source
  is Currents.
- **OneZero:** deliveries ≤ sends; all four conversion events present; revenue supplied; INFO: other events.
- **Operational:** each breakdown sums to the total; skill 01 validation notes carried as INFO.
- **Attrition:** for both months `AC = AC(n-1) + NTC + RA − AT` (FAIL) and official % = `(AT − RA) / AC(n-1)`
  (WARN); continuity previous AC = current AC(n-1) (FAIL). The app's own cross-check `AT / (AC(n-1)+NTC+RA)` does
  not match the official figures (probe 36) and is not used.
- **Summary:** every number in `summary.md` matches a value in `facts.json` (display form, or the same value with
  fewer decimals) — FAIL lists the untraced tokens; WARN on causal wording.
- **Render:** chart datasets finite; every MoM delta placed; no `undefined`/`NaN`; WARN for "—" rows.
A FAIL is fixed at its source (inputs, SQL, pull) — never by editing numbers in the HTML.

## 5. Executive summary rules
- 2–4 short paragraphs: (1) channel volumes and email engagement; (2) push, if notable; (3) OneZero · Autochartist;
  (4) attrition vs target and vs last month, then anything in `context_notes`.
- Copy numbers from `facts.json` (`*_display`, `*_compact`, `change_display`); a value may be rounded to fewer
  decimals, nothing else. No numbers that aren't in the file (no "about 4M", no sums you computed).
- Comparisons: "up 15.7% on September", "down 1.35pp to 26.02%". Name the previous month.
- No causes ("due to", "drove", "because"). Say what moved, not why, unless the user supplied the reason in
  `context_notes`, quoted as theirs.
- Attrition: use the official %. Above target → say by how many pp (`variance_vs_target_display`).
- If push came from Currents, don't mention influenced/total opens.

## 6. Known differences from the hand-built reports (probe 36)
Currents vs Braze dashboard, Oct 2026: email sends −0.4%, unique opens −4.0%, unsubscribes −20%; OneZero trading
activity +22% (conversion time vs send time). Sep 2026 is the first month of the Currents baseline (draft 08).
Report these once in the delivery message when comparing with a hand-built month.

## 7. Errors
| Symptom | Action |
|---|---|
| `collect-bq` refuses (bytes over ceiling) | Don't raise the ceiling silently; show the dry-run size and ask |
| A month has no rows | Shards not landed or wrong month; stop |
| Braze MCP not authenticated | Ask the user to authenticate; offer the Currents fallback |
| Attrition identity FAIL | Show the arithmetic; ask the user for the corrected figure |
| Summary untraced numbers | Rewrite the sentences using `facts.json` values |
| `report app file not found` | Pass `--app "<path to monthly reporting>"` or set `RETENTION_REPORT_APP` |

## 8. Example requests
- `Build the retention monthly report for October 2026.`
- `Rebuild the October 2026 retention report with the corrected September AC.`
- `Build the November 2026 retention report using Currents for push.`
