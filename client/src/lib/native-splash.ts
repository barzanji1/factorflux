/**
 * Installed app only: keep the native splash up until the first real screen is
 * rendered. Loading states that precede it are marked in the DOM.
 */
export const SPLASH_WAIT_LIMIT_MS = 8000; // capacitor.config.ts holds a later native fallback.
const BOOT_PENDING = ".ff-startup-splash, [data-boot-pending]";

export function isFirstScreenReady(root: Pick<Element, "textContent" | "querySelector">): boolean {
  return !root.querySelector(BOOT_PENDING) && !!root.textContent?.trim();
}

export async function hideSplashWhenReady(root: Element): Promise<void> {
  await new Promise<void>(resolve => {
    const done = () => { observer.disconnect(); clearTimeout(limit); resolve(); };
    const observer = new MutationObserver(() => { if (isFirstScreenReady(root)) done(); });
    // Never trap someone on the splash: show the web loading state instead.
    const limit = setTimeout(done, SPLASH_WAIT_LIMIT_MS);
    observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
    if (isFirstScreenReady(root)) done();
  });
  // Let that screen paint. Android pauses frames behind its splash, hence the timer.
  await new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    setTimeout(resolve, 100);
  });
  // Time since the web view began loading; excludes native process launch.
  console.info(`[startup] first screen ready after ${Math.round(performance.now())} ms`);
  const { SplashScreen } = await import("@capacitor/splash-screen");
  await SplashScreen.hide();
}
