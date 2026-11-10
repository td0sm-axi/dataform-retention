// Message classification seed: Braze campaign/canvas -> type / category / family.
// Consumed by definitions/intermediate/dim_message_classification.sqlx.
// Design: docs/research/draft/08-monthly-report-automation.md, "Campaign performance". Evidence: probe 32.
//
// WHY: the monthly report ranks campaigns by converters per 1k delivered. Transactional and operational
// messages (deposit confirmations, margin calls, maintenance) are triggered BY the conversion event or
// have no conversion goal, so they must not compete with marketing sends (probe 32: 80-125 converters
// per 100 delivered for deposit-succeeded confirmations).
//
// type      : marketing | journey | transactional | operational | test | unclassified
//             Only `marketing` is ranked. `journey` gets its own table. The others are excluded and
//             listed in the appendix.
// category  : aligned with the Operational section's request categories where possible.
// family    : the series a send rolls up to in the ranking (one row per family).
//
// MATCHING: rules run on the *normalised* name (lower-case; leading YYYYMMDD date and BOM stripped;
// runs of spaces/underscores/hyphens collapsed to "_"). First match wins, so ORDER MATTERS: specific
// before generic. Patterns are RE2 (BigQuery) and must also be valid JS regex: no lookarounds.
// `review: true` marks a rule whose call is a judgement the Retention team should confirm.

const RULES = [
  // ---- test / internal -------------------------------------------------------------------
  { id: "test", re: "(^|_)test(_|$)|signal_desk_test|^copy_of_copy|^new_(canvas|campaign)_", type: "test", category: "Test", family: "Test & draft sends" },
  // ---- operational: no conversion goal; sent because something changed -------------------
  { id: "maintenance", re: "maintenance|downtime|truncation", type: "operational", category: "Maintenance", family: "Scheduled maintenance" },
  { id: "service_notice", re: "interuption|interruption|temporarily_unavailable|payments?_disabled|payments?_down|paysafe_down|deposit_issue|payment_methods|line_no_longer_available|url_update|product_?schedule|markets_reopen", type: "operational", category: "Maintenance", family: "Service & trading-schedule notices", review: true },
  { id: "volatility_notice", re: "volatility", type: "operational", category: "Notification", family: "Volatility & risk notices", review: true },
  { id: "app_update", re: "update_app|updateyourapp|upgrade_app", type: "operational", category: "Notification", family: "App update notices" },
  { id: "security", re: "passwords|protect_your_account|(^|_)mfa(_|$)", type: "operational", category: "Notification", family: "Security notices" },
  { id: "regulatory", re: "law_revision|migration_email|hedged_position_plan|legal_documents|client_agreement|compliance_email|leverage_change|increasedleverage|apology|funding_history", type: "operational", category: "Notification", family: "Regulatory & policy notices", review: true },
  // ---- transactional: triggered by a user action / account event -------------------------
  { id: "trading_notif", re: "marginwarning|margin_warning|marginnotification|autocloseout|auto_closeout|statementgenerated|contract_note", type: "transactional", category: "Notification", family: "Trading account notifications" },
  { id: "deposit_notif", re: "deposit_(succeeded|failed|rejected)|depositreceived", type: "transactional", category: "Accounts", family: "Deposit status notifications" },
  { id: "withdrawal_notif", re: "withdrawal_(succeeded|succeed|failed|rejected|approved|account_created)", type: "transactional", category: "Accounts", family: "Withdrawal notifications" },
  { id: "payout_notif", re: "payout_(approv|blocked|unblocked)|payment_account_(requested|verified|approved)|promocode_appl", type: "transactional", category: "Accounts", family: "Payout & payment-account notifications" },
  { id: "dynamic_attr", re: "dynamic_attributes", type: "transactional", category: "Accounts", family: "Other dynamic-attribute notifications" },
  { id: "account_notif", re: "customer_created|application_?(accepted|manually|rejected|approved|submitted|successful)|accountactivated|shortform_complete|successful_id_verification|id_verification_successful|live_account_requested|account_frozen|eligible_for_as_account", type: "transactional", category: "Accounts", family: "Account lifecycle notifications" },
  // ---- journeys: always-on, entry-triggered marketing ------------------------------------
  { id: "j_nondepositors", re: "nondepositors", type: "journey", category: "Journey", family: "Non-depositors journey" },
  { id: "j_onboarding", re: "onboarding|ob_?lite|welcometoaxi|welcomeemail|id_verification_reminder|liveaccountreminder|deposit_?reminder|verifyprofilereminder", type: "journey", category: "Journey", family: "Onboarding journey" },
  { id: "j_axiselect_nudge", re: "nudge_journey", type: "journey", category: "Journey", family: "Axi Select nudge journey" },
  { id: "j_birthday", re: "birthday", type: "journey", category: "Journey", family: "Birthday greetings" },
  { id: "j_other", re: "journey", type: "journey", category: "Journey", family: "Other journeys", review: true },
  // ---- marketing: newsletters & market content -------------------------------------------
  { id: "nl_axiselect", re: "axiselect_newsletter|axi_select_newsletter", type: "marketing", category: "Newsletter", family: "Axi Select newsletter" },
  { id: "nl_weekly", re: "newsletter", type: "marketing", category: "Newsletter", family: "Weekly newsletter" },
  { id: "wmm_dormant", re: "weekly_market_movers.*(dormant|non_opener|no_first_trade)", type: "marketing", category: "Newsletter", family: "Weekly Market Movers (dormant/non-opener)" },
  { id: "wmm", re: "weekly_market_movers", type: "marketing", category: "Newsletter", family: "Weekly Market Movers" },
  { id: "autochartist", re: "autochartist", type: "marketing", category: "Campaigns", family: "OneZero Autochartist" },
  { id: "spreads", re: "spread", type: "marketing", category: "Campaigns", family: "Spread reductions" },
  { id: "earnings", re: "earning|earnins|(^|_)q[1-4]_|goog_&_msft|morgan_stanley|wells_fargo|bank_of_america|american_express|nike_fedex|_watch(_|$)|_slips", type: "marketing", category: "Campaigns", family: "Earnings alerts" },
  { id: "econ_calendar", re: "rates?_decision|fed_decision|interest_rate|(^|_)(us_|uk_|eu_|china_|canada_)?(core_)?(cpi|ppi|pce|gdp|hicp)(_|$)|eurozone_gdp|german_gdp|japan_gdp|pmi|payrolls|nonfrm|(^|_)nfp(_|$)|jobless|job_claims|jobs_data|unemployment|employment_(change|situation)|jolts|retail_sales|home_sales|durable_good|trade_balance|consumer_confidence|sentiment|(^|_)zew|fomc|boe_meeting|jackson_hole|warsh|powell|philly_fed|producer_price|beige_book|industrial_prod|economic_calendar|note_auction|japan_services", type: "marketing", category: "Campaigns", family: "Economic calendar alerts" },
  { id: "market_alerts", re: "btc|bitcoin|crypto_(volumes|ath|weekly_movers|push)|cryptohaving|halving|gold_(high|ath)|silver|flash_crash|markets?_crash|market_moves|trump_putin|whatsin|oil|tensions|rattle_markets|on_debut", type: "marketing", category: "Campaigns", family: "Market alerts & breaking news", review: true },
  // ---- marketing: events -----------------------------------------------------------------
  { id: "web_axiselect", re: "axiselect_webinar|axi_select_webinar", type: "marketing", category: "Webinars", family: "Axi Select webinars" },
  { id: "web_latam", re: "latam.*webinar|webinar.*latam", type: "marketing", category: "Webinars", family: "LATAM webinars" },
  { id: "web_me", re: "(^|_)me_webinar", type: "marketing", category: "Webinars", family: "MENA webinars" },
  { id: "events", re: "webinar|seminar|expo|event_invite", type: "marketing", category: "Webinars", family: "Other webinars & events" },
  // ---- marketing: reactivation, promotions, launches -------------------------------------
  { id: "whatyoumissed", re: "whatyoumissed|what_you_missed", type: "marketing", category: "Campaigns", family: "What You Missed (dormant/churned)" },
  { id: "reactivation", re: "dormant|churned", type: "marketing", category: "Campaigns", family: "Other reactivation campaigns" },
  { id: "survey", re: "survey|feedback", type: "marketing", category: "Campaigns", family: "Surveys" },
  { id: "seasonal", re: "ramadan|chinese_new_year|season_greetings|christmas|diwali", type: "marketing", category: "Campaigns", family: "Seasonal campaigns" },
  { id: "channel_optin", re: "whatsapp|pushnotificationenabled", type: "marketing", category: "Campaigns", family: "Channel opt-in campaigns" },
  { id: "axiselect_promo", re: "axiselect|axi_select|(^|_)as_14|custom_preference_payout", type: "marketing", category: "Campaigns", family: "Axi Select promotions" },
  { id: "promo", re: "promo|bonus|cashback|profit_share|competition|referral|rewards|top_traded", type: "marketing", category: "Campaigns", family: "Promotions" },
  { id: "launch", re: "launch|ipo|announcement|redesign|axi_mcp|perps|perpetual|cryptoswaps|crypto_payments|crypto_en$|google_pay|apple_pay|golive|new_dashboard|update_charts|more_than_campaign", type: "marketing", category: "Campaigns", family: "Product launches & announcements" },
];

// Manual overrides by Braze message_id (campaign_id or canvas_id). These win over RULES.
// Add an entry when the team disagrees with a rule's call for one specific message.
// Example:
//   "62080e0d-a13e-4278-8abc-dae18c6b7095": { type: "journey", category: "Journey", family: "Non-depositors journey", note: "why" },
const OVERRIDES = {};

const TYPES = ["marketing", "journey", "transactional", "operational", "test", "unclassified"];

// SQL expression: the normalised name used for matching (see MATCHING above).
function normName(nameExpr) {
  return `REGEXP_REPLACE(REGEXP_REPLACE(LOWER(REPLACE(IFNULL(${nameExpr}, ''), '\\uFEFF', '')), r'^\\s*\\d{6,8}\\s*[-_ ]*\\s*', ''), r'[\\s_-]+', '_')`;
}

const q = s => `'${String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

// SQL CASE returning the id of the first matching rule (rule order preserved), or NULL.
function ruleIdCase(normExpr) {
  const whens = RULES.map(r => `WHEN REGEXP_CONTAINS(${normExpr}, r'${r.re}') THEN ${q(r.id)}`);
  return `CASE\n      ${whens.join("\n      ")}\n    END`;
}

// The rule table as an UNNEST-able ARRAY<STRUCT>: rule_id, rule_order, type, category, family, needs_review.
function rulesArray() {
  return `[\n    ${RULES.map((r, i) =>
    `STRUCT(${q(r.id)} AS rule_id, ${i + 1} AS rule_order, ${q(r.type)} AS type, ${q(r.category)} AS category, ${q(r.family)} AS family, ${r.review ? "TRUE" : "FALSE"} AS needs_review)`
  ).join(",\n    ")}\n  ]`;
}

// The overrides as an UNNEST-able ARRAY<STRUCT>. Typed empty array when there are none.
function overridesArray() {
  const rows = Object.entries(OVERRIDES).map(([id, o]) =>
    `STRUCT(${q(id)} AS message_id, ${q(o.type)} AS type, ${q(o.category)} AS category, ${q(o.family)} AS family, ${q(o.note || "")} AS note)`);
  return rows.length
    ? `[\n    ${rows.join(",\n    ")}\n  ]`
    : `ARRAY<STRUCT<message_id STRING, type STRING, category STRING, family STRING, note STRING>>[]`;
}

module.exports = { RULES, OVERRIDES, TYPES, normName, ruleIdCase, rulesArray, overridesArray };
