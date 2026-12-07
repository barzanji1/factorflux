export type EarlResponseBlock =
  | { type: "text"; content: string }
  | { type: "table"; headers: string[]; rows: string[][] };

export function archiveEarlMessages<T extends { confirmation?: unknown }>(messages: readonly T[]): Array<Omit<T, "confirmation"> & { confirmation: null }> {
  return messages.map(message => ({ ...message, confirmation: null }));
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
}

/** Recognize ordinary Markdown tables without HTML parsing or dropping unsupported text. */
export function earlResponseBlocks(content: string): EarlResponseBlock[] {
  const lines = content.split("\n"), blocks: EarlResponseBlock[] = [];
  let text: string[] = [];
  const flush = () => { if (text.length) blocks.push({ type: "text", content: text.join("\n") }); text = []; };
  for (let index = 0; index < lines.length; index++) {
    const header = cells(lines[index]), divider = cells(lines[index + 1] ?? "");
    if (!lines[index].includes("|") || header.length < 2 || header.length > 12 ||
        divider.length !== header.length || !divider.every(cell => /^:?-{3,}:?$/.test(cell))) {
      text.push(lines[index]); continue;
    }
    const rows: string[][] = [];
    let end = index + 2;
    while (end < lines.length && lines[end].includes("|") && cells(lines[end]).length === header.length) {
      rows.push(cells(lines[end])); end++;
    }
    flush(); blocks.push({ type: "table", headers: header, rows }); index = end - 1;
  }
  flush();
  return blocks;
}
