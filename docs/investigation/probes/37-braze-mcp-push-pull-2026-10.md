# 37-braze-mcp-push-pull-2026-10 — monthly push totals from the Braze MCP (ATP Prod), Sep + Oct 2026

- **Date:** 2026-11-23
- **Target:** Braze workspace "ATP Prod" (`601131294b91ad4c8dec0d08`) via `mcp__braze__get_canvas_data_summary` and
  `mcp__braze__get_campaign_dataseries` (read-only); id list and cross-check from
  `owox-bi-439508.braze_currents_data.push_notification_*` (`retention-skills/sql/push_targets_monthly.sql`)
- **Bytes / cost:** BigQuery 0.33 GB (push targets) + 0.1 GB checks; Braze: 769 calls in the first (discarded) pull,
  599 in the final pull (170 provably empty calls skipped), 21 agents

## Question / hypothesis
Can the Push section (incl. influenced opens) be built from the Braze MCP, and how do its totals compare with
Currents and with the hand-built October report?

## SQL
```sql
-- send hour of the two canvases Braze shows as 0 in the month Currents puts them in
SELECT canvas_name, FORMAT_TIMESTAMP('%Y-%m-%d %H:00 UTC', TIMESTAMP_SECONDS(time)) AS utc_hour, COUNT(*) n
FROM `owox-bi-439508.braze_currents_data.push_notification_send_*`
WHERE _TABLE_SUFFIX BETWEEN '20260925' AND '20261103'
  AND canvas_id IN ('8945f2d0-a569-4f9b-91b7-a564d04c987a', '317ad28e-0ce3-4d05-a5c5-959833195a1c')
GROUP BY 1, 2 ORDER BY 1, 2;
```

## Result summary

**API behaviour (verified):**
- `get_canvas_data_summary` rejects ranges ≥ 14 days (HTTP 400 "series range must be greater than 0 and less than 14").
- It is **day-granular with both ends inclusive**. The first pull used windows sharing boundary dates
  (1–12, 12–22, 22 Oct–1 Nov); canvases that sent only on 12 or 22 Oct came out at exactly 2.00× Currents.
  Re-test on `20261022_Weekly_Market_Movers_Non_Crypto_7_days_Dormant`: 12–21 Oct → `data: null`;
  22–31 Oct → 1,757 sends = Currents 1,757. Final windows: non-overlapping dates, noon timestamps.
- Days are the **workspace time zone, ≥ UTC+10** (consistent with Australia/Sydney): Micron earnings push sent
  30 Sep 19:00 UTC is counted on 1 Oct; Perps Pre-IPO push sent 31 Oct 14:00 UTC is counted on 1 Nov.
- Large responses are saved by the harness to `tool-results/` files (sometimes flagged as errors purely for size);
  every response is in the session/subagent transcripts, so `push.mjs extract` reads them without any manual copying.

**Totals (final pull, coverage 401/401 Oct, 368/368 Sep, 0 errors):**

| Metric | Braze Oct | Braze Sep | Currents Oct | Hand-built Oct report |
|---|---:|---:|---:|---:|
| Sends | 2,043,123 | 1,572,293 | 1,917,065 | 1,999,867 |
| Bounced | 5,462 | 7,853 | 4,397 | 5,268 |
| Direct opens | 20,021 | 16,895 | 18,577 | 19,635 |
| Influenced opens | 142,184 | 129,184 | n/a | 120,926 |
| Total opens | 162,205 | 146,079 | n/a | 140,561 |

- Braze vs Currents sends: Oct +6.6%, Sep +9.7% (probe 35: +8.9%). By platform (Oct): iOS 1,590,215, Android 452,908.
- One-off sends match Currents exactly (e.g. Perps Weekend 81,670 = 81,670); always-on canvases run ≈ +10%
  (the Android scope gap of probe 35).
- Per-id outliers are the two time-zone boundary canvases above (Braze 0 in the London month) and
  `20260915_Weekly_Market_Movers` at 1.32×.
- Versus the hand-built report: sends +2.2%, direct opens +2.0%, influenced opens +17.6%. The report used London
  days; Braze uses workspace days. The influenced gap is larger than the day shift explains and is not resolved
  (per-step attribution in the canvas API may count an app open once per influencing step).

## Conclusion
The Braze MCP gives complete push totals incl. influenced opens; extraction is exact and coverage is checkable per
call. Push months are Braze workspace-time-zone months (≈ Sydney), not London months, so push and email/OneZero
months differ by a few evening hours at each boundary. Sep 2026 push from Braze is now available for MoM.

## Follow-ups
- Confirm the ATP Prod company time zone in Braze settings (inferred ≥ UTC+10).
- Explain the influenced-opens gap vs the hand-built report (+17.6%): compare one canvas's step influenced opens
  with the Snowflake share for the same days.
- Cost: ~400 calls/month (~3 per canvas). For November only one month is needed (October's push.json is reused).
