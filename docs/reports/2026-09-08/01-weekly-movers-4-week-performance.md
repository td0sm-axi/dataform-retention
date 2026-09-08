# 01 — Weekly Market Movers: 4-week email performance (refresh)

- **Date:** 2026-09-08
- **Updates:** [`../2026-07-14/01-weekly-movers-4-week-performance.md`](../2026-07-14/01-weekly-movers-4-week-performance.md) (2026-07-14). Same mart, same method; window advanced ~8 weeks.
- **Source:** `owox-bi-439508.retention_agent.agent_message_performance` (consumer mart, EU)
- **Filter:** `channel = 'email'`, `period_grain = 'week'`, `message_name LIKE '%Weekly_Market_Movers%'`
- **Window:** last 4 **shipped** weeks — Mondays 2026-08-10 → 2026-08-31.
- **Backed by:** [[probes/23-weekly-movers-mart-rerun-2026-09]]. Rates per [`catalog/metrics.yaml`](../../../catalog/metrics.yaml) with `SAFE_DIVIDE`, after summing additive counts. See [reading guide](../../03-reading-the-agent-marts.md).

## Headline
Reach stays high and steady — ~186–209K delivered per week at ~99% deliverability, same as every prior
refresh — but **the segmentation story has changed**: the ~3–3.7x trade lift and ~2.2x deposit lift that
held for four consecutive weeks in the July refresh **has collapsed**. Segmented editions now convert at
roughly **0.95×–1.26×** the blast's trade rate (one week, 2026-08-24, segment trade% is *below* blast) and
**1.01×–1.75×** on deposits — down from the 3–3.7×/2.2× lift seen every week from mid-June through
early-July. Blast per-reader conversion is essentially unchanged from prior refreshes; the shift is entirely
on the segment side, whose delivered volume has also shrunk sharply (~21–41K vs ~55–98K in July).

## Table 1 — Per-week program rollup (blast + all segments + all cohorts)

| Week (Mon) | Sent | Delivered | Deliv% | Human opens | Reads | Read% | Clicks | CTR | Unsubs | Unsub% | Traded D0–D1 | Trade% | Deposited D0–D1 | Deposit% | Deposit value USD |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 2026-08-10 | 208,672 | 206,901 | 99.15% | 30,289 | 30,318 | 14.65% | 227 | 0.75% | 600 | 0.290% | 1,753 | 5.78% | 641 | 2.11% | 245,593.30 |
| 2026-08-17 | 209,280 | 207,521 | 99.16% | 29,131 | 29,183 | 14.06% | 195 | 0.67% | 511 | 0.246% | 1,729 | 5.92% | 646 | 2.21% | 470,084.97 |
| 2026-08-24 | 208,618 | 206,840 | 99.15% | 29,766 | 29,812 | 14.41% | 284 | 0.95% | 399 | 0.193% | 1,665 | 5.58% | 567 | 1.90% | 517,908.44 |
| 2026-08-31 | 187,484 | 185,853 | 99.13% | 27,222 | 27,261 | 14.67% | 226 | 0.83% | 252 | 0.136% | 1,628 | 5.97% | 669 | 2.45% | 505,286.57 |

Program-level per-reader conversion is now noticeably lower than the July refresh: trade% 5.58–5.97%
(vs 9.48–10.11% in July) and deposit% 1.90–2.45% (vs 2.47–2.77% in July). Because blast-only conversion is
essentially unchanged (see Table 2), this blended drop is a direct arithmetic consequence of the segment
layer no longer out-converting the blast. Unsub% (0.136–0.290%) sits in the same broad band as the July
refresh (0.113–0.260%) — no longer clearly trending down, more a leveling-off.

## Table 2 — Blast vs segment (read = human open OR click; D0–D1 rates over reads)

| Week | Type | Editions | Delivered | Reads | Read% | Trade% (D0–D1) | Deposit% (D0–D1) |
|---|---|--:|--:|--:|--:|--:|--:|
| 2026-08-10 | blast | 9 | 167,023 | 25,595 | 15.32% | 5.78% | 2.11% |
| 2026-08-10 | **segment** | 9 | 39,878 | 4,723 | 11.84% | 5.78% | 2.14% |
| 2026-08-17 | blast | 10 | 166,276 | 25,092 | 15.09% | 5.71% | 2.09% |
| 2026-08-17 | **segment** | 8 | 41,245 | 4,091 | 9.92% | **7.21%** | **2.96%** |
| 2026-08-24 | blast | 8 | 166,178 | 25,386 | 15.28% | **5.63%** | 1.82% |
| 2026-08-24 | **segment** | 11 | 40,662 | 4,426 | 10.88% | 5.33% | 2.37% |
| 2026-08-31 | blast | 10 | 164,858 | 24,511 | 14.87% | 5.88% | 2.28% |
| 2026-08-31 | **segment** | 9 | 20,995 | 2,750 | 13.10% | 6.80% | **4.00%** |

Blast is still remarkably stable — ~165–167K delivered, ~15% read, **~5.6–5.9% trade / ~1.8–2.3% deposit
every week**, in line with every prior refresh (6.2%/~2% in July). The segment layer, however, no longer
carries a consistent multiple: trade% lift ranges from **0.95× (2026-08-24, below blast) to 1.26× (2026-08-17)**,
and deposit% lift from **1.01× (2026-08-10) to 1.75× (2026-08-31)**. Editions counts (8–11 per week, per
class) match every prior run, so the split logic itself is not the cause — segment *delivered* volume has
simply shrunk to ~21–41K (vs ~55–98K in June/July), suggesting a smaller or differently-composed segment
audience, not a broken measurement.

## What changed vs the 2026-07-14 report
- **Segmentation lift has collapsed.** July: 3–3.7× trade / ~2.2× deposit, stable across 4 weeks. Now:
  0.95–1.26× trade / 1.01–1.75× deposit — the segment layer's conversion advantage over the blast has
  largely disappeared, and on one week (2026-08-24) segment trade% underperforms blast. **This is the
  headline change and needs a follow-up investigation** (segment list composition, targeting-rule changes,
  or a tracking regression) — none was probed here; this report only confirms the *what*, not the *why*.
- **Blast performance is flat** vs July (trade% ~5.6–5.9% vs ~6.2%; deposit% ~1.8–2.5% vs ~2%) — still a
  reach vehicle, not a conversion one.
- **Segment delivered volume dropped ~40–60%** (39.9–41.2K in three of four weeks, 21.0K in the fourth, vs
  55–98K in July) while editions counts held steady — points to a smaller addressable segment audience,
  not fewer sends per segment.
- **Unsub% is no longer clearly trending down** — it's in the same 0.14–0.29% band as July, not the
  steadily-declining pattern reported in June/July.

## Caveats
- **No holdout / control exists.** All trade/deposit figures are *attributed* (D0–D1 after a read), not
  incremental lift. See [[recommendations/01-enable-braze-holdouts]].
- **`read` = human open OR click**, so `read_cnt` slightly exceeds `opened_human_cnt` (Apple-MPP machine
  opens are excluded by design).
- **Deposit value is USD-currency deposits only** (no FX in scope), so it understates total deposit value
  across all currencies. `deposited_d0d1_cnt` counts deposits in all currencies.
- **Blast vs segment split is by `message_name`:** blast = matches `^Weekly_Market_Movers(_Emails)?$`
  exactly; everything else is a segment edition.
- **The segmentation-collapse finding is descriptive, not diagnosed.** No root cause (list composition,
  targeting rules, tracking) was investigated in this refresh — flag before acting on it.

## Reproduce
Query `agent_message_performance` filtered to `channel='email'`, `period_grain='week'`,
`message_name LIKE '%Weekly_Market_Movers%'`, `period_start >= '2026-07-20'`; keep the 4 most-recent
weeks with `SUM(users_sent_cnt) > 0`; group by `period_start` (rollup) or by blast/segment class.
Compute rates with the [catalog](../../../catalog/metrics.yaml) formulas. Cost ≤61 MB per scan
(dry-run-checked, partition-filtered on `period_start`).
