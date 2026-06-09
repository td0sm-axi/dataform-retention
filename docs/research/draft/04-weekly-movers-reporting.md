# 04-weekly-movers-reporting — how the Weekly Movers emails work & how to report on them

- **Status:** draft
- **Date:** 2026-06-08
- **Backed by probes:** [[probes/10-weekly-movers]], [[probes/05-join-coverage]], [[probes/07-campaign-canvas-split]], [[probes/01-braze-currents-inventory]]
- **Builds on:** [[research/final/03-engagement-and-activation]], [[blueprint/01-overview]]

## Purpose
Document how the **Weekly Market Movers** email program operates and performs, and propose a clean,
repeatable way to report on it that plugs into the blueprint's mart layer.

## 1. What it is (how it works)
A **weekly newsletter-style email blast** ("market movers") to a large slice of the base (~180K
recipients/week). Each weekly edition is built as its **own Braze canvas** named
`YYYYMMDD_Weekly_Market_Movers[_Emails]`. Since **2026-05-27** the team has been **splitting the blast
into targeted segments** (non-crypto, active-non-openers, and 7/14/30/90-day dormant buckets).

```mermaid
flowchart TB
  subgraph WK["Each week"]
    SCH["Scheduled weekly"] --> AUD{"Audience"}
    AUD -->|"broad base ~180K"| BLAST["Canvas: Weekly_Market_Movers_Emails"]
    AUD -->|"segments since 2026-05-27"| SEG["Canvas: Non_Crypto / Active_Non_Openers / N_days_Dormant"]
  end
  BLAST --> SEND["email_send"]
  SEG --> SEND
  SEND --> DEL["email_delivery"]
  DEL --> OPN["email_open (human vs MPP)"]
  OPN --> CLK["email_click"]
  OPN --> ACT{"Action in D0-D1?"}
  CLK --> ACT
  ACT -->|"trade"| T["active_users_v2 activity"]
  ACT -->|"deposit"| DEP["payv2.deposit_succeeded"]
  classDef a fill:#e8f5e9,stroke:#2e7d32
  class T,DEP a
```

## 2. How it performs (evidence — [[probes/10-weekly-movers]])
- **Deliverability** ~99.1%; **human-open ~14-19%** of delivered; **click ~1% of human opens**
  (≈0.15% of delivered). Classic broad-newsletter shape: huge reach, shallow engagement. Unsubscribes
  are trending **down** (878 → 221/week).
- **D0-D1 conversion:** the broad blast drives **~5% trade / ~1.8% deposit**; the **segmented sends
  convert 3-4× better** (Non-Crypto 2026-05-27: **21% trade / 5.5% deposit**; the 2026-06-04 dormancy
  set: **15.7% / 4.3%**).

### Table 1 — Main weekly blast: engagement funnel (per edition)
Rates: Deliv % = delivered/sent; Open % = human opens/delivered (excludes Apple-MPP machine opens);
Click % = clicks/delivered; Unsub % = unsubscribes/delivered. Source: [[probes/10-weekly-movers]].

| Edition (canvas) | Sent | Delivered | Deliv % | Human opens | Open % | Clicks | Click % | Unsubs | Unsub % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 20260331 | 179,813 | 178,257 | 99.1% | 34,372 | 19.3% | 375 | 0.21% | 878 | 0.49% |
| 20260408 | 180,584 | 179,016 | 99.1% | 28,836 | 16.1% | 311 | 0.17% | 840 | 0.47% |
| 20260414 | 181,054 | 179,442 | 99.1% | 31,069 | 17.3% | 356 | 0.20% | 814 | 0.45% |
| 20260421 | 180,978 | 179,342 | 99.1% | 27,623 | 15.4% | 313 | 0.17% | 722 | 0.40% |
| 20260429 | 181,107 | 179,520 | 99.1% | 30,686 | 17.1% | 320 | 0.18% | 702 | 0.39% |
| 20260506 | 180,629 | 179,022 | 99.1% | 32,616 | 18.2% | 391 | 0.22% | 681 | 0.38% |
| 20260512 | 181,078 | 179,340 | 99.0% | 27,276 | 15.2% | 274 | 0.15% | 525 | 0.29% |
| 20260519 | 181,638 | 179,949 | 99.1% | 29,364 | 16.3% | 309 | 0.17% | 456 | 0.25% |
| 20260526 | 181,054 | 179,380 | 99.1% | 25,147 | 14.0% | 283 | 0.16% | 358 | 0.20% |
| 20260602 | 177,158 | 175,528 | 99.1% | 24,456 | 13.9% | 273 | 0.16% | 221 | 0.13% |
| **Avg / total** | **~180.5K** | **~178.8K** | **99.1%** | **~29.1K** | **16.3%** | **~330** | **0.18%** | **~620** | **0.35%** |

Click-through of *opens* (clicks/human-open) sits at ~1.0-1.2% across all editions. Engagement is
trending **down** (open 19.3% → 13.9%) while unsub also falls (0.49% → 0.13%) — fewer, more-tolerant
readers over time.

### Table 2 — Segmented sends: engagement funnel (the 2026-05-27 onward split)
| Edition (canvas) | Segment | Sent | Delivered | Deliv % | Human opens | Open % | Clicks | Click % |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 20260527 | Non_Crypto | 39,496 | 39,261 | 99.4% | 7,222 | 18.4% | 47 | 0.12% |
| 20260528 | Combination | 12,502 | 12,434 | 99.5% | 2,036 | 16.4% | 14 | 0.11% |
| 20260602 | 7_Days_Dormant | 2,920 | 2,899 | 99.3% | 368 | 12.7% | 1 | 0.03% |
| 20260604 | Non_Crypto_Active_Non_Openers | 15,501 | 15,406 | 99.4% | 1,936 | 12.6% | 17 | 0.11% |
| 20260604 | Non_Crypto_90_days_Dormant | 9,807 | 9,665 | 98.6% | 1,164 | 12.0% | 9 | 0.09% |
| 20260604 | Non_Crypto_30_days_Dormant | 6,015 | 5,975 | 99.3% | 811 | 13.6% | 2 | 0.03% |
| 20260604 | Non_Crypto_14_days_Dormant | 3,811 | 3,775 | 99.1% | 584 | 15.5% | 6 | 0.16% |
| 20260604 | Non_Crypto_7_days_Dormant | 2,447 | 2,432 | 99.4% | 374 | 15.4% | 1 | 0.04% |

Segments open at rates similar to the blast (deeper-dormant segments a little lower), but their **value
shows up in conversion, not opens** — see Table 3.

### Table 3 — D0-D1 conversion to trade / deposit (by send date)
A recipient counts as converted if they traded (`active_users_v2` activity) or deposited
(`payv2.deposit_succeeded`) on the send day or the next day. Grain = send date, so 2026-06-02 and
2026-06-04 aggregate that day's blast + segment sends. Source: [[probes/10-weekly-movers]].

| Send date | Audience | Recipients | Traded D0-D1 | Trade % | Deposited D0-D1 | Deposit % |
|---|---|---:|---:|---:|---:|---:|
| 20260331 | blast | 179,813 | 8,190 | 4.55% | 3,629 | 2.02% |
| 20260408 | blast | 180,584 | 7,999 | 4.43% | 3,376 | 1.87% |
| 20260414 | blast | 181,054 | 9,523 | 5.26% | 2,671 | 1.48% |
| 20260421 | blast | 180,978 | 8,736 | 4.83% | 2,554 | 1.41% |
| 20260429 | blast | 181,107 | 10,163 | 5.61% | 3,398 | 1.88% |
| 20260506 | blast | 180,629 | 10,000 | 5.54% | 3,469 | 1.92% |
| 20260512 | blast | 181,078 | 9,054 | 5.00% | 2,453 | 1.35% |
| 20260519 | blast | 181,638 | 9,488 | 5.22% | 2,948 | 1.62% |
| 20260526 | blast | 181,054 | 9,614 | 5.31% | 3,316 | 1.83% |
| 20260527 | **Non_Crypto segment** | 39,496 | 8,302 | **21.02%** | 2,159 | **5.47%** |
| 20260528 | Combination segment | 12,502 | 899 | 7.19% | 356 | 2.85% |
| 20260602 | blast + 7d-dormant | 180,078 | 9,860 | 5.48% | 3,216 | 1.79% |
| 20260604 | **dormancy-segmented set** | 37,426 | 5,863 | **15.67%** | 1,603 | **4.28%** |

**Takeaway:** the blast converts in a tight **4.4-5.6% trade / 1.4-2.0% deposit** band; the targeted
segments convert **3-4× higher**. ⚠️ No holdout exists, so these are *attributed*, not *incremental* —
the segments target already-active audiences (§5.3).

```mermaid
flowchart LR
  S["Sent ~180K (100%)"] --> D["Delivered ~99%"]
  D --> H["Human open ~16%"]
  H --> C["Click ~1% of opens"]
  D --> TR["Traded D0-D1: ~5% blast / 15-21% segments"]
  D --> DP["Deposited D0-D1: ~1.8% blast / 4-5.5% segments"]
  classDef hot fill:#fff3e0,stroke:#e65100
  class TR,DP hot
```

> **Read the conversion with care.** There is **no holdout/control**, so these are *attributed*, not
> *incremental*, rates. The segments convert better largely because they target already-active
> audiences. The single highest-value reporting upgrade is a **control cell** (§5).

## 3. The core reporting problem
Each weekly edition is a **separate, date-named canvas**, so out of the box there is no "Weekly Movers"
trend — just dozens of one-off canvases. Reporting must **roll the editions up into one program** and
attach a **segment** dimension.

```mermaid
flowchart LR
  C1["20260331_Weekly_Market_Movers_Emails"]:::c --> P
  C2["20260512_Weekly_Market_Movers"]:::c --> P
  C3["20260527_Weekly_Market_Movers_Non_Crypto"]:::c --> P
  C4["20260604_Weekly_Market_Movers_Non_Crypto_30_days_Dormant"]:::c --> P
  P["Normalise: strip leading date, map to program plus segment"] --> PR
  PR["program = Weekly Market Movers, edition_week = date, segment = blast / non_crypto / dormant_N / active_non_openers"]
  classDef c fill:#eef,stroke:#557
```

**Normalisation rule:** `edition_week = REGEXP_EXTRACT(canvas_name, r'^(\d{8})')`;
`program = 'Weekly Market Movers'` when the stripped name starts with `Weekly_Market_Movers`;
`segment` = the remainder (`blast` if none, else `non_crypto`, `dormant_7/14/30/90`,
`active_non_openers`, `combination`). Keep `V2_Weekly_Newsletter` and the Latam webinar series as
**separate programs** under the same "weekly programs" family.

## 4. How to organise the reporting (model)
This needs **no new pipeline** — it is a **filtered, program-tagged view over the blueprint marts**
([[blueprint/01-overview]] §B2). Add a small **`dim_message_program`** mapping (`message_id`/canvas_name
→ program, segment, edition_week) and report off the existing facts.

```mermaid
flowchart LR
  subgraph MART["Existing blueprint marts"]
    REACH["mart_message_reach"]
    FUN["mart_engagement_funnel"]
    JRN["mart_canvas_journey"]
    LIFE["mart_lifecycle_daily"]
  end
  DIMP["dim_message_program: program / segment / edition_week"]
  REACH --> RPT["Weekly Movers report"]
  FUN --> RPT
  JRN --> RPT
  LIFE -->|"cohort / lifecycle split"| RPT
  DIMP --> RPT
```

**Proposed report pages (Power BI):**

| Page | Question | Source | Grain | Key visuals |
|---|---|---|---|---|
| **Program trend** | Is Movers growing reach & holding engagement? | `mart_message_reach` + `mart_engagement_funnel` | edition_week | sent/delivered/human-open/CTR lines; unsub trend |
| **Funnel** | Where do we lose people each week? | `mart_engagement_funnel` | edition_week × segment | delivered→open→click→action funnel bars |
| **Blast vs segment** | Do segments beat the blast? | `mart_engagement_funnel` | segment | trade & deposit D0-D1 rate by segment |
| **Conversion to action** | Trades/deposits attributable to the send | `mart_engagement_funnel` (action join) | edition_week × segment | trade_rate, deposit_rate, counts |
| **Lifecycle split** | Who are we reaching (active vs dormant)? | join `mart_lifecycle_daily` | edition_week × lifecycle state | recipients & conversion by state |
| **Canvas journey** *(optional)* | Step-level drop-off within the canvas | `mart_canvas_journey` | canvas step | step funnel, exit reasons |

**Standard metric set per edition × segment:** `recipients, delivered, delivered_rate, human_opens,
human_open_rate, clicks, ctr, unsubscribes, unsub_rate, traded_d0d1, trade_rate, deposited_d0d1,
deposit_rate` — and, once a control exists, `incremental_trade_rate`, `incremental_deposit_rate`.

## 5. Recommendations
1. **Roll editions up into a program** with a `segment` and `edition_week` dimension (§3) — the
   prerequisite for any trend.
2. **Report blast vs segment side by side** — the data already shows segments convert 3-4× better;
   make that the headline so the team can shift budget/audience.
3. **Add a holdout/control cell** to each weekly send (a random ~5-10% of the eligible audience held
   back) → turns "5% traded" into "X pp *incremental* lift", the only honest ROI measure.
4. **Use the locked D0-D1 window and human-open definition** ([[research/final/03-engagement-and-activation]])
   so Movers numbers are comparable to every other program.
5. **Monitor list fatigue** — unsub rate is falling, but a 180K weekly blast is a deliverability risk;
   track unsub/spam/bounce per edition (signals already in `braze_currents_data`).
6. **Split conversion by lifecycle state** (join `mart_lifecycle_daily`) — a dormant recipient trading
   in D0-D1 is a *reactivation*; that is the program's real retention value.

## Open issues
- Naming is inconsistent (`_Emails` suffix, crypto/non-crypto, dormancy labels) — the
  `dim_message_program` map must be curated and maintained as new segments appear.
- Attribution is correlational until a control cell exists (§5.3).
- Whether to fold `V2_Weekly_Newsletter` / Latam webinars into the same report or keep separate —
  product decision.
</content>
