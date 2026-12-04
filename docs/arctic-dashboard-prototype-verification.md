# Arctic Glass Agent Dashboard prototype

Verified December 4, 2026. **Preview only; not published.**

This records the initial prototype. The current performance refinement and
controlled three-material comparison are documented in
[Arctic Glass rendering optimization](arctic-dashboard-speed-verification.md).

## Scope and recovery

The supplied Arctic Glass reference was applied to the existing Agent Dashboard as a local CSS material layer. The dashboard imports the stylesheet and opts its route shell into the skin; its component tree, query logic, KPI carousel, chart renderers, data, permissions and financial actions were not changed.

Recovery tag created before edits: `checkpoints/pre-arctic-dashboard-20261204T195356Z`.

- Deep navy ambient gradients; translucent layered panels.
- Metallic inset edge highlights and restrained teal lower reflections.
- Rounded search, toolbar, KPI, chart and work-queue surfaces.
- Improved foreground, caption and axis contrast.
- No new assets, dependencies, continuous animations, SVG effects or backend logic.
- Gradients simulate the frost. Optional 4px backdrop blur applies only while the desktop search input is focused; mobile disables it. Cards and charts have no backdrop blur, and large panels use inexpensive inset edge shadows rather than blurred outer shadows.
- The permanent toolbar is hosted outside the route subtree. Its local styling is enabled only while the dashboard marker exists; shared components and global stylesheets remain untouched.
- A named CSS layer gives the prototype's important paint rules priority over existing legacy-gray surface guards without modifying those guards.

## Verification

- Production build passed, including existing permanent-shell/navigation checks.
- TypeScript passed.
- Four regression tests cover route opt-in, every selector's scope, lightweight rendering rules, fallbacks and preserved dashboard integrations.
- Inspected real authenticated production-build screenshots at 1440×1000, the reference's 1024×694 size, and 390×844 mobile.
- All three chart container rectangles matched the original at all three viewports. KPI card sizes were preserved and the carousel still scrolls. Its moving card positions naturally differ between screenshots.
- No mobile document overflow, layout shifts during measured sweeps, or browser JavaScript exceptions were observed.
- After in-app navigation to Reports, the dashboard marker was absent and the toolbar/search computed paint exactly matched its original baseline, even with the dashboard stylesheet still loaded.
- No login or backend source was changed.

Raw screenshots and measurements: `generated-artifacts/arctic-dashboard/`.

## Rendering benchmark and remaining trade-off

Local production frontend with the existing development API, Chromium headless, 1440×1000, no CPU/network throttling. External HTTPS providers were blocked equally in both conditions; remote profile photos may appear unavailable in QA screenshots. No credentials or API response records were saved.

Captured the original dashboard before editing. For the final comparison, alternated the skin off/on in the **same loaded dashboard**, keeping browser, data and layout constant: three 3-second scroll sweeps per condition. This avoids mistaking initial query/chart loading for skin cost.

| Measure | Original material | Arctic Glass |
| --- | ---: | ---: |
| Median frame interval | 16.7ms | 16.7ms |
| Median run's 95th-percentile interval | 16.8ms | 33.3ms |
| Aggregate sampled frame rate | 59.5fps | 56.0fps |
| Observed layout shift | 0 | 0 |

**The prototype is not rendering-performance equivalent.** The final headless benchmark shows roughly 6% lower average sampled frame rate and more missed frames at the slow tail. Removing idle backdrop blur and large-panel outer blur reduced the cost, but did not eliminate it. These are local headless measurements, not live-production or physical-device GPU results.

The visual prototype is available for review with that trade-off disclosed. No claim is made that the wider production incident or performance work is resolved.
