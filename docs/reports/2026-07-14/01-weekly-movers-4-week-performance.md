# 01 — Weekly Market Movers: 4-week email performance (refresh)

- **Date:** 2026-07-14
- **Updates:** [`../01-weekly-movers-4-week-performance.md`](../01-weekly-movers-4-week-performance.md) (2026-06-09). Same mart, same method; window advanced ~4 weeks.
- **Source:** `owox-bi-439508.retention_agent.agent_message_performance` (consumer mart, EU)
- **Filter:** `channel = 'email'`, `period_grain = 'week'`, `message_name LIKE '%Weekly_Market_Movers%'`
- **Window:** last 4 **shipped** weeks — Mondays 2026-06-15 → 2026-07-06.
- **Backed by:** [[probes/16-weekly-movers-mart-last4-weeks]]. Rates per [`catalog/metrics.yaml`](../../../catalog/metrics.yaml) with `SAFE_DIVIDE`, after summing additive counts. See [reading guide](../../03-reading-the-agent-marts.md).

## Headline
Reach stays high and steady — ~230–275K delivered per week at ~99% deliverability — and the picture is
unchanged from the June refresh: **segmentation is the whole story**. Segmented editions read *less* than
the broad blast (~10–14% vs ~14%) but convert **~3–3.7× better on trades** (19–23% vs ~6%) and **~2.2×
better on deposits** (4.4–4.8% vs ~2%), and that gap is now stable across four consecutive weeks. Blast
per-reader conversion is flat and weak; the D0–D1 yield comes almost entirely from the targeted layer.

## Table 1 — Per-week program rollup (blast + all segments + all cohorts)

| Week (Mon) | Sent | Delivered | Deliv% | Human opens | Reads | Read% | Clicks | CTR | Unsubs | Unsub% | Traded D0–D1 | Trade% | Deposited D0–D1 | Deposit% | Deposit value USD |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 2026-06-15 | 274,690 | 272,009 | 99.02% | 35,376 | 35,412 | 13.02% | 329 | 0.93% | 707 | 0.260% | 3,407 | 9.62% | 935 | 2.64% | 555,227.11 |
| 2026-06-22 | 229,843 | 227,695 | 99.07% | 29,390 | 29,424 | 12.92% | 232 | 0.79% | 536 | 0.235% | 2,788 | 9.48% | 816 | 2.77% | 381,317.25 |
| 2026-06-29 | 231,606 | 229,418 | 99.06% | 31,966 | 32,008 | 13.95% | 245 | 0.77% | 445 | 0.194% | 3,235 | 10.11% | 852 | 2.66% | 387,820.24 |
| 2026-07-06 | 231,279 | 229,116 | 99.06% | 31,018 | 31,071 | 13.56% | 257 | 0.83% | 259 | 0.113% | 3,037 | 9.77% | 767 | 2.47% | 476,246.13 |

Program-level per-reader conversion is flat week-over-week (trade% 9.5–10.1%, deposit% 2.5–2.8%) — the
blended average is held up by the segments and diluted by the larger blast. Unsub% is trending **down**
(0.260% → 0.113%), a healthy list-hygiene signal. The week of 2026-06-15 shipped an unusually large
send (274K, ~45K more than the other weeks) on an expanded segment layer (11 segment editions, ~98K
segmented delivered vs ~55K in later weeks).

## Table 2 — Blast vs segment (read = human open OR click; D0–D1 rates over reads)

| Week | Type | Editions | Delivered | Reads | Read% | Trade% (D0–D1) | Deposit% (D0–D1) |
|---|---|--:|--:|--:|--:|--:|--:|
| 2026-06-15 | blast | 8 | 173,583 | 25,842 | 14.89% | 6.21% | 1.99% |
| 2026-06-15 | **segment** | 11 | 98,426 | 9,570 | 9.72% | **18.84%** | **4.39%** |
| 2026-06-22 | blast | 11 | 172,707 | 23,584 | 13.66% | 6.23% | 2.27% |
| 2026-06-22 | **segment** | 10 | 54,988 | 5,840 | 10.62% | **22.59%** | **4.79%** |
| 2026-06-29 | blast | 11 | 174,202 | 24,304 | 13.95% | 6.21% | 2.09% |
| 2026-06-29 | **segment** | 10 | 55,216 | 7,704 | 13.95% | **22.39%** | **4.48%** |
| 2026-07-06 | blast | 10 | 173,314 | 24,617 | 14.20% | 6.22% | 1.97% |
| 2026-07-06 | **segment** | 8 | 55,802 | 6,454 | 11.57% | **23.35%** | **4.37%** |

The blast is remarkably stable — ~173K delivered, ~14% read, **6.2% trade / ~2% deposit every single
week**. The segments read a bit lower (targeted lists skew to less habitual openers) but convert 3–3.7×
harder on trades and ~2.2× on deposits. Note the June refresh saw segment read rate dip as narrow
segments were added; here it has settled into a consistent 10–14% band with conversion holding at the top
of the range (trade% climbed 18.8% → 23.4% over the four weeks).

## What changed vs the 2026-06-09 report
- **The empty mid-week stub problem is gone from this window** — we now select the last 4 *shipped* weeks
  (`SUM(users_sent_cnt) > 0`), per the earlier report's own follow-up recommendation. The current
  partition 2026-07-13 has 0 sends (this week's edition hasn't shipped as of 2026-07-14) and is excluded.
- **Segmentation is now mature and stable**, not a just-launched experiment: 8–11 segment editions every
  week with a steady ~3× trade lift, vs the June window where it was still ramping (4 → 7 → 12 editions).
- **Blast conversion is flat** at 6.2% trade / ~2% deposit — same as June — confirming the blast is a
  reach vehicle, not a conversion one.

## Caveats
- **No holdout / control exists.** All trade/deposit figures are *attributed* (D0–D1 after a read), not
  incremental lift. Higher segment conversion partly reflects targeting already-higher-intent cohorts.
  See [[recommendations/01-enable-braze-holdouts]].
- **`read` = human open OR click**, so `read_cnt` slightly exceeds `opened_human_cnt` (Apple-MPP machine
  opens are excluded by design).
- **Deposit value is USD-currency deposits only** (no FX in scope), so it understates total deposit value
  across all currencies. `deposited_d0d1_cnt` counts deposits in all currencies.
- **Blast vs segment split is by `message_name`:** blast = matches `^Weekly_Market_Movers(_Emails)?$`
  exactly; everything else is a segment edition.

## Reproduce
Query `agent_message_performance` filtered to `channel='email'`, `period_grain='week'`,
`message_name LIKE '%Weekly_Market_Movers%'`, `period_start >= '2026-05-25'`; keep the 4 most-recent
weeks with `SUM(users_sent_cnt) > 0`; group by `period_start` (rollup) or by blast/segment class.
Compute rates with the [catalog](../../../catalog/metrics.yaml) formulas. Cost ≤84 MB per scan
(dry-run-checked, partition-filtered on `period_start`).
