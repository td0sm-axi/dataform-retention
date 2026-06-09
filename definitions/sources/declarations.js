// Source declarations — the documented input layer (lineage + governance).
// Two kinds:
//   * Non-sharded tables are declared and consumed via ref() in stg.
//   * Date-sharded families (Braze Currents, CRM_Data event/snapshot tables) are declared here by
//     base name for documentation; stg_* reads them through a wildcard `<family>_*` with a pinned
//     _TABLE_SUFFIX floor (see includes/src.js + CLAUDE.md cost rules). Wildcards are not ref()-able,
//     hence the split. Evidence: probes 01-09.

// --- non-sharded (ref-able) ---
declare({ database: "owox-bi-439508", schema: "payv2",                 name: "deposit_succeeded" });        // probe 04
declare({ database: "owox-bi-439508", schema: "user_attribution_model", name: "mart_attribution__user" });   // probe 09
// Braze design-time canvas dictionary, harvested from /canvas/details (probe 13) by
// scripts/harvest_braze_canvas_dictionary.mjs and bq-loaded. Re-run that script to refresh.
declare({ database: "owox-bi-439508", schema: "retention_model",        name: "braze_canvas_dictionary_raw" });

// --- date-sharded families (documented; read via wildcard in stg) ---
// Trading / deposits / revenue / NTC (CRM_Data) — probes 02,03
declare({ database: "owox-bi-439508", schema: "CRM_Data",            name: "active_users_v2" });
declare({ database: "owox-bi-439508", schema: "CRM_Data",            name: "revenue_v2" });
declare({ database: "owox-bi-439508", schema: "CRM_Data",            name: "events_ntc_v2" });
// Braze Currents messaging (braze_currents_data) — probes 01,07,08,12
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "email_send" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "email_delivery" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "email_open" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "email_click" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "email_bounce" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "email_unsubscribe" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "push_notification_send" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "push_notification_open" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "push_notification_bounce" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "in_app_message_impression" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "in_app_message_click" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "canvas_entry" });
declare({ database: "owox-bi-439508", schema: "braze_currents_data", name: "canvas_step_progression" });
