/**
 * Handles: `@Image1`, `@Image2`, `@Audio1` → a local file → the link a model is sent.
 *
 *   resolveHandles(projectDir, wires, vidlab) → [{ handle, file, url }]
 *
 * Nobody pastes a path. The UI moves asset ids; `clipWiring()` (shared with the SPA, in
 * `apps/studio/src/lib/wiring.ts`) turns a clip's ids into wires; this module proves each
 * wire's file sits inside its project and gets its upload link. The link comes from VidLab's
 * upload cache (a file is sent once per content, and again after a week), so resolving the
 * same hero for six clips is one upload.
 */
import { existsSync } from "node:fs";
import type { Wire } from "../../../apps/studio/src/lib/wiring.ts";
import { assertInsideDir } from "../studio-media.ts";
import type { VidlabClient } from "./providers/vidlab.ts";

export type { Wire } from "../../../apps/studio/src/lib/wiring.ts";
export { clipWiring, wiringProblems } from "../../../apps/studio/src/lib/wiring.ts";

export interface ResolvedHandle {
  handle: string;
  kind: "image" | "audio";
  /** Absolute path of the local file. */
  file: string;
  /** The link sent to the model. */
  url: string;
  /** False when the link came from the upload cache. */
  uploaded: boolean;
}

/** A handle that cannot be sent: no hero locked, no voice yet, or the file is gone. */
export class HandleError extends Error {
  constructor(
    readonly handle: string,
    message: string,
  ) {
    super(message);
  }
}

/** The absolute path a wire names, proven to be inside the project and on disk. */
export function handleFile(projectDir: string, wire: Pick<Wire, "handle" | "file" | "problem" | "label">): string {
  if (wire.problem || !wire.file) throw new HandleError(wire.handle, `${wire.handle}: ${wire.problem ?? `${wire.label} has no file`}`);
  let abs: string;
  try {
    abs = assertInsideDir(projectDir, wire.file);
  } catch {
    throw new HandleError(wire.handle, `${wire.handle}: ${wire.file} is outside the project`);
  }
  if (!existsSync(abs)) throw new HandleError(wire.handle, `${wire.handle}: ${wire.file} is missing on disk`);
  return abs;
}

/** One wire → its file and its upload link. */
export async function resolveHandle(projectDir: string, wire: Wire, vidlab: Pick<VidlabClient, "upload">, options: { signal?: AbortSignal } = {}): Promise<ResolvedHandle> {
  const file = handleFile(projectDir, wire);
  const upload = await vidlab.upload(file, options);
  return { handle: wire.handle, kind: wire.kind, file, url: upload.url, uploaded: !upload.cached };
}

/** Every wire of a clip, in `@Image` order then `@Audio`. Fails on the first handle that cannot be sent. */
export async function resolveHandles(projectDir: string, wires: readonly Wire[], vidlab: Pick<VidlabClient, "upload">, options: { signal?: AbortSignal } = {}): Promise<ResolvedHandle[]> {
  // Check them all first, so a missing voice is reported before a hero is uploaded for nothing.
  for (const wire of wires) handleFile(projectDir, wire);
  return Promise.all(wires.map((wire) => resolveHandle(projectDir, wire, vidlab, options)));
}

/**
 * The same, from the upload cache alone: no request is made. Null when any wire's file has
 * not been uploaded yet (a quote then prices the request without its files, which VidLab
 * allows: files do not change a price).
 */
export async function peekHandles(projectDir: string, wires: readonly Wire[], vidlab: Pick<VidlabClient, "uploaded">): Promise<ResolvedHandle[] | null> {
  const out: ResolvedHandle[] = [];
  for (const wire of wires) {
    const file = handleFile(projectDir, wire);
    const hit = await vidlab.uploaded(file);
    if (!hit) return null;
    out.push({ handle: wire.handle, kind: wire.kind, file, url: hit.url, uploaded: false });
  }
  return out;
}

/** The links of one kind, in handle order: what goes into `images` or `audios`. */
export function linksOf(resolved: readonly ResolvedHandle[], kind: "image" | "audio"): string[] {
  return resolved.filter((r) => r.kind === kind).map((r) => r.url);
}
