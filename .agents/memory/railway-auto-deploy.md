---
name: Production deploy trigger
description: factorflux.io on Railway is the only authoritative production; how it deploys.
---
The user declared factorflux.io on Railway the sole authoritative production environment.

- Pushing or merging to GitHub main deploys it, so a push is a production deploy (even docs-only).
- Leave factorflux.co and Replit Publish out of release checklists. It still reads the same database; do not change DNS or decommission it without approval.
- All validation, account links, API calls and iOS testing target factorflux.io.
- The Replit "production" database tool does not show live data.

## Feature development isolation
- No push to GitHub main, production deploy, database migration or App Store submission without the user's approval.
- Develop on a feature branch. Do not publish on Replit: the published app runs against the live Railway database.
- iOS release work is paused until the user resumes it; open items are in docs/ios-release-backlog.md.
- **Why:** more features are coming before TestFlight, and the current production release must stay unchanged.
- **How to apply:** reuse existing infrastructure and components, keep UI consistent, avoid architectural changes.
