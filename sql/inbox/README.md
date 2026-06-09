# SQL inbox (dropzone)

Drop raw `.sql` files here — exports of scheduled queries, dashboard queries, views, anything you
want me to look at. No naming rules in this folder; keep the original names.

When you point me at a file here, I'll:
1. Save it **verbatim** as a refactor note under `docs/investigation/refactor/NN-slug.md`
   (source, what it does, problems, proposed refactor, risks).
2. Run probes against BigQuery to validate its behavior and record them under
   `docs/investigation/probes/`.

This folder is a staging area, not the source of truth — the analysis lives in `docs/`.
