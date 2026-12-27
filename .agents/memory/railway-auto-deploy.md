---
name: Production deploy trigger
description: Two live deployments share the Railway database; how each one is updated and where account links point.
---
- Railway deploys the GitHub main branch automatically, so pushing or merging to main is a production deploy. It serves factorflux.io, the installed app's API origin.
- factorflux.co is the Replit published app (its Railway domain entry is unused by DNS). It updates only on Publish and reads the same Railway database.
- Invitation and password links point to factorflux.co.
- **How to apply:** a server release means both deployments from the same commit; treat each as needing approval, and apply any new numbered migration to Railway first. The Replit "production" database tool does not show live data.
