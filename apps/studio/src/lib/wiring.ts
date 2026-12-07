/**
 * Handles, not paths: what `@Image1`, `@Image2` and `@Audio1` mean for one clip.
 *
 * Pure and dependency-free, like `contract.ts`: the SPA draws the wiring chips from it and
 * the server resolves the same wires to files and upload URLs (`src/lib/studio/handles.ts`),
 * so the chip the operator sees is exactly what the video model is sent.
 */
import type { Asset, AssetKind, AssetVersion, CatalogModel, Project, Sequence } from "./contract.ts";

/** The image model takes a text prompt of at most this many characters. */
export const MAX_PROMPT_CHARS = 2000;

/** Most image handles one clip carries. */
export const MAX_IMAGE_REFS = 4;

/** Most video models one clip is generated on at once (a bake-off). */
export const MAX_BAKEOFF_MODELS = 4;

/** Where a clip's voice reference is written when the Clip 1 winner is locked. */
export const VOICE_REF_FILE = "takes/voice-ref.wav";

export interface Wire {
  /** `@Image1`, `@Image2`, … or `@Audio1`. */
  handle: string;
  kind: "image" | "audio";
  /** The asset behind an image handle; null for the voice. */
  asset_id: string | null;
  /** What the chip says: the asset id, or `voice-ref`. */
  label: string;
  /** What the handle is to the model: "the creator", "the product" … */
  role: string;
  /** Project-relative file the handle resolves to; null while there is a `problem`. */
  file: string | null;
  /** The hero version an image handle points at. */
  version: number | null;
  /** Why this handle cannot be sent yet, in words the operator can act on. */
  problem: string | null;
}

const ROLE: Record<AssetKind, string> = {
  character: "the creator",
  product: "the product",
  environment: "the setting",
  prop: "a prop",
  keyframe: "the scene",
};

/** The file a locked asset stands for: its hero version. Null until a hero is locked. */
export function heroFile(asset: Pick<Asset, "hero_version" | "versions">): { version: number; file: string } | null {
  if (asset.hero_version === null) return null;
  const hero = asset.versions.find((v) => v.version === asset.hero_version);
  return hero?.file ? { version: hero.version, file: hero.file } : null;
}

/** Asset ids this clip is generated from, in `@Image` order: v2 `image_refs`, else v1 `asset_refs`. */
export function wiredImages(seq: Pick<Sequence, "image_refs" | "asset_refs">): string[] {
  return (seq.image_refs.length ? seq.image_refs : seq.asset_refs).slice(0, MAX_IMAGE_REFS);
}

/** The handles one clip carries, in the order the model numbers them. */
export function clipWiring(project: Pick<Project, "assets" | "voice">, seq: Pick<Sequence, "image_refs" | "asset_refs" | "audio_ref">): Wire[] {
  const wires: Wire[] = wiredImages(seq).map((id, i) => {
    const handle = `@Image${i + 1}`;
    const asset = project.assets.find((a) => a.id === id);
    if (!asset) return { handle, kind: "image", asset_id: id, label: id, role: "an image", file: null, version: null, problem: `${id} is not one of this project's images` };
    const hero = heroFile(asset);
    return {
      handle,
      kind: "image",
      asset_id: id,
      label: id,
      role: ROLE[asset.kind],
      file: hero?.file ?? null,
      version: hero?.version ?? null,
      problem: hero ? null : `${id} has no locked hero yet`,
    };
  });
  if (seq.audio_ref === "voice") {
    const file = project.voice.ref_file;
    wires.push({
      handle: "@Audio1",
      kind: "audio",
      asset_id: null,
      label: "voice-ref",
      role: "the voice",
      file,
      version: null,
      problem: file ? null : "No voice reference yet: lock the Clip 1 winner first",
    });
  }
  return wires;
}

export function wiringProblems(wires: readonly Wire[]): string[] {
  return wires.flatMap((w) => (w.problem ? [w.problem] : []));
}

/** Every `@Image<n>` / `@Audio<n>` handle written in a prompt, in order, once each. */
export function handlesIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/@(?:Image|Audio)[1-9]\b/g)) if (!found.includes(match[0])) found.push(match[0]);
  return found;
}

/** Handles a prompt names that the clip does not carry: the model would see a dangling name. */
export function danglingHandles(text: string, wires: readonly Wire[]): string[] {
  const known = new Set(wires.map((w) => w.handle));
  return handlesIn(text).filter((h) => !known.has(h));
}

/**
 * The text a video model is sent for one clip: what happens, what each handle is, and the
 * line to say word for word. A handle the operator already wrote into the visual is theirs
 * to describe, so it is not explained twice.
 */
export function buildClipPrompt(seq: Pick<Sequence, "line" | "visual">, wires: readonly Wire[]): string {
  const visual = seq.visual.trim();
  const written = new Set(handlesIn(visual));
  const usable = wires.filter((w) => !w.problem);
  const images = usable.filter((w) => w.kind === "image" && !written.has(w.handle)).map((w) => `${w.handle} is ${w.role}`);
  const voice = usable.find((w) => w.kind === "audio" && !written.has(w.handle));
  const parts: string[] = [];
  if (visual) parts.push(visual);
  if (images.length) parts.push(`${images.join(". ")}. Keep every face, product and label exactly as in the reference images.`);
  if (voice) parts.push(`Speak in the same voice as ${voice.handle}.`);
  const line = seq.line.trim();
  if (line) parts.push(`Spoken line, said to camera word for word: "${line.replace(/"/g, "'")}"`);
  return parts.join("\n\n");
}

/**
 * The reference images an image generation carries by default: a scene (keyframe) is made
 * from the locked character and product heroes, so the same person holds the same product.
 * Characters and products are made from words alone.
 */
export function sceneRefs(project: Pick<Project, "assets">, asset: Pick<Asset, "id" | "kind">): string[] {
  if (asset.kind !== "keyframe" && asset.kind !== "environment") return [];
  return project.assets
    .filter((a) => a.id !== asset.id && (a.kind === "character" || a.kind === "product") && heroFile(a) !== null)
    .map((a) => a.id)
    .slice(0, MAX_IMAGE_REFS);
}

/** `assets/creator-v3.png` → `assets/creator-v3.thumb.jpg`: the light copy grids load. */
export function thumbOf(file: string | null | undefined): string | null {
  if (!file) return null;
  const dot = file.lastIndexOf(".");
  return dot > 0 ? `${file.slice(0, dot)}.thumb.jpg` : null;
}

/** The first free `c<n>` id for a new clip. */
export function nextClipId(taken: Iterable<string>): string {
  const ids = new Set(taken);
  for (let n = ids.size + 1; ; n++) if (!ids.has(`c${n}`)) return `c${n}`;
}

/** Is this clip the one whose winner sets the voice for the rest? */
export function isVoiceSource(project: Pick<Project, "sequences">, seqId: string): boolean {
  return project.sequences[0]?.id === seqId;
}

// ---------------------------------------------------------------------------
// Models: what a clip or an image costs, read from the live catalogue
// ---------------------------------------------------------------------------

/** The resolution Studio asks for when a model offers it: the proven price/quality point. */
export const PREFERRED_RESOLUTION = "720p";

/** The resolution to ask a model for: 720p when it offers it, else its cheapest listed one. */
export function pickResolution(model: Pick<CatalogModel, "params" | "prices">): string | undefined {
  const values = (model.params.resolution?.values ?? []).filter((v): v is string => typeof v === "string");
  if (!values.length) return undefined;
  if (values.includes(PREFERRED_RESOLUTION)) return PREFERRED_RESOLUTION;
  const priced = values.filter((v) => typeof model.prices[v] === "number");
  return priced.length ? priced.reduce((best, v) => (model.prices[v]! < model.prices[best]! ? v : best)) : values[0];
}

const cents = (usd: number) => Math.round(usd * 100) / 100;

/**
 * The listed price of one clip on a model: its per-second price at the resolution Studio asks
 * for, times the seconds the model will make (a length outside its range is brought inside).
 * Null when the catalogue does not say. The button's own price is always VidLab's quote.
 */
export function clipPriceUsd(model: Pick<CatalogModel, "params" | "prices" | "unit">, durationS: number): number | null {
  const rate = model.prices[pickResolution(model) ?? "*"] ?? model.prices["*"];
  if (typeof rate !== "number") return null;
  if (model.unit !== "per_second") return cents(rate);
  const range = model.params.duration;
  let seconds = range?.integer ? Math.round(durationS) : durationS;
  if (range && range.min !== null) seconds = Math.max(range.min, seconds);
  if (range && range.max !== null) seconds = Math.min(range.max, seconds);
  return seconds > 0 ? cents(rate * seconds) : null;
}

/** The listed price of one image on a model. */
export function imagePriceUsd(model: Pick<CatalogModel, "prices">): number | null {
  const flat = model.prices["*"];
  if (typeof flat === "number") return flat;
  const listed = Object.values(model.prices);
  return listed.length ? Math.min(...listed) : null;
}

// ---------------------------------------------------------------------------
// Images: versions and how a hero came to be
// ---------------------------------------------------------------------------

/** The fixes both finished productions actually needed, one click each. */
export const QUICK_FIXES = ["Remove ghost hand", "Fix grip and fingers", "Empty the hands", "Clean background", "Fix text on product"] as const;

/** How many variations one Generate makes. */
export const VARIATIONS = 4;

/** The chain of versions that led to `version`, oldest first: v3 → (fix) v5 → (fix) v6. */
export function lineageOf(asset: Pick<Asset, "versions">, version: number | null): AssetVersion[] {
  const chain: AssetVersion[] = [];
  const seen = new Set<number>();
  let at = version === null ? undefined : asset.versions.find((v) => v.version === version);
  while (at && !seen.has(at.version)) {
    seen.add(at.version);
    chain.unshift(at);
    const parent = at.parent;
    at = parent === null ? undefined : asset.versions.find((v) => v.version === parent);
  }
  return chain;
}

/** The newest batch of versions: the ones made together, to compare in one row. */
export function latestBatch(asset: Pick<Asset, "versions">, size = VARIATIONS): AssetVersion[] {
  return asset.versions.slice(-size);
}

// ---------------------------------------------------------------------------
// Clips: where each one stands
// ---------------------------------------------------------------------------

export type ClipState = "won" | "pick" | "generating" | "failed" | "empty";

/** Where a clip stands: a winner is locked, takes wait for a pick, takes are being made, or nothing yet. */
export function clipState(seq: Pick<Sequence, "takes">): ClipState {
  if (seq.takes.some((t) => t.picked)) return "won";
  if (seq.takes.some((t) => t.status === "queued" || t.status === "running")) return "generating";
  if (seq.takes.some((t) => t.status === "completed")) return "pick";
  return seq.takes.length ? "failed" : "empty";
}

/** The next clip that needs the operator, after `fromId`, wrapping round. Null when every clip has a winner. */
export function nextClipToDecide(sequences: ReadonlyArray<Pick<Sequence, "id" | "takes">>, fromId: string): string | null {
  const at = sequences.findIndex((s) => s.id === fromId);
  const order = [...sequences.slice(at + 1), ...sequences.slice(0, Math.max(0, at))];
  return order.find((s) => clipState(s) !== "won")?.id ?? null;
}

/**
 * Why the rest of the script cannot be generated in one go yet, or null when it can:
 * the first clip's winner sets the voice every other clip speaks in.
 */
export function batchBlocker(project: Pick<Project, "sequences" | "voice">): string | null {
  const first = project.sequences[0];
  if (!first) return "Write the script first";
  if (!first.takes.some((t) => t.picked)) return `Lock the winner of ${first.id} first: its voice is @Audio1 for every other clip`;
  if (!project.voice.ref_file) return "The voice reference is still being extracted";
  return null;
}
