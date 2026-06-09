// Source-reference helpers. Date-sharded Braze/CRM families are read via wildcard with a pinned
// _TABLE_SUFFIX floor (CLAUDE.md cost rule + blueprint B5). Single project, so it is centralised here.
const PROJECT = "owox-bi-439508";

// Backticked wildcard FQN for a date-sharded source family, e.g. wildcard("CRM_Data","active_users_v2").
function wildcard(dataset, family) {
  return "`" + PROJECT + "." + dataset + "." + family + "_*`";
}

// Backticked FQN for a non-sharded source table.
function table(dataset, name) {
  return "`" + PROJECT + "." + dataset + "." + name + "`";
}

module.exports = { PROJECT, wildcard, table };
