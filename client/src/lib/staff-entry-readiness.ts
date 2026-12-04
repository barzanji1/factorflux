import { useSyncExternalStore } from "react";

/** Session-local presentation gate, never an authorization decision. */
export function createStaffEntryGate() {
  let ready = true, generation = 0;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    read: () => ready,
    token: () => generation,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    begin() { ++generation; ready = false; notify(); return generation; },
    finish(token = generation) {
      if (token !== generation || ready) return;
      ready = true; notify();
    },
    reset() { ++generation; ready = true; notify(); },
  };
}

export const staffEntryGate = createStaffEntryGate();
export function useStaffEntryReady() {
  return useSyncExternalStore(staffEntryGate.subscribe, staffEntryGate.read, () => true);
}
