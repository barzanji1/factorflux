---
name: Production database backup
description: How to take and prove a restorable backup of the live Railway database from the workspace.
---
- Production runs PostgreSQL 18; the workspace's pg_dump is 16 and cannot dump it. Fetch a 18 client ad hoc with `nix build github:NixOS/nixpkgs/nixos-unstable#postgresql_18 --no-link --print-out-paths` (no replit.nix change).
- A backup counts only after restoring it into a disposable local 18 cluster and comparing every table's row count under one exported snapshot.
- Keep it encrypted and Git-ignored; it holds customer and financial data.
