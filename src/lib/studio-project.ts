import {
  appendFileSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  closeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, extname, join, resolve } from "node:path";
import { PROJECT_ROOT } from "./env.ts";

/**
 * project.json schema. v2 is additive over v1: every v1 field keeps its meaning, and v1
 * files are upgraded in memory on every read (`upgradeProject`) and on disk at the next
 * `mutateProject()`. Nothing outside this module needs to know which version is on disk.
 */
export const STUDIO_SCHEMA_VERSION = 2 as const;

export const STUDIO_FORMATS = ["ugc-ads", "fiction-showcase"] as const;
export type StudioFormat = (typeof STUDIO_FORMATS)[number];

export const STUDIO_ASPECT_RATIOS = ["9:16", "16:9", "1:1", "21:9"] as const;
export type StudioAspectRatio = (typeof STUDIO_ASPECT_RATIOS)[number];

export const STUDIO_PHASES = [
  "brief",
  "refs",
  "prep",
  "assets_locked",
  "generating",
  "qa",
  "assembled",
  "done",
] as const;
export type StudioPhase = (typeof STUDIO_PHASES)[number];

export const STUDIO_ASSET_KINDS = [
  "character",
  "product",
  "environment",
  "prop",
  "keyframe",
] as const;
export type StudioAssetKind = (typeof STUDIO_ASSET_KINDS)[number];

export const STUDIO_TAKE_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "nsfw",
  "canceled",
] as const;
export type StudioTakeStatus = (typeof STUDIO_TAKE_STATUSES)[number];

export const STUDIO_BOARDS = ["character", "aesthetic", "structure"] as const;
export type StudioBoard = (typeof STUDIO_BOARDS)[number];

export const STUDIO_REFERENCE_KINDS = ["video", "image"] as const;
export type StudioReferenceKind = (typeof STUDIO_REFERENCE_KINDS)[number];

export const STUDIO_PLATFORMS = ["pinterest", "tiktok", "ig", "gethookd"] as const;
export type StudioPlatform = (typeof STUDIO_PLATFORMS)[number];

export const STUDIO_PROVIDERS = ["vidlab", "higgsfield", "kie"] as const;
export type StudioProvider = (typeof STUDIO_PROVIDERS)[number];

export const STUDIO_CAPTION_PRESETS = ["tiktok-native", "tiktok-highlight"] as const;
export type StudioCaptionPreset = (typeof STUDIO_CAPTION_PRESETS)[number];

/** The six pipeline steps of Studio v2, in order. */
export const STUDIO_STEPS = ["research", "script", "images", "clips", "audio", "montage"] as const;
export type StudioStepId = (typeof STUDIO_STEPS)[number];

export const STUDIO_STEP_STATES = ["empty", "in_progress", "done", "stale"] as const;
export type StudioStepState = (typeof STUDIO_STEP_STATES)[number];

export interface StudioStepStatus {
  state: StudioStepState;
  /** One short human line: what is there, or what the step is waiting for. */
  detail: string;
}
export type StudioSteps = Record<StudioStepId, StudioStepStatus>;

export const DEFAULT_PROJECTS_DIR = resolve(PROJECT_ROOT, "projects");

export interface StudioBrief {
  goal: string;
  audience: string;
  hook: string;
  duration_target_s: number;
  /** v2 */
  product: string;
  vibe: string;
  angle: string;
  /** Planned speaking pace, words per second. */
  pace_wps: number;
}

export interface StudioReference {
  id: string;
  source: string;
  file: string;
  proxy_file: string | null;
  duration_s: number | null;
  note: string | null;
  teardown_file: string | null;
  picked: boolean;
  added_at: string;
  /** v2 */
  kind: StudioReferenceKind;
  board: StudioBoard;
  /** Research-library handle, `platform:nativeId`. */
  item_id: string | null;
  platform: StudioPlatform | null;
  source_url: string | null;
}

export interface StudioAssetVersion {
  version: number;
  file: string;
  job_id: string | null;
  model: string | null;
  prompt: string | null;
  params?: Record<string, unknown>;
  created_at: string;
  /** v2 */
  op: "generate" | "edit";
  /** The version an edit was made from. */
  parent: number | null;
  /** The edit sentence ("Remove ghost hand"). */
  instruction: string | null;
  price_usd: number | null;
}

export interface StudioAsset {
  id: string;
  kind: StudioAssetKind;
  description?: string;
  prompt: string;
  model: string | null;
  versions: StudioAssetVersion[];
  approved: boolean;
  rejected: boolean;
  note: string | null;
  /** v2: the locked version. Invariant kept by the store: locked ⇔ approved. */
  hero_version: number | null;
  /** v2: reference ids that seeded the prompt. */
  seed_refs: string[];
}

export interface StudioBeat {
  at_s: number;
  duration_s: number;
  camera: string;
  action: string;
  dialogue?: string;
  sound?: string;
}

export interface StudioTake {
  take_id: string;
  model: string;
  job_id: string | null;
  prompt: string;
  params?: Record<string, unknown>;
  file: string | null;
  proxy_file: string | null;
  status: StudioTakeStatus;
  duration_s: number | null;
  fps: number | null;
  has_audio: boolean | null;
  credits: number | null;
  qa_score: number | null;
  qa_notes: string | null;
  picked: boolean;
  in_s: number | null;
  out_s: number | null;
  note: string | null;
  created_at: string;
  /** v2 */
  provider: StudioProvider;
  price_usd: number | null;
}

export interface StudioSequence {
  id: string;
  title?: string;
  duration_s: number;
  beats: StudioBeat[];
  asset_refs: string[];
  start_image?: string | null;
  end_image?: string | null;
  locked_model?: string | null;
  takes: StudioTake[];
  /** v2: the spoken words, sent to the video model. */
  line: string;
  /** v2: on-screen text when it differs from the line ("$8.50"). */
  caption: string | null;
  /** v2: action and camera. */
  visual: string;
  /** v2: asset ids in @Image order. */
  image_refs: string[];
  /** v2: @Audio1. */
  audio_ref: "voice" | null;
  /** Video models ticked for this clip's next generation; more than one is a bake-off. */
  models?: string[];
}

export interface StudioVoice {
  ref_file: string | null;
  /** take_id the voice reference was extracted from. */
  from_take: string | null;
  sts: {
    enabled: boolean;
    voice_id: string | null;
    voice_name: string | null;
    model: string;
    stability: number;
    similarity: number;
    style: number;
  };
}

export interface StudioMusicTrack {
  id: string;
  file: string;
  model: string | null;
  prompt: string | null;
  price_usd: number | null;
  picked: boolean;
}

export interface StudioMusic {
  tracks: StudioMusicTrack[];
  bgm_lufs: number;
  duck: boolean;
}

/** A point on the final timeline: absolute, or relative to a clip edge or a spoken word. */
export interface StudioOverlayAnchor {
  at: "abs" | "clip_start" | "clip_end" | "word_start" | "word_end";
  /** Sequence id, for every anchor except `abs`. */
  clip: string | null;
  /** The spoken word, for `word_*` anchors. */
  word: string | null;
  /** Which occurrence of the word inside the clip (0 = first). */
  nth: number;
  /** Seconds added to the anchor; for `abs` this is the time itself. */
  offset_s: number;
}

export interface StudioOverlayEvent {
  kind: string;
  start: StudioOverlayAnchor;
  end: StudioOverlayAnchor;
  marks?: Record<string, StudioOverlayAnchor>;
  /** Copy for the card's named text slots (the shared cards template). */
  slots?: Record<string, string>;
  /** Where the card sits, in pixels from the top of the frame. */
  top?: number;
}

/**
 * Caption chunks set by hand for one clip: each line is one caption, shown as written.
 * They hold only while the clip's caption text is still `from`.
 */
export interface StudioCaptionChunks {
  from: string;
  lines: string[];
}

export interface StudioEdit {
  engine: "1";
  voice_lufs: number;
  final_lufs: number;
  final_tp: number;
  captions: {
    preset: StudioCaptionPreset;
    max_words: number;
    max_chars: number;
    font_px: number;
    y_px: number;
    /** Words drawn with the emphasis pill (`tiktok-highlight` only). */
    emphasis: string[];
    /** Hand-set chunks by clip id. Absent for a clip the engine chunks itself. */
    chunks?: Record<string, StudioCaptionChunks>;
  };
  overlay: { enabled: boolean; file: string; events: StudioOverlayEvent[] };
  /** `hashEditInputs()` of the project when the final was last built. */
  built_from: string | null;
}

export interface StudioFinal {
  raw_file: string | null;
  upscaled_file: string | null;
  upscale_job_id: string | null;
  breakdown_file: string | null;
  duration_s: number | null;
  approved: boolean;
  assembled_at: string | null;
}

export interface StudioProject {
  schemaVersion: typeof STUDIO_SCHEMA_VERSION;
  slug: string;
  dirName: string;
  title: string;
  format: StudioFormat;
  aspect_ratio: StudioAspectRatio;
  created_at: string;
  updated_at: string;
  locked_video_model?: string | null;
  brief: StudioBrief;
  references: StudioReference[];
  assets: StudioAsset[];
  sequences: StudioSequence[];
  final: StudioFinal;
  /** v2 */
  voice: StudioVoice;
  music: StudioMusic;
  edit: StudioEdit;
}

export interface StudioEvent {
  ts: string;
  type: string;
  actor?: string;
  detail?: Record<string, unknown>;
}

export interface CreateStudioProjectOptions {
  slug: string;
  format: StudioFormat;
  aspectRatio?: StudioAspectRatio;
  title?: string;
  date?: string;
  brief?: Partial<StudioBrief>;
  projectsDir?: string;
}

export interface CreateStudioProjectResult {
  projectDir: string;
  projectJsonPath: string;
  project: StudioProject;
  phase: StudioPhase;
}

export interface MutateProjectOptions {
  projectsDir?: string;
  lockTimeoutMs?: number;
  staleLockMs?: number;
  event?:
    | (Omit<StudioEvent, "ts"> & { ts?: string })
    | ((project: StudioProject) => (Omit<StudioEvent, "ts"> & { ts?: string }) | null | undefined);
}

export interface MutateProjectResult<T> {
  projectDir: string;
  project: StudioProject;
  phase: StudioPhase;
  result: T;
}

export function isStudioFormat(value: string): value is StudioFormat {
  return (STUDIO_FORMATS as readonly string[]).includes(value);
}

export function isStudioAspectRatio(value: string): value is StudioAspectRatio {
  return (STUDIO_ASPECT_RATIOS as readonly string[]).includes(value);
}

export function isStudioAssetKind(value: string): value is StudioAssetKind {
  return (STUDIO_ASSET_KINDS as readonly string[]).includes(value);
}

export function getProjectsRoot(override?: string): string {
  if (override && override.trim()) {
    return resolve(override);
  }
  const envDir = process.env.AI_VIDEOS_PROJECTS_DIR?.trim();
  if (envDir) {
    return resolve(envDir);
  }
  return DEFAULT_PROJECTS_DIR;
}

export function defaultAspectForFormat(format: StudioFormat): StudioAspectRatio {
  return format === "ugc-ads" ? "9:16" : "16:9";
}

function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Defaults, upgrade on read, validation
// ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]);

export const DEFAULT_PACE_WPS = 3;
export const DEFAULT_OVERLAY_FILE = "edit/overlay/overlay.html";

/** The proven Speech-to-Speech settings both finished productions converged on. */
export function defaultVoice(): StudioVoice {
  return {
    ref_file: null,
    from_take: null,
    sts: {
      enabled: false,
      voice_id: null,
      voice_name: null,
      model: "eleven_multilingual_sts_v2",
      stability: 0.48,
      similarity: 0.8,
      style: 0.18,
    },
  };
}

export function defaultMusic(): StudioMusic {
  return { tracks: [], bgm_lufs: -22, duck: true };
}

export function defaultEdit(): StudioEdit {
  return {
    engine: "1",
    voice_lufs: -14,
    final_lufs: -14,
    final_tp: -2,
    captions: { preset: "tiktok-native", max_words: 4, max_chars: 24, font_px: 62, y_px: 1410, emphasis: [] },
    overlay: { enabled: false, file: DEFAULT_OVERLAY_FILE, events: [] },
    built_from: null,
  };
}

type Loose = Record<string, unknown>;

function isRecord(value: unknown): value is Loose {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Fill `target[key]` only when it is absent, so explicit nulls and edits survive. */
function fill(target: Loose, key: string, value: () => unknown): void {
  if (target[key] === undefined) target[key] = value();
}

/** Recursively fill missing keys of `target` from a freshly built default object. */
function fillDeep(target: Loose, defaults: Loose): void {
  for (const [key, def] of Object.entries(defaults)) {
    const cur = target[key];
    if (cur === undefined) target[key] = def;
    else if (isRecord(cur) && isRecord(def)) fillDeep(cur, def);
  }
}

/** Which platform a source URL belongs to, when it is one we know. */
export function platformOfUrl(url: string | null | undefined): StudioPlatform | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "app.gethookd.ai") return "gethookd";
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "tiktok";
  if (host === "instagram.com" || host.endsWith(".instagram.com")) return "ig";
  if (host === "pin.it" || host === "pinterest.com" || /(^|\.)pinterest\.[a-z.]+$/.test(host)) return "pinterest";
  return null;
}

function upgradeReference(ref: Loose): void {
  const source = typeof ref.source === "string" ? ref.source : "";
  const file = typeof ref.file === "string" ? ref.file : "";
  const isUrl = /^https?:\/\//i.test(source);
  fill(ref, "kind", () => (IMAGE_EXTENSIONS.has(extname(file).toLowerCase()) ? "image" : "video"));
  fill(ref, "board", () => (ref.kind === "image" ? "aesthetic" : "structure"));
  fill(ref, "item_id", () => null);
  fill(ref, "source_url", () => (isUrl ? source : null));
  fill(ref, "platform", () => platformOfUrl(typeof ref.source_url === "string" ? ref.source_url : null));
}

function upgradeAsset(asset: Loose): void {
  const versions = Array.isArray(asset.versions) ? (asset.versions as Loose[]) : [];
  for (const version of versions) {
    if (!isRecord(version)) continue;
    fill(version, "op", () => "generate");
    fill(version, "parent", () => null);
    fill(version, "instruction", () => null);
    fill(version, "price_usd", () => null);
  }
  fill(asset, "seed_refs", () => []);

  // `approved` is the master switch every writer already sets (CLI, v1 UI, Lock Hero);
  // the hero follows it, defaulting to the newest version.
  const numbers = versions.map((v) => v.version).filter((n): n is number => typeof n === "number");
  const latest = numbers.length ? Math.max(...numbers) : null;
  if (asset.approved === true) {
    const hero = asset.hero_version;
    asset.hero_version = typeof hero === "number" && numbers.includes(hero) ? hero : latest;
  } else {
    asset.hero_version = null;
  }
}

function upgradeSequence(seq: Loose): void {
  const beats = Array.isArray(seq.beats) ? (seq.beats as Loose[]) : [];
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  fill(seq, "line", () => beats.map((b) => text(b.dialogue)).filter(Boolean).join(" "));
  fill(seq, "caption", () => null);
  fill(seq, "visual", () =>
    beats
      .map((b) => [text(b.camera), text(b.action)].filter(Boolean).join(" — "))
      .filter(Boolean)
      .join("\n"),
  );
  fill(seq, "image_refs", () => (Array.isArray(seq.asset_refs) ? [...(seq.asset_refs as unknown[])] : []));
  fill(seq, "audio_ref", () => null);
  for (const take of Array.isArray(seq.takes) ? (seq.takes as Loose[]) : []) {
    if (!isRecord(take)) continue;
    // Every take written before v2 came from the Higgsfield path (`os studio gen`).
    fill(take, "provider", () => "higgsfield");
    fill(take, "price_usd", () => null);
  }
}

function assertBaseShape(p: Loose): void {
  if (typeof p.slug !== "string" || !p.slug.trim()) {
    throw new Error("Invalid project.json: missing slug");
  }
  if (typeof p.dirName !== "string" || !p.dirName.trim()) {
    throw new Error("Invalid project.json: missing dirName");
  }
  if (typeof p.title !== "string" || !p.title.trim()) {
    throw new Error("Invalid project.json: missing title");
  }
  if (typeof p.format !== "string" || !isStudioFormat(p.format)) {
    throw new Error(`Invalid project.json: invalid format "${String(p.format)}"`);
  }
  if (typeof p.aspect_ratio !== "string" || !isStudioAspectRatio(p.aspect_ratio)) {
    throw new Error(`Invalid project.json: invalid aspect_ratio "${String(p.aspect_ratio)}"`);
  }
  if (!Array.isArray(p.references)) {
    throw new Error("Invalid project.json: references must be an array");
  }
  if (!Array.isArray(p.assets)) {
    throw new Error("Invalid project.json: assets must be an array");
  }
  if (!Array.isArray(p.sequences)) {
    throw new Error("Invalid project.json: sequences must be an array");
  }
  if (!p.final || typeof p.final !== "object") {
    throw new Error("Invalid project.json: final must be an object");
  }
}

/**
 * Bring a parsed project.json (v1 or v2) to the current schema, in place, and return it.
 *
 * Idempotent. Only fills what is absent, so it is also run after every mutation: a legacy
 * writer that pushes a v1-shaped asset, take or reference still produces a valid v2 file.
 */
export function upgradeProject(raw: unknown): StudioProject {
  if (!isRecord(raw)) {
    throw new Error("Invalid project.json: expected an object");
  }
  if (raw.schemaVersion !== 1 && raw.schemaVersion !== STUDIO_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported project schemaVersion: ${String(raw.schemaVersion)} (expected 1 or ${STUDIO_SCHEMA_VERSION})`,
    );
  }
  assertBaseShape(raw);

  raw.schemaVersion = STUDIO_SCHEMA_VERSION;
  if (!isRecord(raw.brief)) raw.brief = {};
  fillDeep(raw.brief as Loose, {
    goal: "",
    audience: "",
    hook: "",
    duration_target_s: raw.format === "ugc-ads" ? 30 : 45,
    product: "",
    vibe: "",
    angle: "",
    pace_wps: DEFAULT_PACE_WPS,
  });
  for (const ref of raw.references as unknown[]) if (isRecord(ref)) upgradeReference(ref);
  for (const asset of raw.assets as unknown[]) if (isRecord(asset)) upgradeAsset(asset);
  for (const seq of raw.sequences as unknown[]) if (isRecord(seq)) upgradeSequence(seq);

  for (const [key, defaults] of [
    ["voice", defaultVoice()],
    ["music", defaultMusic()],
    ["edit", defaultEdit()],
  ] as const) {
    if (!isRecord(raw[key])) raw[key] = defaults;
    else fillDeep(raw[key] as Loose, defaults as unknown as Loose);
  }

  validateProject(raw);
  return raw;
}

function assertOneOf(value: unknown, allowed: readonly string[], where: string): void {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new Error(`Invalid project.json: ${where} must be one of ${allowed.join(", ")} (got ${JSON.stringify(value)})`);
  }
}

/** Assert a value is a complete, current-schema project. Use `upgradeProject` for raw input. */
export function validateProject(project: unknown): asserts project is StudioProject {
  if (!isRecord(project)) {
    throw new Error("Invalid project.json: expected an object");
  }
  const p = project;
  if (p.schemaVersion !== STUDIO_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported project schemaVersion: ${String(p.schemaVersion)} (expected ${STUDIO_SCHEMA_VERSION})`,
    );
  }
  assertBaseShape(p);
  for (const key of ["brief", "voice", "music", "edit"] as const) {
    if (!isRecord(p[key])) throw new Error(`Invalid project.json: ${key} must be an object`);
  }
  for (const ref of p.references as Loose[]) {
    const where = `reference "${String(ref?.id)}"`;
    assertOneOf(ref?.kind, STUDIO_REFERENCE_KINDS, `${where} kind`);
    assertOneOf(ref?.board, STUDIO_BOARDS, `${where} board`);
    if (ref.platform !== null) assertOneOf(ref.platform, STUDIO_PLATFORMS, `${where} platform`);
  }
  for (const seq of p.sequences as Loose[]) {
    const where = `sequence "${String(seq?.id)}"`;
    if (typeof seq?.line !== "string") throw new Error(`Invalid project.json: ${where} line must be a string`);
    if (!Array.isArray(seq.image_refs)) throw new Error(`Invalid project.json: ${where} image_refs must be an array`);
    if (seq.audio_ref !== null && seq.audio_ref !== "voice") {
      throw new Error(`Invalid project.json: ${where} audio_ref must be "voice" or null`);
    }
    for (const take of (Array.isArray(seq.takes) ? seq.takes : []) as Loose[]) {
      assertOneOf(take?.provider, STUDIO_PROVIDERS, `take "${String(take?.take_id)}" provider`);
    }
  }
  const music = p.music as Loose;
  if (!Array.isArray(music.tracks)) throw new Error("Invalid project.json: music.tracks must be an array");
  const edit = p.edit as Loose;
  if (!isRecord(edit.captions) || !isRecord(edit.overlay)) {
    throw new Error("Invalid project.json: edit.captions and edit.overlay must be objects");
  }
  assertOneOf(edit.captions.preset, STUDIO_CAPTION_PRESETS, "edit.captions.preset");
  if (!Array.isArray(edit.overlay.events)) throw new Error("Invalid project.json: edit.overlay.events must be an array");
}

/**
 * Derive the current project phase dynamically from project contents.
 * Never persisted as a stale enum in project.json.
 */
export function deriveProjectPhase(project: StudioProject): StudioPhase {
  const hasFinalFile = Boolean(project.final.raw_file || project.final.upscaled_file);
  if (hasFinalFile && project.final.approved) {
    return "done";
  }
  if (hasFinalFile) {
    return "assembled";
  }

  const allTakes = project.sequences.flatMap((seq) => seq.takes);
  if (allTakes.length > 0) {
    const hasInFlight = allTakes.some(
      (take) => take.status === "queued" || take.status === "running",
    );
    return hasInFlight ? "generating" : "qa";
  }

  if (project.assets.length > 0 && project.assets.every((asset) => asset.approved)) {
    return "assets_locked";
  }

  if (project.assets.length > 0 || project.sequences.length > 0) {
    return "prep";
  }

  if (project.references.length > 0) {
    return "refs";
  }

  return "brief";
}

// ---------------------------------------------------------------------------
// Derived step states (never stored)
// ---------------------------------------------------------------------------

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Fingerprint of everything the montage reads from project.json: the winners and their
 * trims, the caption text, the voice conversion, the picked music and the edit settings.
 * Stored in `edit.built_from` at build time; a different value later means the cut is stale.
 * Key order never matters, so a hand-edited project.json hashes the same.
 */
export function hashEditInputs(project: StudioProject): string {
  const track = project.music.tracks.find((t) => t.picked) ?? null;
  const { built_from: _builtFrom, ...edit } = project.edit;
  const inputs = {
    clips: project.sequences.map((seq) => {
      const winner = seq.takes.find((t) => t.picked) ?? null;
      return {
        id: seq.id,
        text: seq.caption ?? seq.line,
        take: winner ? { file: winner.file, in_s: winner.in_s, out_s: winner.out_s } : null,
      };
    }),
    voice: project.voice.sts,
    music: { file: track?.file ?? null, bgm_lufs: project.music.bgm_lufs, duck: project.music.duck },
    edit,
  };
  return createHash("sha256").update(stableStringify(inputs)).digest("hex").slice(0, 16);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Derive the state of the six pipeline steps from project contents. Like the phase, this
 * is never persisted. Steps are never locked: an empty step says what it is waiting for.
 */
export function deriveSteps(project: StudioProject): StudioSteps {
  const { references, assets, sequences, voice, music, final, brief } = project;

  // 1. Research: anything saved to a board.
  const research: StudioStepStatus = references.length
    ? { state: "done", detail: plural(references.length, "reference") }
    : { state: "empty", detail: "No references saved yet" };

  // 2. Script: every clip has words (or, for fiction, beats).
  const written = sequences.filter((s) => s.line.trim() || s.beats.length > 0).length;
  const hasBrief = Boolean(brief.product.trim() || brief.goal.trim() || brief.hook.trim() || brief.angle.trim());
  let script: StudioStepStatus;
  if (sequences.length === 0) {
    script = hasBrief
      ? { state: "in_progress", detail: "Brief written, no clips yet" }
      : { state: "empty", detail: "No brief or clips yet" };
  } else if (written === sequences.length) {
    script = { state: "done", detail: `${plural(sequences.length, "clip")} scripted` };
  } else {
    script = { state: "in_progress", detail: `${written} of ${plural(sequences.length, "clip")} scripted` };
  }

  // 3. Images: the assets the clips are wired to all have a locked hero. With nothing
  //    wired yet, every asset still in play must be locked. Unused alternates never block.
  const wired = new Set(sequences.flatMap((s) => [...s.image_refs, ...s.asset_refs]));
  const required = wired.size
    ? assets.filter((a) => wired.has(a.id))
    : assets.filter((a) => !a.rejected);
  const locked = required.filter((a) => a.hero_version !== null).length;
  let images: StudioStepStatus;
  if (assets.length === 0) {
    images = { state: "empty", detail: "No images generated yet" };
  } else if (required.length > 0 && locked === required.length) {
    images = { state: "done", detail: `${plural(locked, "hero", "heroes")} locked` };
  } else {
    images = { state: "in_progress", detail: `${locked} of ${plural(required.length, "hero", "heroes")} locked` };
  }

  // 4. Clips: every clip has a winner.
  const takes = sequences.flatMap((s) => s.takes);
  const won = sequences.filter((s) => s.takes.some((t) => t.picked && t.status === "completed")).length;
  const inFlight = takes.filter((t) => t.status === "queued" || t.status === "running").length;
  let clips: StudioStepStatus;
  if (takes.length === 0) {
    clips = { state: "empty", detail: sequences.length ? "No takes generated yet" : "No clips yet" };
  } else if (won === sequences.length) {
    clips = { state: "done", detail: `${plural(won, "winner")} locked` };
  } else {
    clips = {
      state: "in_progress",
      detail: `${won} of ${plural(sequences.length, "clip")} have a winner${inFlight ? ` · ${inFlight} generating` : ""}`,
    };
  }

  // 5. Audio: a voice reference and a picked music bed.
  const pickedTrack = music.tracks.find((t) => t.picked) ?? null;
  const hasVoice = Boolean(voice.ref_file);
  let audio: StudioStepStatus;
  if (!hasVoice && music.tracks.length === 0 && !voice.sts.enabled) {
    audio = { state: "empty", detail: "No voice or music yet" };
  } else if (hasVoice && pickedTrack) {
    audio = {
      state: "done",
      detail: `${voice.sts.enabled ? (voice.sts.voice_name ?? "Converted voice") : "Original voice"} · ${pickedTrack.id}`,
    };
  } else {
    audio = { state: "in_progress", detail: !hasVoice ? "Waiting for a voice reference" : "No music picked yet" };
  }

  // 6. Montage: a final exists; stale when its inputs changed after it was built.
  const hasFinal = Boolean(final.raw_file || final.upscaled_file);
  let montage: StudioStepStatus;
  if (!hasFinal) {
    montage = { state: "empty", detail: won ? "Not built yet" : "Waiting for winners" };
  } else if (project.edit.built_from !== null && project.edit.built_from !== hashEditInputs(project)) {
    montage = { state: "stale", detail: "Built from an older cut" };
  } else {
    montage = { state: "done", detail: final.approved ? "Final approved" : "Final built" };
  }

  return { research, script, images, clips, audio, montage };
}

export function resolveProjectDir(
  projectRef: string,
  options: { projectsDir?: string } = {},
): string {
  const trimmed = projectRef.trim();
  if (!trimmed) {
    throw new Error("Project reference cannot be empty");
  }

  // 1. Direct path (absolute or relative)
  const directPath = resolve(trimmed);
  if (existsSync(join(directPath, "project.json"))) {
    return directPath;
  }

  // 2. Lookup inside projects root
  const root = getProjectsRoot(options.projectsDir);
  const byDirName = join(root, trimmed);
  if (existsSync(join(byDirName, "project.json"))) {
    return byDirName;
  }

  if (existsSync(root)) {
    const entries = readdirSync(root, { withFileTypes: true })
      .filter((ent) => ent.isDirectory())
      .map((ent) => ent.name)
      .sort()
      .reverse();

    // Exact suffix match on <YYYY-MM-DD>-<slug>
    for (const name of entries) {
      if (name === trimmed || name.endsWith(`-${trimmed}`)) {
        const candidate = join(root, name);
        if (existsSync(join(candidate, "project.json"))) {
          return candidate;
        }
      }
    }

    // Fallback: inspect project.json slug field
    for (const name of entries) {
      const candidate = join(root, name);
      const jsonPath = join(candidate, "project.json");
      if (!existsSync(jsonPath)) continue;
      try {
        const parsed = JSON.parse(readFileSync(jsonPath, "utf8")) as { slug?: string };
        if (parsed.slug === trimmed) {
          return candidate;
        }
      } catch {
        // ignore unreadable candidate
      }
    }
  }

  throw new Error(`Studio project not found: "${projectRef}" (searched in ${root})`);
}

export function readProject(
  projectRef: string,
  options: { projectsDir?: string } = {},
): { projectDir: string; project: StudioProject; phase: StudioPhase } {
  const projectDir = resolveProjectDir(projectRef, options);
  const projectJsonPath = join(projectDir, "project.json");
  const raw = readFileSync(projectJsonPath, "utf8");
  const project = upgradeProject(JSON.parse(raw) as unknown);
  return {
    projectDir,
    project,
    phase: deriveProjectPhase(project),
  };
}

export function listProjects(
  options: { projectsDir?: string } = {},
): Array<{ projectDir: string; project: StudioProject; phase: StudioPhase }> {
  const root = getProjectsRoot(options.projectsDir);
  if (!existsSync(root)) {
    return [];
  }

  const results: Array<{ projectDir: string; project: StudioProject; phase: StudioPhase }> = [];
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((ent) => ent.isDirectory())
    .map((ent) => ent.name)
    .sort()
    .reverse();

  for (const name of entries) {
    const projectDir = join(root, name);
    const jsonPath = join(projectDir, "project.json");
    if (!existsSync(jsonPath)) continue;
    try {
      const project = upgradeProject(JSON.parse(readFileSync(jsonPath, "utf8")) as unknown);
      results.push({
        projectDir,
        project,
        phase: deriveProjectPhase(project),
      });
    } catch {
      // skip malformed folders when listing
    }
  }

  return results;
}

export function appendProjectEvent(
  projectDir: string,
  event: Omit<StudioEvent, "ts"> & { ts?: string },
): StudioEvent {
  const entry: StudioEvent = {
    ts: event.ts ?? new Date().toISOString(),
    type: event.type,
    ...(event.actor ? { actor: event.actor } : {}),
    ...(event.detail ? { detail: event.detail } : {}),
  };
  const eventsPath = join(projectDir, "events.jsonl");
  appendFileSync(eventsPath, `${JSON.stringify(entry)}\n`, "utf8");
  return entry;
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmpPath, filePath);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function acquireLock(
  lockPath: string,
  timeoutMs: number,
  staleLockMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;

  while (true) {
    try {
      const fd = openSync(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      try {
        writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, ts: Date.now() }) + "\n",
          "utf8",
        );
      } finally {
        closeSync(fd);
      }
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") {
        throw err;
      }

      // Check for stale lock (> staleLockMs)
      try {
        const stats = statSync(lockPath);
        if (Date.now() - stats.mtimeMs > staleLockMs) {
          try {
            unlinkSync(lockPath);
          } catch {
            // another process may have already removed it
          }
          continue;
        }
      } catch {
        // lock disappeared between openSync and statSync; retry immediately
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for project lock (${basename(lockPath)}) after ${timeoutMs}ms`,
        );
      }

      attempt += 1;
      const delayMs = Math.min(50, 5 + attempt * 5 + Math.floor(Math.random() * 10));
      await sleep(delayMs);
    }
  }
}

function releaseLock(lockPath: string): void {
  try {
    unlinkSync(lockPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") {
      throw err;
    }
  }
}

/**
 * Acquire an exclusive file lock on the project, re-read project.json inside the lock
 * (upgrading v1 files), run `fn(project)`, validate, write atomically via temp file + rename, optionally append
 * an event to events.jsonl, and release the lock in `finally`.
 */
export async function mutateProject<T = void>(
  projectRef: string,
  fn: (project: StudioProject) => T | Promise<T>,
  options: MutateProjectOptions = {},
): Promise<MutateProjectResult<T>> {
  const projectDir = resolveProjectDir(projectRef, { projectsDir: options.projectsDir });
  const projectJsonPath = join(projectDir, "project.json");
  const lockPath = join(projectDir, ".project.lock");
  const lockTimeoutMs = options.lockTimeoutMs ?? 15_000;
  const staleLockMs = options.staleLockMs ?? 30_000;

  await acquireLock(lockPath, lockTimeoutMs, staleLockMs);
  try {
    const raw = readFileSync(projectJsonPath, "utf8");
    const project = upgradeProject(JSON.parse(raw) as unknown);

    const result = await fn(project);
    project.updated_at = new Date().toISOString();
    // Again after the mutation: fills v2 fields on anything a legacy writer pushed, then validates.
    upgradeProject(project);

    writeJsonAtomic(projectJsonPath, project);

    if (options.event) {
      const eventObj =
        typeof options.event === "function" ? options.event(project) : options.event;
      if (eventObj) {
        appendProjectEvent(projectDir, eventObj);
      }
    }

    return {
      projectDir,
      project,
      phase: deriveProjectPhase(project),
      result,
    };
  } finally {
    releaseLock(lockPath);
  }
}

export function emptyFinal(): StudioFinal {
  return {
    raw_file: null,
    upscaled_file: null,
    upscale_job_id: null,
    breakdown_file: null,
    duration_s: null,
    approved: false,
    assembled_at: null,
  };
}

export function createStudioProject(
  options: CreateStudioProjectOptions,
): CreateStudioProjectResult {
  const slug = options.slug.trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new Error(
      `Invalid project slug "${options.slug}": must be lowercase alphanumeric and hyphens only`,
    );
  }

  if (!isStudioFormat(options.format)) {
    throw new Error(
      `Invalid format "${options.format}": must be one of ${STUDIO_FORMATS.join(", ")}`,
    );
  }

  const aspectRatio = options.aspectRatio ?? defaultAspectForFormat(options.format);
  if (!isStudioAspectRatio(aspectRatio)) {
    throw new Error(
      `Invalid aspect ratio "${aspectRatio}": must be one of ${STUDIO_ASPECT_RATIOS.join(", ")}`,
    );
  }

  const date = options.date?.trim() || todayIsoDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid date "${date}": expected YYYY-MM-DD`);
  }

  const root = getProjectsRoot(options.projectsDir);
  const dirName = `${date}-${slug}`;
  const projectDir = join(root, dirName);

  if (existsSync(projectDir)) {
    throw new Error(`Project directory already exists: ${projectDir}`);
  }

  mkdirSync(projectDir, { recursive: true });
  for (const sub of ["refs", "assets", "takes", "final"]) {
    mkdirSync(join(projectDir, sub), { recursive: true });
  }

  const now = new Date().toISOString();
  const title = options.title?.trim() || titleFromSlug(slug);
  const project: StudioProject = {
    schemaVersion: STUDIO_SCHEMA_VERSION,
    slug,
    dirName,
    title,
    format: options.format,
    aspect_ratio: aspectRatio,
    created_at: now,
    updated_at: now,
    locked_video_model: null,
    brief: {
      goal: options.brief?.goal ?? "",
      audience: options.brief?.audience ?? "",
      hook: options.brief?.hook ?? "",
      duration_target_s: options.brief?.duration_target_s ?? (options.format === "ugc-ads" ? 30 : 45),
      product: options.brief?.product ?? "",
      vibe: options.brief?.vibe ?? "",
      angle: options.brief?.angle ?? "",
      pace_wps: options.brief?.pace_wps ?? DEFAULT_PACE_WPS,
    },
    references: [],
    assets: [],
    sequences: [],
    final: emptyFinal(),
    voice: defaultVoice(),
    music: defaultMusic(),
    edit: defaultEdit(),
  };

  const projectJsonPath = join(projectDir, "project.json");
  writeJsonAtomic(projectJsonPath, project);

  writeFileSync(
    join(projectDir, "script.md"),
    [
      `# ${title} — Script`,
      "",
      `- Format: \`${options.format}\``,
      `- Aspect Ratio: \`${aspectRatio}\``,
      `- Target Duration: ${project.brief.duration_target_s}s`,
      "",
      "## Brief",
      "",
      `- **Goal:** ${project.brief.goal || "_TBD_"}`,
      `- **Audience:** ${project.brief.audience || "_TBD_"}`,
      `- **Hook:** ${project.brief.hook || "_TBD_"}`,
      "",
      "## Script & Beats",
      "",
      "*(Draft sequences and spoken/audio beats here.)*",
      "",
    ].join("\n"),
    "utf8",
  );

  writeFileSync(
    join(projectDir, "storyboard.md"),
    [
      `# ${title} — Storyboard`,
      "",
      "## Assets",
      "",
      "*(List character, product, environment, prop, and keyframe sheets here.)*",
      "",
      "## Sequences",
      "",
      "*(Break the piece into 15–30s multi-shot sequences with timestamps, camera phrases, action, dialogue, and sound.)*",
      "",
    ].join("\n"),
    "utf8",
  );

  appendProjectEvent(projectDir, {
    ts: now,
    type: "project_created",
    detail: {
      slug,
      dirName,
      format: options.format,
      aspect_ratio: aspectRatio,
    },
  });

  return {
    projectDir,
    projectJsonPath,
    project,
    phase: deriveProjectPhase(project),
  };
}
