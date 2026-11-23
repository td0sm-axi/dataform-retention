# 08 — Automating the Retention Monthly Report

- **Status:** draft (feasibility and design; nothing built yet)
- **Backed by:** [[docs/investigation/probes/31-monthly-report-reconciliation-2026-09]],
  [[docs/investigation/probes/34-monthly-sql-set-email-push-onezero]]
- **Built so far (2026-11-10):** `sql/reports/monthly/{email,push,onezero_autochartist}_monthly.sql`
  (probe 34). Still to build: `campaign_scorecard_monthly.sql`, `attrition_monthly.sql`.
- **Reference artefact:** `retention-monthly-report-2026-09.html` (hand-built, FY27 Q1)

## Question
Can the monthly report be produced by a Claude skill on top of deterministic SQL, so that the numbers
come from queries and only the narrative and priorities are written by a person or the model?

## Answer: mostly yes

| Section | Source | Automatable | Evidence / gap |
|---|---|---|---|
| Email | Currents `email_*` | **Yes** | ≈0.5% off the Braze dashboard. Probe 34: **not** the timezone (London days give the same numbers). Unsubscribes are 41% low, so the event set needs follow-up |
| Push | Currents `push_notification_*` | **Partly** | Direct opens and sends are ~10% low. **Influenced opens are not in Currents**, so the agreed choice is to drop them (Currents baseline) |
| OneZero × Autochartist | Currents `email_*` + `campaign_conversion_*` | **Yes** | Conversions match within 0–2 events. Revenue is not in Currents, so drop it or replace it with deposits from our model |
| Attrition | Excel (manual) | **Blocked** | Needs the AC/NTC/RA/AT definitions. AC ≈ 54K ≠ traded users (37K). Formula: `(AT − RA) / AC(n-1)` |
| Operational | Monday.com | **Blocked / manual** | Not in BigQuery. Use a board export as skill input, or a Monday API/connector if one becomes available |
| **Campaign performance (new)** | `int_message_delivery` + `*_conversion_*` + deposits | **Yes**, with a message classification seed | Probe 32. See the section below |
| Executive summary | Derived | **Yes** (LLM over the numbers) | Must quote figures only from the query output. The Sep report's text contradicts its own table (14.25% vs 14.24%) |
| Priorities | People | **Manual** | Skill input |

**Agreed fidelity rule (2026-11-10):** Currents-based numbers are acceptable, with deltas versus the Braze
dashboard documented in a definitions footnote. That makes Sep 2026 the first month of a new baseline.

## Proposed design

```mermaid
flowchart LR
  subgraph BQ["BigQuery (deterministic)"]
    CUR["braze_currents_data email/push/campaign_conversion"]
    LC["retention_model lifecycle (if attrition is redefined)"]
    SQL["sql/reports/monthly/*.sql parameterised by @month_start"]
  end
  subgraph MAN["Manual inputs"]
    MON["Monday export CSV (operational)"]
    ATT["Attrition AC/NTC/RA/AT (Excel, until defined)"]
    PRI["Priorities text"]
    SEED["message_classification seed (type, family)"]
  end
  SEED --> SQL
  CUR --> SQL
  LC --> SQL
  SQL -->|"JSON: current month and previous month"| SK["Skill: monthly-retention-report"]
  MON --> SK
  ATT --> SK
  PRI --> SK
  SK -->|"fill fixed HTML template, derive MoM deltas"| OUT["docs/reports/YYYY-MM/monthly-report.html"]
  SK -->|"LLM writes summary from numbers only"| OUT
```

### Deterministic SQL set (one file per section; each returns month M and M−1)
1. `email_monthly.sql`: sends, delivered, bounced, unsubscribes, unique opens (user × dispatch), other
   opens (non-machine events), unique clicks. Days use `Europe/London`. Rates are computed in the SQL
   with the report's denominators (delivered; bounce uses sends).
2. `push_monthly.sql`: sends, bounces, delivered = sends − bounces, direct opens.
3. `onezero_autochartist_monthly.sql`: campaign family `STARTS_WITH(campaign_name,'OneZero_Autochartist')`
   sends, deliveries, unique opens and CTO, plus conversions by `custom_event_name`.
4. `campaign_scorecard_monthly.sql`: see "Campaign performance" below.
5. `attrition_monthly.sql`: only once a definition exists. Until then the skill takes the four counts as
   input and computes the rate and the identity check `AC = AC(n-1)+NTC+RA−AT`.

### Skill responsibilities
- Run the SQL (dry-run first, enforce a byte ceiling), collect JSON, and validate identities and sanity ranges.
- Ask for the manual inputs (Monday CSV, attrition counts, priorities).
- Render a **fixed HTML template** (the current report's layout and charts). The numbers are injected and
  never typed by the model.
- Write the executive summary from the JSON only, with every number traceable to a field.

## Campaign performance section (stakeholder ask, 2026-11-10)
Feedback: the report is too generic. It should show which campaigns worked and which didn't, with full
stats and conversion events (DepositSucceeded, User Reactivated, Trading Activity Recorded).

**Agreed rules:**
- **Scope.** Only *marketing* sends compete in the ranking (one-off campaigns, newsletters, market news,
  webinars). *Always-on journeys* get their own table. *Transactional/operational* messages are excluded:
  deposit/withdrawal confirmations, margin, auto-closeout, maintenance, account notifications.
  Probe 32 shows they reach 80–125 converters per 100 delivered only because the conversion triggers them.
- **Metric.** Unique users with DepositSucceeded / FirstDepositSucceeded / User Reactivated / Trading Activity
  Recorded after receiving, **per 1,000 delivered**. Open %, click %, unsubscribe % and per-event
  converters are shown alongside.
- **Grouping.** Rank **families**, not individual sends (e.g. "OneZero Autochartist", "Economic calendar push",
  "Weekly newsletter"), with the sends listed underneath.
- **Size.** **Top 10 / bottom 10**, minimum 1,000 delivered per family.
- **Deposit value.** USD deposits by converting users in the attribution window. Today this covers
  USD-currency deposits only; full value needs the FX normalisation (draft 07).
- **Wording.** "Converted after receiving", never "caused by". Only one holdout canvas exists (probe 12).

**Classification seed** (`message_classification`): `message_id` and name pattern → `type`
(marketing | journey | transactional) and `family`. It starts from name rules (`Dynamic_Attributes`,
`Withdrawal`, `Margin`, `AutoCloseOut`, `Journey`, `Onboarding`, `Newsletter`, `Webinar`, `Earnings`/`Rate_Decision`…)
plus manual overrides. Unclassified new messages are listed in the report for the team to tag, so the
ranking never silently mislabels them. The timing check from probe 32 is a backstop flag.

**Bottom-list caveat.** "Zero conversions" usually means no deposit/trade goal is configured (webinars,
newsletters). The report labels those "no conversion goal" and shows them separately from failed goals,
until configured goals are pulled from the Braze API.

```mermaid
flowchart TD
  D["int_message_delivery (user x message, month)"] --> AGG["Aggregate per message: sent, delivered, opens, clicks, unsubs"]
  CV["campaign_conversion + canvas_conversion"] --> CONV["Unique converters per key event"]
  DEP["Deposits (USD)"] --> CONV
  AGG --> J["Join on message_id"]
  CONV --> J
  SEED["message_classification seed"] --> J
  J --> T{"type"}
  T -->|"marketing"| FAM["Roll up to family, floor 1000 delivered"]
  T -->|"journey"| JT["Journeys table"]
  T -->|"transactional"| EX["Excluded (listed in appendix)"]
  FAM --> RANK["Top 10 / bottom 10 by converters per 1k delivered"]
```

## Open items
- ~~Seed the `message_classification` table~~ Built 2026-11-10 as `retention_model.dim_message_classification`
  (probe 33: 39 rules, 2,135 messages, 0 unclassified). **Pending:** Retention-team review of
  `docs/investigation/probes/33-message-classification-review.csv`.
- Attrition definition (who owns the Excel; is it account-level, funded, a trailing window?).
- Monday board for operational requests (board ID, and whether there is an API token or an export).
- Unsubscribe gap: test `subscription_*_state_change` events.
- Push send gap (probe 35): Braze Snowflake share is 8.9% above Currents on sends and 79% above on bounces,
  concentrated in Android. Needs the share query grouped by `APP_ID`. Then either add the missing app/workspace
  to Currents, or use the Snowflake share as the push source (it also holds influenced opens).
- OneZero revenue: drop it, or replace it with USD deposits from converters in our model.
