# 31-monthly-report-reconciliation-2026-09 — can the Retention Monthly Report (Sep 2026) be rebuilt from BigQuery?

- **Date:** 2026-11-10
- **Target:** `owox-bi-439508.braze_currents_data.{email_*,push_notification_*}` (Sep 2026 shards),
  `owox-bi-439508.retention_model.stg_active_users`
- **Bytes / cost:** email 643 MB, push < 100 MB, active users ≤ 826 MB (all checked with `--dry_run` first)
- **Reference:** the hand-built report `retention-monthly-report-2026-09.html` (Lead: Retention team, submitted 16/10/2026)

## Question / hypothesis
The monthly report is assembled by hand (Braze dashboard plus a tracker plus attrition figures). Can each
section be produced by deterministic SQL against BigQuery? How close do Currents-based numbers come to
the published figures?

## SQL
```sql
-- Email (Sep 2026, UTC day boundaries). Push used the same shape on push_notification_{send,open,bounce}_*.
WITH ev AS (
  SELECT 'send' e, user_id, dispatch_id, CAST(NULL AS STRING) mo FROM `owox-bi-439508.braze_currents_data.email_send_*`
    WHERE _TABLE_SUFFIX BETWEEN '20260901' AND '20261005' AND DATE(TIMESTAMP_SECONDS(time)) BETWEEN '2026-09-01' AND '2026-09-30'
  UNION ALL SELECT 'delivery', user_id, dispatch_id, NULL FROM `owox-bi-439508.braze_currents_data.email_delivery_*` WHERE ...
  UNION ALL SELECT 'open', user_id, dispatch_id, CAST(machine_open AS STRING) FROM `owox-bi-439508.braze_currents_data.email_open_*` WHERE ...
  UNION ALL SELECT 'click', ... email_click_* ...
  UNION ALL SELECT 'bounce', ... email_bounce_* ...
  UNION ALL SELECT 'unsub', ... email_unsubscribe_* ...
)
SELECT e, COUNT(*) n_events,
  COUNT(DISTINCT CONCAT(user_id,'|',IFNULL(dispatch_id,''))) n_unique_user_dispatch,
  COUNTIF(mo='true') n_machine, COUNTIF(mo IS NULL OR mo<>'true') n_nonmachine
FROM ev GROUP BY e;

-- Attrition approximation: users with a trade in month M, compared with month M-1.
WITH m AS (
  SELECT DISTINCT user_id, DATE_TRUNC(last_traded_date, MONTH) mth
  FROM `owox-bi-439508.retention_model.stg_active_users`
  WHERE date BETWEEN '2026-06-01' AND '2026-10-01' AND last_traded_date BETWEEN '2026-07-01' AND '2026-09-30')
SELECT mth, COUNT(DISTINCT user_id) AS traded_users FROM m GROUP BY mth;
```

## Result summary

### Email: reconciles closely
| Metric | Report | Currents (UTC) | Δ |
|---|---:|---:|---:|
| Sends | 3,269,385 | 3,254,151 | −0.5% |
| Delivered | 3,235,815 | 3,220,852 | −0.5% |
| Bounced | 1,561 | 1,551 | −0.6% |
| Unique opens (user × dispatch) | 1,248,701 | 1,223,756 | −2.0% |
| "Other opens" = non-machine open events | 987,907 | 983,160 | −0.5% |
| Unique clicks | 18,689 | 18,499 | −1.0% |
| **Unsubscribes** | **21,847** | **12,845** | **−41%** |

Report rate formulas (reverse-engineered, all consistent): delivery = delivered/sends; unique open,
other open, click and unsubscribe rates use delivered as the denominator; bounce rate = bounced/sends;
CTO = unique clicks / unique opens.

### Push: does not reconcile yet
| Metric | Report | Currents | Δ |
|---|---:|---:|---:|
| Sends | 1,605,655 | 1,434,016 | −10.7% |
| Bounced | 8,030 | 4,380 | −45% |
| Direct opens | 17,267 | 15,636 | −9.4% |
| Influenced opens | 113,218 | not in Currents | n/a |

Push "Delivered" in the report = sends − bounces (no delivery event exists). No daily gaps in Sep shards
(2 app_ids, 2 platforms every day).

### OneZero × Autochartist: reconciles almost exactly
The section is the six Braze **campaigns** `OneZero_Autochartist_*_With_Revised_Conversions` (Sep sends
99,126 vs report 101,063, −1.9%, UTC). Conversions come from `campaign_conversion_*`, using
`JSON_VALUE(conversion_behavior,'$.custom_event_name')` with Europe/London days:

| Report event | Report | Currents |
|---|---:|---:|
| Trading Activity Recorded | 644 | 646 |
| Made Purchase (`Makes Any Purchase`) | 218 | 220 |
| User Reactivated | 117 | 117 |
| First Deposit Succeeded | 4 | 4 |

"Total Revenue" ($100,690.53) is Braze purchase revenue and is **not** in Currents.
The conversion rows carry `timezone = Europe/London`, which supports the company-timezone explanation
for the ~0.5% channel gaps.

### Attrition: definition differs
Report AC ≈ 53.6K (Aug) / 54.8K (Sep). Distinct users with a trade in the month: 35.8K (Aug) / 37.2K (Sep).
The report's identities hold: `AC = AC(n-1) + NTC + RA − AT` and **`Attrition = (AT − RA) / AC(n-1)`**
(Aug 7,624/53,542 = 14.24%; Sep 6,906/53,607 = 12.88%). The executive summary quotes 14.25% / 12.80%,
which contradicts the report's own table.

## Conclusion
- **Email** is automatable from Currents today. The remaining ~0.5% gap is most likely the timezone
  boundary: Braze dashboards use the company timezone, and this probe used UTC.
- **Unsubscribes** probably come from a wider event set in Braze (e.g. subscription state changes), not
  only `email_unsubscribe`. Needs a follow-up.
- **Push**: influenced opens are absent from Currents, so they need the Braze REST API
  (`campaigns/data_series`, `canvas/data_series`) or must be dropped. The 10% send gap is unexplained
  (possible causes: workspace scope, timezone, or the dashboard counting attempts).
- **Attrition** cannot be reproduced until "Active Client", NTC, RA and AT are defined. It is not
  "traded in month" at user level.
- **Operational** (requests by requestor/category/platform) and **Priorities** are not in BigQuery.

## Follow-ups
- Re-run email/push with the Braze company timezone day boundaries.
- Test `subscription_global_state_change` / `subscription_group_state_change` (email, unsubscribed) for the unsubscribe gap.
- Get the attrition definition and its source, then probe.
- Check that the Braze API key has `campaigns.data_series` / `canvas.data_series` permissions (influenced opens, OneZero revenue).
