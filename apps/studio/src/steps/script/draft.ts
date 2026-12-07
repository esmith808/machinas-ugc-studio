/**
 * The Script step's draft: what the operator is editing, apart from the saved project.
 * Pure, so the rules (what changed, what to send, when an outside edit collides) run in
 * `bun test` with no DOM.
 */
import type { Brief, Project, ProjectPatch, ScriptClip } from "../../lib/contract.ts";

export interface ClipDraft {
  /** Stable for the life of the row on screen: a saved clip's id, or a made-up key for a new one. */
  key: string;
  /** Null until the server has given a new clip its id. */
  id: string | null;
  title: string;
  line: string;
  caption: string;
  visual: string;
  duration_s: number;
  /** Takes already made for this clip: a clip with takes cannot be removed. */
  takes: number;
}

export interface ScriptDraft {
  brief: Brief;
  clips: ClipDraft[];
}

export const DEFAULT_CLIP_S = 10;
export const CLIP_S = { min: 1, max: 60 } as const;
export const TARGET_S = { min: 3, max: 600 } as const;
export const PACE = { min: 1, max: 6 } as const;

export function toDraft(project: Pick<Project, "brief" | "sequences">): ScriptDraft {
  return {
    brief: { ...project.brief },
    clips: project.sequences.map((s) => ({ key: s.id, id: s.id, title: s.title ?? "", line: s.line, caption: s.caption ?? "", visual: s.visual, duration_s: s.duration_s, takes: s.takes.length })),
  };
}

const wireClip = (c: ClipDraft): ScriptClip => ({ ...(c.id ? { id: c.id } : {}), title: c.title.trim(), line: c.line, caption: c.caption.trim() || null, visual: c.visual, duration_s: c.duration_s });

/** What the script says, as one comparable string: two drafts with the same key save the same thing. */
export function draftKey(draft: ScriptDraft): string {
  return JSON.stringify([draft.brief, draft.clips.map(wireClip)]);
}

export function isDirty(base: ScriptDraft, draft: ScriptDraft): boolean {
  return draftKey(base) !== draftKey(draft);
}

/** What to send to save `draft` over `base`: only the brief fields that changed, and the clips if any did. */
export function toPatch(base: ScriptDraft, draft: ScriptDraft, ifUpdatedAt?: string): ProjectPatch | null {
  const brief: Partial<Brief> = {};
  for (const key of Object.keys(draft.brief) as Array<keyof Brief>) {
    if (draft.brief[key] !== base.brief[key]) (brief as Record<string, unknown>)[key] = draft.brief[key];
  }
  const clips = draft.clips.map(wireClip);
  const clipsChanged = JSON.stringify(clips) !== JSON.stringify(base.clips.map(wireClip));
  if (!Object.keys(brief).length && !clipsChanged) return null;
  return { ...(Object.keys(brief).length ? { brief } : {}), ...(clipsChanged ? { clips } : {}), ...(ifUpdatedAt ? { if_updated_at: ifUpdatedAt } : {}) };
}

/**
 * After a save: rows the operator kept typing in stay as typed, and the rows that were new
 * when the save was sent take the ids the server gave them (the server keeps the order sent).
 */
export function adoptIds(current: ScriptDraft, sent: ScriptDraft, saved: ScriptDraft): ScriptDraft {
  const idOf = new Map<string, string>();
  sent.clips.forEach((clip, i) => {
    const id = saved.clips[i]?.id;
    if (id) idOf.set(clip.key, id);
  });
  return { ...current, clips: current.clips.map((clip) => (clip.id === null && idOf.has(clip.key) ? { ...clip, id: idOf.get(clip.key)! } : clip)) };
}

let made = 0;

/** A new, empty clip after row `after` (or at the end). */
export function addClip(clips: readonly ClipDraft[], after = clips.length - 1): ClipDraft[] {
  const clip: ClipDraft = { key: `new-${Date.now().toString(36)}-${++made}`, id: null, title: "", line: "", caption: "", visual: "", duration_s: DEFAULT_CLIP_S, takes: 0 };
  return [...clips.slice(0, after + 1), clip, ...clips.slice(after + 1)];
}

export function moveClip(clips: readonly ClipDraft[], from: number, to: number): ClipDraft[] {
  if (to < 0 || to >= clips.length || from === to) return [...clips];
  const next = [...clips];
  const [clip] = next.splice(from, 1);
  next.splice(to, 0, clip!);
  return next;
}

/** A clip with takes stays: they were paid for. */
export function removeClip(clips: readonly ClipDraft[], index: number): ClipDraft[] {
  return clips[index]?.takes ? [...clips] : clips.filter((_, i) => i !== index);
}

/** A typed number brought inside its range; the previous value when it is not a number. */
export function clampNumber(raw: string, range: { min: number; max: number }, previous: number, step = 1): number {
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n)) return previous;
  const stepped = Math.round(n / step) * step;
  return Math.round(Math.min(range.max, Math.max(range.min, stepped)) * 100) / 100;
}
