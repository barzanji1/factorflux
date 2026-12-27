---
name: Production deploy trigger
description: What deploys the live Railway app and which custom domain it actually serves.
---
- Railway deploys the GitHub main branch automatically, so pushing or merging to main is a production deploy.
- factorflux.io is served by Railway and is the installed app's API origin. factorflux.co is attached to the Railway service too, but its DNS answers from Replit hosting.
- **How to apply:** treat a push to main as needing deploy approval, and check production has any new numbered migration first.
