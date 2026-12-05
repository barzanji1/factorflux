import { DEFAULT_ACCENT_THEME, isAccentTheme, type AccentTheme } from "@shared/accent-theme";

export type AccentState = { userId: string | null; accentTheme: AccentTheme; status: "idle" | "saving" | "saved" | "error"; error: string | null };
export const accentCacheKey = (id: string) => `factorflux:accent:${encodeURIComponent(id)}`;
let state: AccentState = { userId: null, accentTheme: DEFAULT_ACCENT_THEME, status: "idle", error: null };
let confirmed: AccentTheme = DEFAULT_ACCENT_THEME;
let generation = 0, sequence = 0, lastSynced = 0;
let desired: { theme: AccentTheme; sequence: number } | null = null;
let writing = false, syncing: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
function cached(id: string) {
  try { const value = localStorage.getItem(accentCacheKey(id)); return isAccentTheme(value) ? value : null; } catch { return null; }
}
function apply(theme: AccentTheme) {
  if (typeof document !== "undefined") document.documentElement.dataset.accentTheme = theme;
}
function remember(id: string, theme: AccentTheme) {
  try { localStorage.setItem(accentCacheKey(id), theme); } catch { /* Private mode still permits this tab's preference. */ }
}
function update(next: Partial<AccentState>) {
  state = { ...state, ...next }; apply(state.accentTheme); emit();
}
export const getAccentSnapshot = () => state;
export function subscribeAccent(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** Called synchronously with an already verified staff identity, before reveal. */
export function bindAccentUser(id: string, saved?: unknown) {
  if (state.userId === id && state.status === "saving") return;
  if (state.userId !== id) { ++generation; desired = null; sequence = 0; syncing = null; lastSynced = 0; }
  const theme = isAccentTheme(saved) ? saved : cached(id) || DEFAULT_ACCENT_THEME;
  confirmed = theme;
  if (isAccentTheme(saved)) { remember(id, theme); lastSynced = Date.now(); }
  update({ userId: id, accentTheme: theme, status: "idle", error: null });
}
export function clearAccentUser() {
  ++generation; desired = null; syncing = null; lastSynced = 0;
  confirmed = DEFAULT_ACCENT_THEME;
  // Keep identity-scoped preferences, never a shared last-user color.
  update({ userId: null, accentTheme: DEFAULT_ACCENT_THEME, status: "idle", error: null });
}
async function responseTheme(response: Response, userId: string): Promise<AccentTheme> {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || "Theme preferences could not be synchronized.");
  if (data?.userId !== userId || !isAccentTheme(data?.accentTheme)) throw new Error("The saved theme could not be verified. Refresh and try again.");
  return data.accentTheme;
}
async function drain() {
  if (writing) return;
  writing = true;
  try {
    while (desired && state.userId) {
      const work = desired; desired = null;
      const id = state.userId, version = generation;
      try {
        const response = await fetch("/api/user/accent-theme", { method: "PATCH", credentials: "include",
          headers: { "Content-Type": "application/json", "X-FactorFlux-Preference-User": id }, body: JSON.stringify({ accentTheme: work.theme }) });
        const saved = await responseTheme(response, id);
        if (version !== generation || id !== state.userId) continue;
        confirmed = saved; lastSynced = Date.now();
        if (work.sequence === sequence) { remember(id, saved); update({ accentTheme: saved, status: "saved", error: null }); }
      } catch (error) {
        if (version !== generation || id !== state.userId) continue;
        if (work.sequence === sequence) {
          remember(id, confirmed);
          update({ accentTheme: confirmed, status: "error", error: error instanceof Error ? error.message : "The theme could not be saved." });
        }
      }
    }
  } finally { writing = false; if (desired) void drain(); }
}
export function selectAccentTheme(theme: AccentTheme) {
  if (!state.userId || !isAccentTheme(theme)) return;
  desired = { theme, sequence: ++sequence };
  remember(state.userId, theme);
  update({ accentTheme: theme, status: "saving", error: null });
  void drain();
}
export async function refreshAccentTheme(force = false) {
  if (!state.userId || state.status === "saving" || (!force && Date.now() - lastSynced < 30000)) return;
  if (syncing) return syncing;
  const id = state.userId, version = generation, revision = sequence;
  const work = (async () => {
    try {
      const response = await fetch("/api/user/accent-theme", { credentials: "include", cache: "no-store" });
      const theme = await responseTheme(response, id);
      if (version !== generation || revision !== sequence || id !== state.userId || state.status === "saving") return;
      confirmed = theme; remember(id, theme); lastSynced = Date.now();
      update({ accentTheme: theme, status: "idle", error: null });
    } catch (error) {
      if (version === generation && revision === sequence && id === state.userId) update({ status: "error", error: error instanceof Error ? error.message : "Theme sync failed." });
    }
  })();
  syncing = work;
  await work;
  if (syncing === work) syncing = null;
}
export function syncAccentStorage(event: Pick<StorageEvent, "key" | "newValue">) {
  if (!state.userId || event.key !== accentCacheKey(state.userId) || !isAccentTheme(event.newValue) || state.status === "saving") return;
  ++sequence; // A slower foreground GET must not overwrite this newer tab event.
  confirmed = event.newValue;
  update({ accentTheme: event.newValue, status: "idle", error: null });
}
