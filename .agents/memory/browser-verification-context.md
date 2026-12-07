---
name: Browser verification context
description: Preview origins, pointer checks, browser isolation, and test-tool capability traps.
---

Verify the configured application port and the browser's secure context before diagnosing a blank signed-in page as an application regression.

**Why:** The default development hostname without the configured port reached an inspector rather than the application during browser checks. Direct plain HTTP on the development hostname then disabled secure-context APIs used by email composition, producing a false blank-page failure after legitimate login.

**How to apply:** Prefer the normal HTTPS Preview at its configured application port. For isolated direct-port browser checks, preserve the development Host header and emulate the secure origin in the test browser only. Keep authentication, application security, and deployment configuration unchanged. Do not treat a browser harness that has no secure context as evidence that the signed-in application is broken.

Node-based development API probes need the same hostname-to-loopback routing as the browser harness.

**Why:** The public development hostname did not reach the application port directly from a Node probe. Node 20 also requested all addresses from a custom DNS lookup; returning a single-address callback shape failed before the request reached the server.

**How to apply:** Preserve the development hostname and Host header while routing to the local application port. A custom lookup must respect its `all` option and return the matching address-list shape. Do not mistake transport failures for login or application errors.

Verify pointer targets only after scrolling has settled.

**Why:** Smooth scrolling can move controls between measuring their position and sending a pointer event. This produces missed clicks and empty fields even when the component works correctly.

**How to apply:** Use instantaneous scrolling or wait for stable bounds before pointer checks. Confirm the actual target before diagnosing a failed checkbox or input as an application bug.

Set the viewport explicitly after every new browser-debugging connection.

**Why:** A fresh connection can revert to a small default viewport despite an earlier connection setting desktop dimensions. This can clip popovers and invalidate screenshot comparisons without an application regression.

**How to apply:** Apply device metrics on each connection before measuring geometry, taking screenshots, or sending pointer events. Keep the cursor away from hover-expanding navigation while measuring a portaled menu.

Scope browser tests to the active dialog and the intended upload control.

**Why:** Nested dialogs leave background controls mounted. A generic checkbox selector can target the hold checkbox behind a preflight panel, and a generic PDF input selector can stage OCR intake files instead of required paperwork, clearing the prefill as designed.

**How to apply:** Identify the active dialog via its unique heading or close control, assert the pointer hit target, and select upload inputs by their labeled drop zone rather than MIME type alone.

Navigation checks must exercise a real pointer over the expanded sidebar and sample geometry across the route change, not only call a button's `.click()` and assert the destination.

**Why:** Programmatic navigation tests passed while missing a visible expanded-to-collapsed rail jump. They never exercised hover state during page remounts.

**How to apply:** Move the pointer into the rail, wait for expansion, click with pointer events, and check width and surface colors in successive animation frames. Also check keyboard activation, focus continuity, and normal collapse.

Wait for mutation completion and stable pointer hit targets between dialog actions, not merely for the affected row to disappear.

**Why:** Query invalidation can remove a row before an awaited mutation handler finishes; dialog focus restoration and scroll anchoring can also move the next button. Fast harness clicks otherwise miss controls or interact while a previous operation is still completing.

**How to apply:** Observe pending/disabled state, allow React to commit input updates, and verify stable bounds plus elementFromPoint before sending pointer events. Background actions must not clear a newly opened unrelated composer.

For a reduced-motion flip, `aria-hidden=false` and `inert=false` do not guarantee that the destination control is focusable yet.

**Why:** Browser checks found a focus call failing while the control's computed visibility was still hidden, despite the flipped class already being present. Normal animated flips masked the timing problem.

**How to apply:** Restore focus only once computed visibility/inert state permits it, with bounded frame retries and without stealing focus from another control. Test both animated and non-animated paths.

Browser-owned page transitions can retain the old painted snapshot while the DOM underneath already contains destination loading states.

**Why:** Animation-frame sampling pauses during part of the native update callback; raw DOM loading text alone is not evidence of a visible flash.

**How to apply:** Test actual delayed responses and the first revealed destination frame, distinguish held snapshots from visible loading frames, and preserve a bounded slow-request fallback.

**Browser-test cautions:** Back/forward changes the address before prepared content commits; wait for the destination's DOM marker as well as transition completion. Scroll every pointer target into view before hit-testing, including cards after history restoration.

**Why:** Missing or off-screen controls produced false failures while the application correctly retained the source page during preparation.

For direct CDP Enter activation, include the carriage-return `text` with `key`/`code`.

**Why:** A focused native button did not activate with the incomplete synthetic key event; adding the character reproduced normal keyboard activation.

Isolate Chromium's global configuration as well as its browser profile.

**Why:** A temporary `--user-data-dir` still allowed Chromium to update global
Crash Reports settings under the workspace's tracked `.config` directory.

**How to apply:** Set `XDG_CONFIG_HOME` to a throwaway directory for browser
checks, alongside the ephemeral profile. Do not treat generated browser settings
as intentional application changes.

Keep remote font `@import` rules out of lazy entry stylesheets.

**Why:** With third-party requests blocked, Chromium rejected Vite's CSS preload
and the entire login destination failed to open, even though the stylesheet was
present and importing the JavaScript directly succeeded. A font-provider outage
must not become an authentication outage.

**How to apply:** Reuse local/system fallbacks; load optional portal fonts through
a separate noncritical link. Token-bearing entry pages should request neither
third-party fonts nor telemetry. Include a provider-blocked production-build
browser check when changing entry CSS.

Treat documented browser-testing helpers as capabilities to verify, not guaranteed runtime availability.

**Why:** The documented testing subagent configuration was rejected as an unknown kind in this workspace.

**How to apply:** When that helper is unavailable, use an existing isolated Chromium harness for real pointer and keyboard checks. Keep app authentication intact, identify fictional API fixtures, and do not claim provider or physical-device coverage from emulation.

Include keyboard-to-pointer transitions when checking composite-menu focus.

**Why:** Moving the pointer does not necessarily reset keyboard input modality. Roving focus can make a menu container match `:focus-visible` while crossing item gaps, although a fresh mouse-only session looks stable.

**How to apply:** Open the menu with the keyboard, then repeatedly move the pointer across items, header space, and separators. Sample the outer outline and geometry while separately verifying that keyboard-focused items retain visible focus.
