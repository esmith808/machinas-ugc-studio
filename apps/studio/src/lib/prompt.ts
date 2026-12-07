/**
 * Text helpers for the prompt field: counting, and completing `@Image1`-style handles while
 * typing. Pure, so they run in `bun test` with no DOM.
 */

export interface PromptCount {
  chars: number;
  words: number;
  /** Characters past the limit; 0 when it fits. */
  over: number;
}

export function promptCount(text: string, max: number): PromptCount {
  const trimmed = text.trim();
  return { chars: text.length, words: trimmed ? trimmed.split(/\s+/).length : 0, over: Math.max(0, text.length - max) };
}

/**
 * The handle being typed at the caret: `@`, `@Im`, `@Audio`. Null when the caret is not in
 * one (an `@` inside a word, such as an email address, does not count).
 */
export function handleQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|[^\w@])@([A-Za-z]*\d?)$/.exec(before);
  if (!match) return null;
  return { start: before.length - match[2]!.length - 1, query: match[2]!.toLowerCase() };
}

/** The handles a query can still become: `im` → the `@Image…` ones. */
export function matchHandles<T extends { handle: string }>(handles: readonly T[], query: string): T[] {
  return handles.filter((h) => h.handle.slice(1).toLowerCase().startsWith(query));
}

/** Put `handle` where the typed fragment (or the caret) is, followed by one space. */
export function insertHandle(text: string, start: number, caret: number, handle: string): { text: string; caret: number } {
  const after = text.slice(caret);
  const gap = after.startsWith(" ") || after.startsWith("\n") || after === "" ? "" : " ";
  const lead = start > 0 && /\S/.test(text[start - 1]!) && start === caret ? " " : "";
  const next = `${text.slice(0, start)}${lead}${handle}${after === "" ? " " : gap}${after}`;
  return { text: next, caret: start + lead.length + handle.length + (after === "" || gap ? 1 : 0) };
}
