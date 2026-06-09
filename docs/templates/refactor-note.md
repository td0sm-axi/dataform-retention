# NN-slug — <existing query name>

- **Date:** YYYY-MM-DD
- **Source:** where this SQL comes from (scheduled query, view, dashboard, repo path, etc.)
- **Backed by probes:** [[probes/NN-slug]], …

## Existing SQL (verbatim)
```sql
-- paste the legacy SQL exactly as-is, unmodified
```

## What it does
Plain-language description of the logic and output.

## Problems
- Correctness / grain / duplication
- Cost / full scans / missing partition filters
- Readability / maintainability

## Proposed refactor
How it should be restructured (staging → core → mart), reused logic, definitions to align.

## Risks
What could break or change in downstream Power BI numbers; how to validate parity.
