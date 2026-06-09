# 12-holdout-control-existence — does Braze Currents expose control-group / holdout membership?

- **Date:** 2026-06-09
- **Target:** `owox-bi-439508.braze_currents_data.*` (`canvas_entry`, `canvas_experiment_step_conversion`,
  `email_send`) + `INFORMATION_SCHEMA.COLUMNS`
- **Bytes / cost:** metadata (free) + 0.04 GB (1-week `canvas_entry`) + 0.90 GB (full-history
  `canvas_entry` control scan) + small experiment/email slices. ~0.95 GB total.

## Question / hypothesis
Dimension 3 of the result framework (**incrementality vs holdout/control**) depends on data we had
**not** confirmed exists. Does Currents (or the Braze API) expose **control-group / holdout membership**
at the **user × message** grain — Canvas control paths, a campaign control split, or an `in_control_group`
flag — so we can measure causal lift? Probe before designing any lift metric (kickoff §5/§6).

## SQL
```sql
-- Q1 (free): which Currents columns carry a control / experiment / variant concept?
SELECT REGEXP_REPLACE(table_name, r"_?20[0-9]{6}$", "") AS table_base, column_name, data_type
FROM `owox-bi-439508.braze_currents_data.INFORMATION_SCHEMA.COLUMNS`
WHERE REGEXP_CONTAINS(LOWER(column_name),
      r"control|holdout|experiment|variation|variant|test_group|group")
GROUP BY table_base, column_name, data_type;

-- Q2 (0.90 GB): is canvas_entry.in_control_group populated, and on how many canvases, full history?
SELECT COUNT(*) AS n, COUNTIF(in_control_group IS TRUE) AS ctrl_true,
       COUNT(DISTINCT IF(in_control_group IS TRUE, canvas_id, NULL)) AS canvases_with_ctrl,
       MIN(_TABLE_SUFFIX) AS first_shard, MAX(_TABLE_SUFFIX) AS last_shard
FROM `owox-bi-439508.braze_currents_data.canvas_entry_*`;

-- Q3 (0.90 GB): characterise the canvases that used a control group
SELECT canvas_name,
       COUNTIF(in_control_group IS TRUE)  AS control_entries,
       COUNTIF(in_control_group IS FALSE) AS treatment_entries,
       COUNT(DISTINCT external_user_id)   AS distinct_users,
       MIN(DATE(TIMESTAMP_SECONDS(time))) AS first_entry,
       MAX(DATE(TIMESTAMP_SECONDS(time))) AS last_entry
FROM `owox-bi-439508.braze_currents_data.canvas_entry_*`
WHERE canvas_id IN (SELECT DISTINCT canvas_id
                    FROM `owox-bi-439508.braze_currents_data.canvas_entry_*`
                    WHERE in_control_group IS TRUE)
GROUP BY canvas_name ORDER BY control_entries DESC;

-- Q4 (small): canvas experiment splits, full history
SELECT experiment_split_name, COUNT(*) n, COUNT(DISTINCT canvas_name) canvases,
       MIN(DATE(TIMESTAMP_SECONDS(time))) first_seen, MAX(DATE(TIMESTAMP_SECONDS(time))) last_seen
FROM `owox-bi-439508.braze_currents_data.canvas_experiment_step_conversion_*`
GROUP BY 1 ORDER BY n DESC;

-- Q5 (0.002 GB): campaign/message-level control via variation name (one week)
SELECT message_variation_name, COUNT(*) n
FROM `owox-bi-439508.braze_currents_data.email_send_*`
WHERE _TABLE_SUFFIX BETWEEN "20260601" AND "20260607"
  AND REGEXP_CONTAINS(LOWER(message_variation_name), r"control|holdout")
GROUP BY 1;
```

## Result summary

**Three control surfaces exist in the schema; only Canvas-level holdout is materially populated, and only narrowly.**

1. **`canvas_entry.in_control_group` (BOOL)** — the real holdout signal, at **user × canvas-entry** grain.
   - **0% null** — the field is always set when a canvas runs.
   - Full history (`20251113 → 20260608`, 23.0M entries): **161,128 control entries**, but across **only 3
     canvases** — all variants of one launch (`20260303_..._Spot_Crypto_Launch`), every entry dated
     **2026-03-05**. The recent week (`20260601–07`, 1.03M entries, 128 canvases) had **0** control entries.

   | canvas_name | control | treatment | users | entries dated |
   |---|---:|---:|---:|---|
   | `20260303_V2_Spot_Crypto_Launch` | 120,355 | 51,568 | 171,922 | 2026-03-05 |
   | `Copy of 20260303_ATP_old_Spot_Crypto_Launch_v2` | 20,394 | 8,708 | 29,102 | 2026-03-05 |
   | `20260303_ATP_old_Spot_Crypto_Launch_v2` | 20,379 | 8,724 | 29,103 | 2026-03-05 |

2. **`canvas_experiment_step_conversion.experiment_split_name`** — Canvas A/B/n experiments **with a named
   "Control" split**: `Path 1` (1,802), `Path 2` (1,239), **`Control` (449)** across 2 canvases,
   2026-02-13 → 2026-03-11. Small, also historical.

3. **Campaign / message-level control via `message_variation_name`** — **none found** matching
   `control|holdout` in `email_send` for the probed week. Note `campaign_conversion` has **no
   `in_control_group`** column at all — only canvases carry the holdout flag.

## Conclusion
**Holdout/control data exists — but it is not a standing practice.** Braze Currents *does* expose
user-level control membership via **`canvas_entry.in_control_group`** (clean, non-null, joinable on
`external_user_id` → `user_id`), and Canvas experiments can carry a named **Control** split. **However it
has only ever been switched on for a handful of canvases (effectively one launch event, March 2026), and
zero canvases in the recent week.** Campaign-level control is absent.

Therefore **incrementality (dimension 3) is real but conditional**: a lift measure is computable *only for
the specific canvases that ran a control group* (the Spot Crypto Launch is the one usable case today). It
**cannot** be a general, always-available metric across the messaging program. Design implication: the
agent-facing mart should carry incrementality **where `in_control_group` data exists** and the agent must
**explicitly say "no holdout was configured for this message"** otherwise — never fabricate lift. Closing
the gap requires the retention team to **enable Canvas control groups / holdouts as standard practice**
going forward (a process change, not a data-modelling one).

## Follow-ups
- Build a `mart_canvas_incrementality` keyed on the canvases where `in_control_group IS TRUE` exists;
  treatment = `in_control_group IS FALSE`, control = `TRUE`; measure trade/deposit rate delta (D0-D1) and
  lifecycle-movement delta control vs treatment. Mark every other message "no control configured".
- Recommend to retention: turn on a small global/Canvas holdout by default so lift becomes routinely
  measurable.
- The `in_control_group` flag is only on `canvas_entry`; to attribute control members through the funnel,
  carry the flag from `canvas_entry` down by `external_user_id × canvas_id × canvas_entry_id`.
