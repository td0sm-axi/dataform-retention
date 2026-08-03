# 01 — Weekly Market Movers: 4-week email performance

- **Date:** 2026-06-09
- **Source:** `owox-bi-439508.retention_agent.agent_message_performance` (consumer mart, EU)
- **Filter:** `channel = 'email'`, `period_grain = 'week'`, `message_name LIKE '%Weekly_Market_Movers%'`
- **Window:** weeks of 2026-05-18 → 2026-06-08 (Monday week-starts)
- **Rates:** computed per [`catalog/metrics.yaml`](../../catalog/metrics.yaml) with `SAFE_DIVIDE`, after summing additive counts. See [reading guide](../03-reading-the-agent-marts.md) and [program write-up](../research/draft/04-weekly-movers-reporting.md).

## Headline
Reach is steady at ~180K delivered per blast at ~99% deliverability, but blast read rate is softening
(16.4% → 14.0% over the window). The real story is **segmentation** (launched the week of 2026-05-25):
targeted sends convert **~3× better** — 18–22% trade rate and ~5% deposit rate vs ~7% / ~2% for the
broad blast — while reaching a quarter of the volume but higher-intent users.

## Table 1 — Per-week program rollup (blast + all segments + all cohorts)

| Week (Mon) | Sent | Delivered | Deliv% | Human opens | Reads | Read% | Clicks | CTR | Unsubs | Unsub% | Traded D0–D1 | Trade% | Deposited D0–D1 | Deposit% | Deposit value USD |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 2026-05-18 | 181,638 | 179,949 | 99.07% | 29,471 | 29,518 | 16.40% | 309 | 1.05% | 470 | 0.261% | 1,992 | 6.75% | 608 | 2.06% | 317,751.08 |
| 2026-05-25 | 233,052 | 231,075 | 99.15% | 34,566 | 34,625 | 14.98% | 346 | 1.00% | 432 | 0.187% | 3,829 | 11.06% | 1,101 | 3.18% | 644,731.37 |
| 2026-06-01 | 217,659 | 215,680 | 99.09% | 30,173 | 30,234 | 14.02% | 318 | 1.05% | 267 | 0.124% | 2,632 | 8.71% | 791 | 2.62% | 500,867.65 |
| 2026-06-08 | 0 | 0 | n/a | 9 | 9 | n/a | 0 | 0.00% | 0 | n/a | 0 | n/a | 0 | n/a | 0.00 |

From 2026-05-25 the program runs blast + segmented sends together, so total `sent` jumps to 217–233K
and program-level trade/deposit rates rise — segments pull the blended average up.

## Table 2 — Blast vs segment (read = human open OR click; D0–D1 rates over reads)

| Week | Type | Editions | Delivered | Reads | Read% | Trade% (D0–D1) | Deposit% (D0–D1) |
|---|---|--:|--:|--:|--:|--:|--:|
| 2026-05-18 | blast | 11 | 179,949 | 29,503 | 16.40% | 6.75% | 2.06% |
| 2026-05-18 | segment | 4 | 0 | 15 | n/a | 0.00% | 0.00% |
| 2026-05-25 | blast | 10 | 179,380 | 25,322 | 14.12% | 6.99% | 2.51% |
| 2026-05-25 | **segment** | 7 | 51,695 | 9,303 | **18.00%** | **22.12%** | **5.01%** |
| 2026-06-01 | blast | 9 | 175,528 | 24,885 | 14.18% | 6.71% | 2.14% |
| 2026-06-01 | **segment** | 12 | 40,152 | 5,349 | 13.32% | **18.00%** | **4.84%** |
| 2026-06-08 | blast | 5 | 0 | 7 | n/a | 0.00% | 0.00% |
| 2026-06-08 | segment | 1 | 0 | 2 | n/a | 0.00% | 0.00% |

Segmented sends convert ~2.6–3.3× better on trades and ~2.3× better on deposits than the broad blast,
at roughly a quarter of the delivered volume. Segment read rate is comparable-to-better (18% on 05-25;
dipping to 13.3% on 06-01 as more, narrower segments were added — 12 editions).

## Caveats
- **The week of 2026-06-08 is empty, not just partial.** Today is Tue 2026-06-09; this week's edition
  hasn't shipped (delivered = 0, only 9/2 residual late opens tagged to the week). It surfaced as one
  of the "latest 4 distinct `period_start`" only because a stub row exists. The substantive window is
  **05-18 → 06-01, with 06-08 still pending**.
- **No holdout / control exists.** All trade/deposit figures are *attributed* (D0–D1 after a read), not
  incremental lift. Higher segment conversion partly reflects targeting already-higher-intent cohorts.
- **`read` = human open OR click**, so `read_cnt` slightly exceeds `opened_human_cnt` (Apple-MPP machine
  opens are excluded by design).
- **Deposit value is USD-currency deposits only** (no FX in scope), so it understates total deposit
  value across all currencies.

## Reproduce
Query `agent_message_performance` filtered to `channel='email'`, `period_grain='week'`,
`message_name LIKE '%Weekly_Market_Movers%'`, `period_start >= '2026-05-01'`; group by `period_start`
(rollup) or by blast/segment class (`message_name` matching `Weekly_Market_Movers(_Emails)?` exactly =
blast, else segment). Compute rates with the [catalog](../../catalog/metrics.yaml) formulas. Cost was
≤118 MB per scan (dry-run-checked, partition-filtered on `period_start`).

> ⚠️ For a repeatable version, require `users_sent_cnt > 0` (or take the last 4 *shipped* editions) so
> the current mid-week empty stub doesn't occupy a reporting slot.
