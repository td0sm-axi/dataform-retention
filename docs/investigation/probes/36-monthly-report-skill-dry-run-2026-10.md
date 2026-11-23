# 36-monthly-report-skill-dry-run-2026-10 — does the skill pipeline reproduce the hand-built October 2026 report?

- **Date:** 2026-11-16
- **Target:** `owox-bi-439508.braze_currents_data.{email_*,push_notification_*,campaign_conversion_*}` (Sep + Oct 2026)
- **Files:** `retention-skills/tools/collect-bq.mjs` running `sql/reports/monthly/{email,onezero_autochartist,push}_monthly.sql`
  and `retention-skills/sql/push_targets_monthly.sql` with `--month 2026-10`
- **Bytes / cost:** email 1.32 GB, OneZero 1.44 GB, push 0.03 GB, push targets 0.33 GB (each dry-run checked, 3 GB ceiling)
- **Compared with:** `monthly reporting/reports/retention-monthly-report-2026-10.html` (hand-built, submitted 16/11/2026)

## Question / hypothesis
Before handing the monthly report to a skill (`retention-skills/03-retention-monthly-report.md`), how far are the
BigQuery numbers from the hand-built October report, how many Braze canvases/campaigns would a Braze MCP push pull
need, and do the manual attrition inputs pass the identity checks?

## SQL
See the files above. The id-count check was also run on its own:
```sql
SELECT IF(canvas_id IS NOT NULL, 'canvas', 'campaign') AS kind,
  COUNT(DISTINCT COALESCE(canvas_id, campaign_id)) AS n_ids, COUNT(*) AS sends
FROM `owox-bi-439508.braze_currents_data.push_notification_send_*`
WHERE _TABLE_SUFFIX BETWEEN '20261001' AND '20261105'
  AND DATE(TIMESTAMP_SECONDS(time), 'Europe/London') BETWEEN '2026-10-01' AND '2026-10-31'
GROUP BY 1;   -- 0.11 GB
```

## Result summary

| Metric (Oct 2026) | Hand-built report | Currents (skill) | Diff |
|---|---:|---:|---:|
| Email sends | 3,781,112 | 3,765,419 | −0.4% |
| Email delivered | 3,705,654 | 3,689,857 | −0.4% |
| Email bounced | 3,181 | 3,169 | −0.4% |
| Email unique opens | 1,459,925 | 1,402,193 | −4.0% |
| Email unique clicks | 24,355 | 23,901 | −1.9% |
| Email unsubscribes | 21,499 | 17,153 | −20.2% |
| Push sends | 1,999,867 | 1,917,065 | −4.1% |
| Push direct opens | 19,635 | 18,577 | −5.4% |
| Push influenced opens | 120,926 | not in Currents | n/a |
| OneZero sends | 106,396 | 105,393 | −0.9% |
| OneZero unique opens | 27,399 | 27,296 | −0.4% |
| OneZero Trading Activity Recorded | 1,114 | 1,364 | +22.4% |
| OneZero User Reactivated | 185 | 191 | +3.2% |
| OneZero Makes Any Purchase | 237 | 237 | 0 |
| OneZero FirstDepositSucceeded | 16 | 15 | −1 |

- Push in October: **128 canvases + 2 campaigns** sent push (1,916,905 sends; this check starts at the 20261001
  shard, so it misses 160 sends from the first hour of 1 Oct London time that sit in the 20260930 shard); 135 ids including ids with only
  late opens/bounces in October; 124 ids in September. A Braze MCP pull is therefore ~135 calls per month.
- Email sends − delivered − bounced = 72,393 (1.92%) in October: sends with neither a delivery nor a bounce event.
  Delivery rate is 97.99% (Sep 98.98%).
- Re-running September on 2026-11-16 gives email sends 3,253,871 vs 3,254,241 in probe 34 (2026-11-10): closed
  months drift slightly between runs, so the skill keeps each run's `bq.json`.
- **Attrition inputs:** October passes `AC = AC(n-1) + NTC + RA − AT` (54,096) and `(AT − RA) / AC(n-1)` = 15.75%.
  September as printed in the October report fails the identity: AC is shown as **54,799** but
  53,594 + 8,093 + 5,908 − 12,816 = **54,779**, which is also October's AC(n-1). The September rate (12.89%) is right.
- The report app's own cross-check formula `AT / (AC(n-1) + NTC + RA)` gives 20.86% for October, not the official
  15.75%; `(AT − RA) / AC(n-1)` matches both months.
- Operational: the Monday skill gives 53 items (incl. 1 Events item with no category); the report shows 52, and
  merges `V2` (20) and `ATP BRAZE` (19) into "V2" (39).

## Conclusion
Email and OneZero volumes from Currents sit within 1% of the hand-built report; opens, clicks and unsubscribes run
lower, and OneZero trading-activity conversions run higher (conversion-time counting vs the dashboard). Push needs
the Braze MCP for influenced opens and full volume. The skill's identity checks catch a typo in the October report
(September AC 54,799 should be 54,779).

## Follow-ups
- ~~Confirm September AC = 54,779~~ Confirmed by the report owner 2026-11-16; the dry run now passes QA.
- ~~Decide the operational display mapping~~ `ATP BRAZE` is reported as `V2` (confirmed 2026-11-16); standing map in
  `retention-skills/config/report-settings.json`, giving V2 39 as in the October report.
- First live Braze MCP run: record tool names and compare MCP push totals with the October report (1,999,867 sends).
- Unsubscribe gap (−20% in Oct, −41% in Sep): test `subscription_*_state_change` events (draft 08 open item).
