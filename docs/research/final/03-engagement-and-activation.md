# 03-engagement-and-activation — message reach, dual activation funnels, canvas journey

- **Status:** final
- **Date:** 2026-06-08
- **Backed by probes:** [[probes/01-braze-currents-inventory]], [[probes/05-join-coverage]], [[probes/07-campaign-canvas-split]], [[probes/08-canvas-journey]]
- **Refactor context:** [[refactor/03-braze-channel-engagement]]

## Purpose
Define how messaging reach and engagement convert to action, as **two parallel activation funnels**
(action = trade, action = deposit) on a single D0-D1 window, and how to measure canvas journeys/drop-off.

## Questions
- How do we roll up messages across campaigns and canvases?
- What is the activation funnel, and how is "action" defined for trade vs deposit?
- How do we measure canvas journey depth and drop-off?

## Findings
- **Message rollup key = `COALESCE(campaign_id, canvas_id)`** with a `campaign|canvas` type; messaging
  is canvas-dominated (email 78%, push 59%) and the two ids are near-mutually-exclusive. [[probes/07-campaign-canvas-split]]
- **Engagement steps stay at Braze timestamp precision** (`delivered → opened → read → action`);
  email open must split human vs machine (`machine_open`, Apple MPP). [[probes/01-braze-currents-inventory]]
- **Two parallel actions** on the **same D0-D1 date window** (because trade/deposit are daily-grained):
  - Action = **trade** — a trading day in `active_users_v2` on D0 or D1 after the engagement event.
  - Action = **deposit** — a `payv2.deposit_succeeded` on D0 or D1. [[probes/04-deposit-source]]
  - Legacy scripts measure neither cleanly (reactivation/revenue only, inconsistent 2d/4h/same-day
    windows) — the refactor unifies this. [[refactor/03-braze-channel-engagement]]
- **Reach** is answerable per channel × period × cohort × campaign/canvas from the send/delivery
  events; non-trading prospects are included (LEFT join, ~11% unmatched). [[probes/05-join-coverage]]
- **Canvas journeys** are a step graph (`canvas_step_id → next_step_id`, `is_canvas_entry`,
  `canvas_entry_id`, `exit_reason`) → steps-passed and drop-off are reconstructable. [[probes/08-canvas-journey]]

## Diagram — dual activation funnel (D0-D1 action window)
```mermaid
flowchart TB
  S[Sent] --> D[Delivered]
  D --> O[Opened / Impressed]
  O --> R[Read - human open / click]
  R --> A{Action in D0-D1?}
  A -->|trade| T[Traded: active_users_v2]
  A -->|deposit| DEP[Deposited: payv2.deposit_succeeded]
  A -->|none| X[No action / drop-off]
  classDef act fill:#e8f5e9,stroke:#2e7d32;
  class T,DEP act;
```

## Diagram — canvas journey & drop-off
```mermaid
flowchart LR
  E([Canvas entry]) --> S1[Step: Audience/Language split]
  S1 --> S2[Step: Push enabled?]
  S2 -->|yes| S3[Step: Send notification]
  S2 -->|no| XO1[Exit: not eligible]
  S3 --> S4[Step: Opened?]
  S4 -->|yes| Conv([Conversion / action])
  S4 -->|no| XO2[Exit: no engagement]
```

## Decisions locked (retention team, 2026-06-08)
- **"Read" = human open + click.** Email/in-app: a *human* open (exclude `machine_open` / Apple MPP) is
  "read"; a click is the deeper engagement step. Push open = read. Machine opens are kept only as a
  separate diagnostic, never counted as read. [[probes/01-braze-currents-inventory]]
- **Activation window = D0-D1** (date) for trade/deposit actions; engagement steps stay at Braze
  timestamp precision.

## Open issues
- `progression_type` / `exit_reason` value sets to enumerate in build. [[probes/08-canvas-journey]]
</content>
