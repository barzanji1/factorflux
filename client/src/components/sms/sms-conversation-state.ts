export function mergeSmsHistory<T extends { id: string; created_at: string }>(pages: Record<number, T[]>): T[] {
  const byId = new Map<string, T>();
  // Older pages can overlap a refreshed page one. Freshest-page records win.
  Object.keys(pages).map(Number).sort((a, b) => b - a)
    .forEach(page => pages[page].forEach(item => byId.set(item.id, item)));
  return [...byId.values()].sort((a, b) =>
    (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || a.id.localeCompare(b.id));
}

export function applySmsHistoryPage<T extends { id: string; created_at: string }>(pages: Record<number, T[]>, page: number, items: T[], total: number): Record<number, T[]> {
  if (total === 0) return {};
  const updates = new Map(items.map(item => [item.id, item]));
  const next = Object.fromEntries(Object.entries(pages).map(([key, rows]) =>
    [key, rows.map(row => updates.get(row.id) ?? row)])) as Record<number, T[]>;
  // Offset boundaries move when new replies arrive. Retain already loaded
  // immutable records and apply the newest observed status across all pages.
  next[page] = mergeSmsHistory({ 1: items, 2: next[page] ?? [] });
  return next;
}
