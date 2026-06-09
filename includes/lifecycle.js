// Locked lifecycle thresholds — blueprint 01-overview.md §B4 (days since last trade).
// churnDays is a tunable build var (workflow_settings.yaml; probe 06 supports 90); the sub-ladder is fixed.
const NTC_DAYS = 7;          // within 7d of FIRST trade
const ACTIVE_MAX = 7;        // last trade <= 7d
const DORMANT_7_MAX = 14;    // 8-14d
const DORMANT_14_MAX = 30;   // 15-30d
const DORMANT_30_MAX = 90;   // 31-churnDays (default 90)  -> beyond = Churned
const REACTIVATION_GAP_MIN = 8;   // a trade after an >=8d gap is a reactivation (carry depth)
const FUNDED_WINDOW_DAYS = 30;    // deposit within last 30d => funded; at_risk_funded = Churned + funded

// Dormancy depth label from an inter-trade gap (days). Mirrors legacy reactivation depth.
function depthFromGap(gapExpr) {
  return `CASE
      WHEN ${gapExpr} BETWEEN 8 AND 14 THEN '7'
      WHEN ${gapExpr} BETWEEN 15 AND 30 THEN '14'
      WHEN ${gapExpr} BETWEEN 31 AND 90 THEN '30'
      WHEN ${gapExpr} > 90 THEN '90'
    END`;
}

module.exports = {
  NTC_DAYS, ACTIVE_MAX, DORMANT_7_MAX, DORMANT_14_MAX, DORMANT_30_MAX,
  REACTIVATION_GAP_MIN, FUNDED_WINDOW_DAYS, depthFromGap,
};
