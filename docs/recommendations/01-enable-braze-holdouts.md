# Recommendation — enable Braze holdouts so we can prove messaging works

- **Status:** recommendation to the Retention team (business-readable; share as-is)
- **Date:** 2026-06-09
- **Why this exists:** the retention insight agent ([[blueprint/02-agent-and-marts]]) is meant to answer
  *"did this message work?"* across four dimensions. Three of them we can already measure. The fourth —
  **incrementality (did the message actually *cause* the result?)** — is **blocked by a missing habit, not
  missing data**: we don't routinely run control groups. Evidence: [[probes/12-holdout-control-existence]].
- **Audience:** Head of Retention + whoever builds Canvases in Braze.

## The one-paragraph version
Right now we can say *"40% of people who read this canvas traded the next day."* We **cannot** say *"this
canvas **caused** 1,200 trades that wouldn't have happened anyway."* The difference is a **holdout** — a
small, random slice of the audience we deliberately **don't** message, then compare against. Braze has this
built in; we've used it on essentially **one launch ever** (Spot Crypto, March 2026). If we turn it on as a
habit, every campaign becomes measurable for true lift. **The data only starts building once we switch it
on — so the sooner the better.**

## What a holdout is (and why raw conversion lies to us)
"X% of people who got the message converted" mixes two things: people the message *moved*, and people who
**would have converted anyway**. Engaged users (the ones who open and click) are exactly the ones most
likely to trade regardless — so raw conversion **over-credits** the message. A holdout fixes this:

```mermaid
flowchart LR
  AUD["Target audience"] --> SPLIT{"Random split"}
  SPLIT -->|"~90% Treatment"| T["Receive the message"]
  SPLIT -->|"~10% Control / holdout"| C["Receive nothing"]
  T --> TR["Trade/deposit rate = 12%"]
  C --> CR["Trade/deposit rate = 9%"]
  TR --> LIFT["Incremental lift = 12% - 9% = 3pp<br/>(the part the message actually caused)"]
  CR --> LIFT
  classDef good fill:#e8f5e9,stroke:#2e7d32
  class LIFT good
```

Without the control arm, we'd have reported "12% — great!"; with it, the honest number is **3 percentage
points** of genuine causal lift. That 3pp is what justifies the spend.

## The cost (so we go in with eyes open)
- A holdout means a small % of users **intentionally don't get a message**. At 5–10% that's a tiny,
  short-term engagement/revenue cost — and it's the price of knowing whether the *other* 90% was worth it.
- It does **not** slow anything down or require dev work — it's a setting in the Canvas.

## What you should do — a 4-step rollout
1. **Educate (this doc).** Share this with the team building Canvases. Key message: holdout = how we *prove*
   our work, not overhead.
2. **Pilot now (low risk).** Turn on a **Control Group of ~10%** on **1–2 high-volume, recurring Canvases**
   (not one-off launches — recurring ones accrue data fastest). In Braze this is the Canvas **Control Group
   / Experiment Path** setting at the entry. Leave it running.
3. **Make it the default.** Once the pilot shows clean control-vs-treatment data flowing (we can confirm in
   the model within ~2 weeks), adopt a **standing 5–10% holdout on all always-on Canvases** as team policy.
4. **Read the result in the agent.** The holdout flag (`canvas_entry.in_control_group`) flows straight into
   the planned `agent_canvas_incrementality` mart — so once it's on, the agent can answer *"what was the
   incremental lift?"* with no further build.

## Recommended settings (starting point)
- **Holdout size:** 10% for the pilot (tighter, faster signal on big audiences); 5% once it's routine.
- **Where:** recurring/always-on Canvases first; skip tiny audiences (a 10% holdout of 200 users tells us
  nothing).
- **Leave it on:** lift is only measurable while the control exists — don't toggle it off after launch.

## What "done" looks like
The agent stops saying *"no holdout was configured for this message"* for our core programs, and starts
reporting **incremental** trades/deposits and revenue — the number that actually answers "was it worth it?"

## References
- Why it's blocked today: [[probes/12-holdout-control-existence]] (control used on ~3 canvases ever).
- Where the data lands: [[blueprint/02-agent-and-marts]] §B1.3 (`agent_canvas_incrementality`), §B3 dim 3.
- Braze docs: Canvas Control Groups / Experiment paths (dashboard setting; no API/build needed).
