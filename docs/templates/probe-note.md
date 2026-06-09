# NN-slug — <probe title>

- **Date:** YYYY-MM-DD
- **Target:** `project.dataset.table` (e.g. `owox-bi-439508.payv2.<table>`)
- **Bytes / cost:** <from --dry_run, e.g. 1.2 GB>

## Question / hypothesis
What we're trying to find out or confirm.

## SQL
```sql
-- run with: bq query --use_legacy_sql=false --dry_run '<this>'  (check bytes first)
SELECT ...
FROM `owox-bi-439508.dataset.table`
WHERE _PARTITIONDATE >= '...'   -- prefer partition filters / LIMIT to keep it cheap
LIMIT 100;
```

## Result summary
What came back (counts, ranges, distinct keys, nulls, anomalies).

## Conclusion
The answer to the question, stated plainly.

## Follow-ups
- …
