---
name: Navigation release parity
description: Compare the served frontend version before attempting another loading or theme workaround.
---

Compare fresh published HTML and its referenced staff bundle with the workspace
production build when navigation regressions cannot be reproduced locally.

**Why:** Live HTML can correctly use `no-cache` while still selecting an older
published application that retains retired navigation overlays and page-owned
chrome. A workspace fix does not change that already-published bundle.

**How to apply:** Verify the production URL through deployment metadata, compare
public asset identities and implementation markers, and distinguish local
compiled verification from actual production-session measurements. Public
frontend assets can be replayed with development APIs for a safe comparison;
never describe that replay as production-data or production-latency testing.
Honor a no-deploy instruction and report the release gap explicitly.
