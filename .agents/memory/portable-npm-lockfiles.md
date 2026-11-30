---
name: Portable npm lockfiles
description: Avoid retaining Replit-only package registry URLs when generating lockfiles for Railway.
---

Lockfiles shipped to Railway must not contain Replit-internal package registry URLs.

**Why:** The managed installer can record internal firewall URLs even with a public registry in a temporary project `.npmrc`. Regenerating beside existing `node_modules` can also reuse installed metadata and omit most resolved URLs and integrity hashes.

**How to apply:** For portable lockfile generation, use an isolated temporary project with the unchanged manifest and explicit public registry in lockfile-only mode. Validate generated tarball hosts and integrity metadata before bringing the generated lockfile into the project. Keep dependency installation subject to Replit's normal security checks; a blocked package is not permission to download it directly. Report a blocked clean install separately from a passing build against already-installed dependencies. Get approval before a major build-tool upgrade beyond the requested lockfile repair.
