# monday-email-blast-report

Monthly / financial-year statistics on Email Blast requests, read live from Monday.com.
Requestor Types, Request Categories and Platforms are **always discovered from the data** — never hardcoded, never filtered by a reference list.

## How to use this skill
1. Make sure the Monday.com connector is authorised in Claude Code (the skill reads the **Email Blasts** board; it never writes).
2. Ask in plain language, from any Claude Code session on this machine:
   - `Generate monday-email-blast-report for October 2026.`
   - `Generate monday-email-blast-report for FY27.`
   - `Generate monday-email-blast-report for October 2026 and FY27.`
3. Claude loads `~/.claude/skills/monday-email-blast-report/SKILL.md`, which points to this file, then: checks the board/column mapping (§4), fetches the items for the period using the board's own FY + Month filters (§5–6), aggregates by Requestor Type, Request Category and Platform (§7), and runs the quality checks (§9).
4. You get the Markdown report (and JSON on request, §8) in the chat. Reports are saved locally, untracked, under `retention-skills/output/` (naming: `01-monday-email-blast-report-<YYYY>-<MM>.md` for a month, `01-monday-email-blast-report-FY<nn>.md` for a financial year; kebab-case, same `NN-slug` prefix as the spec). Nothing is committed or pushed unless you ask.
5. Read the **Validation** section first: flagged items (missing category, non-Done statuses, items with no / out-of-month Campaign Date) are shown, not silently corrected.

## Where it is used
- **Monthly retention report** (reference: `retention-monthly-report-2026-09.html`): supplies the operational "Email Blast requests" section — items by requestor, category and platform. Monday.com data is not in BigQuery, so this skill is the source for that section (see `docs/research/draft/08-monthly-report-automation.md`, where Monday was listed as blocked / manual).
- **Financial-year (July–June) retention reviews**: same logic over four quarters.
- The JSON breakdown arrays are chart-ready for any report-generation workflow.
- Scope: this machine only (user-level skill, untracked spec). To share it with the team it would need to be committed to the repo and the SKILL.md moved to `.claude/skills/`.

## 1. Purpose and scope
Counts qualifying Email Blast items for a period, broken down by Requestor Type, Request Category and Platform, with a summary and validation block. Used for monthly / FY retention reports. Read-only: never writes to Monday.

## 2. Inputs
| Input | Examples | Rule |
|---|---|---|
| Month + year | `October 2026` | Calendar month, 1st → last day inclusive |
| Financial year | `FY27` | **July–June**: FYnn = 1 Jul (20nn-1) → 30 Jun 20nn (FY27 = 2026-07-01 → 2027-06-30). Matches board `FY` dropdown (FY27 Q1 = Jul–Sep). |
| Combined | `October 2026 and FY27` | Run the identical pipeline once per period → separate datasets |

## 3. Connection
Monday MCP connector (`mcp__claude_ai_monday_com__*`) authorised for the user. No API tokens stored anywhere. If the connector is unavailable, stop and tell the user; do not fall back to guessing.

## 4. Board and column mapping (inspected 2026-11-16)
Board: **Email Blasts**, id `4353380810`, workspace "Main workspace" (`axi-creative.monday.com`), classic board.

| Concept | Column title | Column id | Type |
|---|---|---|---|
| Requestor Type | Team | `color_mknkj37k` | status (single select) |
| Request Category | Related to | `color_mknk5vn2` | status (single select; contains a blank label) |
| Platform | Platform / Environment | `label` | status (single select) |
| Reporting date | Campaign Date | `date4` | date |
| Item status | Status | `status` | status |
| Item ID | item `id` | — | dedup key |

Period filters: `FY` (`dropdown_mknkppe8`) and `Month` (`dropdown_mm3cfe2`), both multi-select dropdowns (see §5). Not used: board groups (`Done FY27` etc. — informational), subitems and their `Platform` dropdown (`dropdown_mkt9e28`).

At run start call `get_board_info(boardId=4353380810, filters.columns.only=true)` and confirm the ids above still carry these titles/types. Mismatch → stop and report; do not remap silently.

## 5. Qualifying items (amended 2026-11-16)
Requestor, Category and Platform breakdowns use the **board's own filters**: `FY` dropdown (`dropdown_mknkppe8`) is the period's FY quarter AND `Month` dropdown (`dropdown_mm3cfe2`) is the month (`any_of`, so items tagged e.g. "OCT, NOV" are included). October 2026 = FY27 Q2 + OCT (label ids 8 and 9). July–June FY: Jul–Sep = Q1, Oct–Dec = Q2, Jan–Mar = Q3, Apr–Jun = Q4. An FY report = FY dropdown any_of the four quarter labels.
- **No status filter and no Campaign Date filter.** Non-Done items (Cancelled, Working on it, …) are included; report them in validation (count by status) so the owner can see them.
- Campaign Date (`date4`) is reported only as a check: items with no date, or dated outside the month, are counted in validation, not excluded.
- Supersedes the earlier Campaign Date + Done-only rule (Oct 2026: 47 items vs 53 now).

## 6. Extraction
```
get_board_items_page(
  boardId=4353380810, includeColumns=true, includeGroup=true,
  columnIds=["date4","status","color_mknkj37k","color_mknk5vn2","label","dropdown_mknkppe8","dropdown_mm3cfe2"],
  filters=[{columnId:"dropdown_mknkppe8", operator:"any_of", compareValue:[<FY quarter label id>]},
           {columnId:"dropdown_mm3cfe2", operator:"any_of", compareValue:[<month label id>]}],
  limit=500)
```
Label ids come from `get_board_info` (e.g. FY27 Q2 = 8, OCT = 9). Verified for Oct 2026.
- Follow `pagination.nextCursor` until `has_more=false`; record pages fetched.
- Dedup by item `id`.
- Values arrive as label text (`null` = empty).

## 7. Classification and calculation
1. Group by the label text exactly as returned (original casing/spelling preserved). Labels are merged only if identical after trim/case-fold. Near-duplicates (e.g. `ATP BRAZE` vs `MT4/ATP BRAZE`) are **not** merged; list them under validation notes for the owner to decide.
2. `null`/blank → group **`Uncategorised`**, flagged in validation.
3. Percentage = group count / total unique qualifying items; compute unrounded, round (whole %, largest remainder not applied) for display only — displayed shares may not sum to exactly 100%; say so.
4. All three fields are single-select, so each breakdown must sum to the total. Platform counts are unique items (one platform per item). If the column type ever becomes multi-select, the report must switch to documenting assignments vs unique items and the sum check becomes `>=`.
5. Summary: period, total, #unique requestors / categories / platforms, top requestor / category / platform (ties listed all).

## 8. Output
JSON (illustrative shape):
```json
{
  "report_name": "monday-email-blast-report",
  "reporting_period": {"type": "monthly|financial_year", "label": "...", "start_date": "...", "end_date": "..."},
  "total_items": 0,
  "requestor_breakdown": [{"value": "", "items": 0, "share": 0.0}],
  "category_breakdown": [{"value": "", "items": 0, "share": 0.0}],
  "platform_breakdown": [{"value": "", "items": 0, "share": 0.0}],
  "summary": {},
  "validation": {}
}
```
When run by `retention-monthly-report` (03), also write this JSON to `retention-skills/output/<YYYY-MM>/operational.json` (`share` as a 0–1 fraction; `null` value for blank labels; `validation` as an object of check → result text).
Markdown: (1) Items by Requestor Type, (2) Requestor breakdown (count + %), (3) Category breakdown, (4) Platform breakdown, (5) Reporting summary, (6) Data validation. Tables sorted by count desc, `Uncategorised` last. The JSON `*_breakdown` arrays are chart-ready (value/items/share).

## 9. Quality checks (report PASS/FAIL each; never adjust numbers to force a pass)
Board id/name match · period bounds correct · all pages fetched · duplicates removed (count) · column ids/types match §4 · requestor sum = total · category sum = total · platform sum = total · every label found in data appears in the report (none dropped) · labels seen but not in board settings (new/renamed) · excluded counts: by status, missing Campaign Date · items with missing Team / Related to / Platform · near-duplicate labels · for a period spanning a group boundary, count of Done items whose group name disagrees with their Campaign Date FY (informational).

## 10. Errors / troubleshooting
| Symptom | Action |
|---|---|
| Connector not authorised | Ask user to connect Monday MCP; stop |
| Column id/title mismatch | Stop, show diff, ask for updated mapping |
| Filter rejected | Re-check date compareValue format `YYYY-MM-DD`; fall back to paging and filtering client-side |
| `has_more` true with no cursor | Narrow the period (per-month) and merge |
| Totals don't reconcile | Report discrepancy + cause hypothesis, do not patch |
| Unknown FY label | Ask for FY start month if ever different from July |

## 11. Example requests
- `Generate monday-email-blast-report for October 2026.`
- `Generate monday-email-blast-report for FY26.`
- `Generate monday-email-blast-report for October 2026 and FY27.`
