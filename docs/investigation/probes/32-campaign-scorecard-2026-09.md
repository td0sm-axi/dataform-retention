# 32-campaign-scorecard-2026-09 — can we rank individual campaigns and canvases by performance and conversions?

- **Date:** 2026-11-10
- **Target:** `owox-bi-439508.retention_model.int_message_delivery`,
  `owox-bi-439508.braze_currents_data.{campaign_conversion_*,canvas_conversion_*}`
- **Bytes / cost:** scorecard ≤ 536 MB; timing check ≤ 414 MB (dry-run checked)

## Question / hypothesis
Stakeholder feedback says the monthly report is too generic. They want a section on **best and worst
campaigns**: delivery and engagement stats plus conversion events (DepositSucceeded, User Reactivated,
Trading Activity Recorded). Is this derivable per message, and is a raw ranking fair?

## SQL
```sql
-- Conversion event inventory, Sep 2026 (Europe/London days)
SELECT src, COALESCE(JSON_VALUE(conversion_behavior,'$.custom_event_name'), JSON_VALUE(conversion_behavior,'$.type')) ev,
       COUNT(*) n, COUNT(DISTINCT user_id) users, COUNT(DISTINCT id) msgs
FROM (campaign_conversion_* UNION ALL canvas_conversion_*) GROUP BY 1,2;

-- Per-message scorecard: int_message_delivery (sent/delivered/opened_human/clicked/unsubscribed, user grain)
-- LEFT JOIN unique converting users per message_id (= campaign_id | canvas_id) per key event; delivered >= 1000.

-- Timing check: per message, share of converters whose conversion happened < 5 min after (or before)
-- their first send. A high share means the message is triggered BY the conversion event.
```
Full SQL is in the session scratchpad (`scorecard.sql`, `selftrigger.sql`). It will be committed as
`sql/reports/monthly/` when the report is built.

## Result summary
- **Conversion events, Sep 2026.** Campaigns: Makes Any Purchase 14.7K users (225 msgs), DepositSucceeded 10.8K
  (182), Trading Activity Recorded 10.2K (187), User Reactivated 2.3K (139). Canvases: DepositSucceeded 20.0K users (127),
  Trading Activity 23.2K (76), User Reactivated 8.4K (64), FirstDepositSucceeded 7.2K (30), plus operational
  events (Margin Warning, Auto Closeout, Contract Note…).
- **145 messages** had ≥ 1,000 delivered users. **26** of them (261K delivered) recorded **zero** key conversions.
  These are mostly webinar invites, newsletters and Axi Select nudges, probably because no deposit/trade
  conversion is configured on them.
- **A raw ranking is dominated by transactional canvases.** "Dynamic Attributes – Deposit Succeeded",
  "Withdrawal Account Created" and similar reach 80–125 converters per 100 delivered, because the
  conversion event is the trigger or happens right next to it.
- The timing rule (≥ 15% of conversions within 5 min of the send) flags **17** of them (margin, auto-closeout,
  deposit rejected/failed, non-depositor journeys). It **misses** the deposit/withdrawal-succeeded
  confirmations, so timing alone is not enough. A message classification is needed.
- **Real signal at the bottom:** economic-calendar pushes (SNB, BoC, BoJ, UK GDP, China CPI, earnings),
  each about 24K delivered, 0.7–1.2% open and 2–7 depositors. Nonfarm Payrolls email: 158K delivered,
  19.6% open, 53 depositors.

## Conclusion
A per-campaign scorecard (stats plus unique converters per key event) is fully derivable from BigQuery.
A **fair best/worst ranking** needs:
1. **Message classification**: transactional/event-triggered, always-on journey, or marketing send.
   Rank only like with like.
2. **Unique converting users** (not event counts, which double-count repeat actions), normalised per
   1,000 delivered.
3. A label that separates "no conversions recorded" from "converted poorly" (no conversion goal vs failed goal).
4. A minimum volume floor (≥ 1,000 delivered).

There is no lift: only one canvas has a holdout (probe 12). The report must say "converted after receiving",
not "caused".

## Follow-ups
- Build the classification as a maintained seed (name-rule defaults plus manual overrides), aligned with the
  Operational category taxonomy (Campaigns / Newsletter / Notification / Maintenance / Journey / Accounts / Webinars).
- Pull each message's configured conversion events (Braze API `campaigns/details`, `canvas/details`)
  so "no goal configured" can be told apart from "zero conversions".
