---
name: Earl intelligence evolution boundaries
description: Unified Earl boundaries, sensitive conversation history, and future private inference scope.
---

Earl is the existing Claude-powered unified intelligence interface. Extend and reuse it; do not replace it, create another assistant, or duplicate AI infrastructure.

**Why:** The user explicitly set this product direction in the FactorFlux Agentic UI & Intelligence Evolution brief.

**How to apply:** Treat domain-specific capabilities as extensions of Earl. Preserve existing functionality and require explicit implementation approval after the requested architecture assessment.

The user expects future access to an NVIDIA DGX Spark with 128GB unified memory. Hybrid Claude/local inference belongs in the architectural roadmap, not immediate implementation; Claude should remain available for complex reasoning.

**Why:** The user described future private computing infrastructure and explicitly prohibited implementing local inference yet.

**How to apply:** Do not assume hardware is connected, deployed, or benchmarked. Plan provider-neutral routing, secure connectivity, sensitive-data isolation, fallback, and measured workload suitability.

Preserve all existing Earl capabilities, including confirmation-gated writes and communications. Read-only restrictions apply to newly introduced agentic capabilities during their initial phase, not existing functionality. Models must never receive unrestricted database access or directly execute financial transactions.

**Why:** The user explicitly clarified the distinction when approving the architecture audit and required financial safety, existing authorization, deterministic validation, complete audit trails, and human approval for consequential actions.

**How to apply:** Extend existing infrastructure before introducing new components. Distinguish future read-only features from existing approved-action behavior without silently disabling or broadening current functionality. Keep inference off rendering/navigation paths, add no background polling, and preserve normal operations when AI is unavailable.

Keep Earl's visit-only history explicitly labeled. Do not use browser storage for financial transcripts or approval tokens as a substitute for an authorized history service.

**Why:** The UI modernization found no existing conversation-history API. An in-memory history was chosen to avoid silently adding sensitive client-side persistence or a new backend subsystem to a presentation request.

**How to apply:** True persistent history needs server-side ownership, retention, and access controls. Archived conversations must never restore executable approval tokens; consequential actions need a fresh authorized confirmation.
