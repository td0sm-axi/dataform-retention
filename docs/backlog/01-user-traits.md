# Backlog — User-trait dissection & Braze trait sourcing

- **Status:** backlog (deferred, not scheduled)
- **Date raised:** 2026-06-09
- **Deferred from:** [`../01-agent-mart-kickoff.md`](../01-agent-mart-kickoff.md) — explicitly out of scope there.
- **Related:** [[research/draft/04-braze-api-canvas-access]] (Braze REST API access), [[blueprint/01-overview]] (identity bridge `external_user_id` = `user_id`).

## What this is
The capability for the retention agent to **dissect user-trait data** — i.e. describe the Braze
attributes / segment membership of a cohort it surfaces ("what do the users who engaged / converted /
churned look like?"), and to deep-dive a single user's traits.

## Why deferred
Scoped out of the agent + agent-friendly-marts iteration to keep that request focused on **campaign /
canvas / push / email performance and result** from clean marts. Traits add a PII surface, a new
ingestion path, and refresh-cadence/governance decisions that are better handled as their own piece of
work once the core agent + marts exist.

## Recommended approach when picked up (starting point, validate first)
- **Primary: land a clean `dim_user_traits` in BigQuery.** Batch-pull attributes / segment membership
  via Braze user export and normalize into a typed, documented dimension keyed by `external_user_id`
  (= `user_id`). The agent reads this — clean, joinable to the marts, cheap, low-noise.
- **Secondary: live Braze API only for single-user ad-hoc lookups**, where freshness beats aggregation
  — never for cohort analytics (rate limits + noise; `/users/export/ids` ~50 req/min, 50 ids each).

## Open questions to resolve before building
- Which traits / attributes / segments to land, and the refresh cadence + SLA.
- **PII governance:** which traits may appear in an agent-readable table vs aggregated-only.
- Braze export endpoint(s), the **key permissions** required, and the **API cluster host**.
- How the agent joins traits to the result marts without inflating grain.
