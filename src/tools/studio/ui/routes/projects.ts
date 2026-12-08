/**
 * Project routes: list and detail reads, the Script / Images / Clips writes, and the
 * Moodboard writes (save an item, move or note a reference, remove it).
 * Every body is validated here; the rules of each edit live in
 * `src/lib/studio/project-edits.ts` and are applied only inside mutateProject().
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type {
  AssetCreateBody,
  AssetPatch,
  Brief,
  FileInfo,
  MontageFiles,
  Project as WireProject,
  ProjectDetail,
  ProjectPatch,
  ProjectSummary,
  ProjectsResponse,
  ReferencePatch,
  ScriptClip,
  SequencePatch,
  TakePatch,
} from "../../../../../apps/studio/src/lib/contract.ts";
import { BOARDS, MODEL_ID_RE, type Board } from "../../../../../apps/studio/src/lib/contract.ts";
import { MAX_IMAGE_REFS, thumbOf } from "../../../../../apps/studio/src/lib/wiring.ts";
import { MIX_FILE, VOICE_CLEAN_FILE, VOICE_CONVERTED_FILE } from "../../../../lib/studio/kinds/finish.ts";
import { availableExportSize, readNamedExports } from "../../../../lib/studio/montage/exports.ts";
import { addAsset, applyAssetPatch, applyBrief, applyScript, applySequencePatch, applyTakePatch, EditRefusal } from "../../../../lib/studio/project-edits.ts";
import { ensureMedia } from "../../../../lib/studio/research/media.ts";
import { patchReference, ReferenceFailure, removeReference, saveReference } from "../../../../lib/studio/research/references.ts";
import { ITEM_ID_RE } from "../../../../lib/studio/research/types.ts";
import {
  createStudioProject,
  deriveProjectPhase,
  deriveSteps,
  hashEditInputs,
  isStudioAspectRatio,
  isStudioFormat,
  listProjects,
  mutateProject,
  STUDIO_ASSET_KINDS,
  type StudioProject,
} from "../../../../lib/studio-project.ts";
import {
  decodeId,
  exactKeys,
  HttpError,
  ID_RE,
  type JsonBody,
  json,
  onlyKeys,
  optBool,
  optNote,
  optSeconds,
  readJsonBody,
  type RouteContext,
} from "../http.ts";
import { fileInfo, readProjectText, realDir, resolveProject } from "../media.ts";

const UI_ACTOR = "studio-ui";

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/** Files the montage engine leaves in fixed places, not named by project.json. */
const VOICE_CLEAN = VOICE_CLEAN_FILE;
const VOICE_CONVERTED = VOICE_CONVERTED_FILE;
const VERIFY_DIR = "edit/work/verify";

/** `final/final.mp4` → `final/final.proxy.mp4`, the light copy the browser plays. */
function proxyOf(file: string | null | undefined): string | null {
  if (!file) return null;
  const dot = file.lastIndexOf(".");
  return dot > 0 ? `${file.slice(0, dot)}.proxy.mp4` : null;
}

function verifyFrames(projectDir: string): string[] {
  try {
    return readdirSync(join(projectDir, VERIFY_DIR))
      .filter((name) => /\.(png|jpe?g|webp)$/i.test(name) && !name.startsWith("."))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((name) => `${VERIFY_DIR}/${name}`);
  } catch {
    return [];
  }
}

function collectFiles(project: StudioProject): string[] {
  const files = new Set<string>();
  const add = (f: string | null | undefined) => {
    if (f) files.add(f);
  };
  for (const r of project.references) {
    add(r.file);
    add(r.proxy_file);
  }
  for (const a of project.assets) for (const v of a.versions) add(v.file);
  for (const s of project.sequences) {
    add(s.start_image);
    add(s.end_image);
    for (const t of s.takes) {
      add(t.file);
      add(t.proxy_file);
    }
  }
  add(project.voice.ref_file);
  for (const track of project.music.tracks) add(track.file);
  add(project.final.raw_file);
  add(project.final.upscaled_file);
  return [...files];
}

export function summarize(projectDir: string, project: StudioProject): ProjectSummary {
  const takes = project.sequences.flatMap((s) => s.takes);
  const info = (f: string | null | undefined) => (f ? fileInfo(projectDir, project.dirName, f) : null);
  const firstUrl = (...candidates: Array<string | null | undefined>) => {
    for (const c of candidates) {
      const url = info(c)?.url;
      if (url) return url;
    }
    return null;
  };

  let videos: ReturnType<typeof readNamedExports> = [];
  try {
    videos = readNamedExports(projectDir).filter(entry => availableExportSize(projectDir, entry.file) !== null);
  } catch {
    // The gallery reports manifest errors. Other parts of the project still open.
  }
  const hasMaster = Boolean(project.final.raw_file || project.final.upscaled_file);
  const steps = deriveSteps(project);
  if (videos.length && !hasMaster) steps.montage = { state: "done", detail: videos.length === 1 ? "1 finished video" : videos.length + " finished videos" };
  let preview: ProjectSummary["preview"] = null;
  const pickedTake = takes.find((t) => t.picked && t.status === "completed");
  const anyTake = takes.find((t) => t.status === "completed");
  const videoUrl = firstUrl(
    proxyOf(project.final.upscaled_file),
    proxyOf(project.final.raw_file),
    project.final.upscaled_file,
    project.final.raw_file,
    videos[0]?.file,
    pickedTake?.proxy_file,
    pickedTake?.file,
    anyTake?.proxy_file,
    anyTake?.file,
  );
  if (videoUrl) {
    preview = { url: videoUrl, kind: "video" };
  } else {
    const ordered = [...project.assets].sort((a, b) => Number(b.approved) - Number(a.approved));
    const imageUrl = firstUrl(...ordered.map((a) => a.versions.find((v) => v.version === a.hero_version)?.file ?? a.versions.at(-1)?.file));
    if (imageUrl) {
      preview = { url: imageUrl, kind: "image" };
    } else {
      const images = project.references.filter((r) => r.kind === "image");
      const imageRef = firstUrl(...images.map((r) => r.file));
      const videoRef = imageRef ? null : firstUrl(...project.references.flatMap((r) => [r.proxy_file, r.file]));
      if (imageRef) preview = { url: imageRef, kind: "image" };
      else if (videoRef) preview = { url: videoRef, kind: "video" };
    }
  }

  return {
    key: project.dirName,
    slug: project.slug,
    dirName: project.dirName,
    title: project.title,
    format: project.format,
    aspect_ratio: project.aspect_ratio,
    phase: videos.length && !hasMaster ? "assembled" : deriveProjectPhase(project),
    steps,
    locked_video_model: project.locked_video_model ?? null,
    created_at: project.created_at,
    updated_at: project.updated_at,
    counts: {
      references: project.references.length,
      assets: project.assets.length,
      assets_approved: project.assets.filter((a) => a.approved).length,
      assets_rejected: project.assets.filter((a) => a.rejected).length,
      sequences: project.sequences.length,
      sequences_picked: project.sequences.filter((s) => s.takes.some((t) => t.picked)).length,
      takes: takes.length,
      takes_completed: takes.filter((t) => t.status === "completed").length,
      takes_in_flight: takes.filter((t) => t.status === "queued" || t.status === "running").length,
    },
    preview,
    has_final: hasMaster || videos.length > 0,
    named_export_count: videos.length,
  };
}

export function detail(dir: string, project: StudioProject): ProjectDetail {
  const projectDir = realDir(dir);
  const files: Record<string, FileInfo> = {};
  for (const f of collectFiles(project)) files[f] = fileInfo(projectDir, project.dirName, f);

  /** A file the montage leaves in a fixed place: listed only when it is really on disk. */
  const present = (file: string | null): string | null => {
    if (!file) return null;
    const info = fileInfo(projectDir, project.dirName, file);
    if (!info.exists) return null;
    files[file] = info;
    return file;
  };
  // Image versions made by Studio have a light copy beside them, by name.
  for (const asset of project.assets) for (const version of asset.versions) present(thumbOf(version.file));
  const montage: MontageFiles = {
    voice_clean: present(VOICE_CLEAN),
    voice_converted: present(VOICE_CONVERTED),
    mix: present(MIX_FILE),
    final_proxy: present(proxyOf(project.final.upscaled_file)) ?? present(proxyOf(project.final.raw_file)),
    final_raw_proxy: present("final/final-raw.proxy.mp4"),
    verify_frames: verifyFrames(projectDir).filter((f) => present(f) !== null),
  };

  const teardowns: Record<string, string> = {};
  for (const r of project.references) {
    const text = readProjectText(projectDir, r.teardown_file);
    if (text !== null) teardowns[r.id] = text;
  }
  const breakdown =
    readProjectText(projectDir, project.final.breakdown_file) ??
    readProjectText(projectDir, "final/breakdown.md") ??
    readProjectText(projectDir, "breakdown.md");
  // Assigning StudioProject to the wire type is the drift check between project.json and the UI.
  const wire: WireProject = project;
  return {
    summary: summarize(projectDir, project),
    project: wire,
    project_dir: projectDir,
    files,
    montage,
    edit_hash: hashEditInputs(project),
    breakdown,
    script: readProjectText(projectDir, "script.md"),
    teardowns,
  };
}

// ---------------------------------------------------------------------------
// Patches
// ---------------------------------------------------------------------------

/** Longest text a script field or a prompt is stored at. The model's own limit is checked when it is sent. */
export const MAX_TEXT_CHARS = 4000;
export const MAX_CLIPS = 30;


function optText(body: JsonBody, key: string, max = MAX_TEXT_CHARS): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new HttpError(400, `${key} must be a string`);
  if (value.length > max) throw new HttpError(400, `${key} is too long (max ${max} characters)`);
  return value;
}

function optNumber(body: JsonBody, key: string, min: number, max: number): number | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new HttpError(400, `${key} must be a number from ${min} to ${max}`);
  return value;
}

function optIds(body: JsonBody, key: string, max: number, pattern = ID_RE): string[] | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || !pattern.test(id))) throw new HttpError(400, `${key} must be a list of ids`);
  if (new Set(value).size !== value.length) throw new HttpError(400, `${key} names the same id twice`);
  if (value.length > max) throw new HttpError(400, `${key} takes at most ${max}`);
  return value as string[];
}

export function parseAssetPatch(body: JsonBody): AssetPatch {
  onlyKeys(body, ["approved", "rejected", "note", "prompt", "model", "seed_refs", "hero_version"]);
  const patch: AssetPatch = {};
  const approved = optBool(body, "approved");
  const rejected = optBool(body, "rejected");
  const note = optNote(body);
  if (approved && rejected) throw new HttpError(400, "An asset cannot be approved and rejected at once");
  if (approved !== undefined) patch.approved = approved;
  if (rejected !== undefined) patch.rejected = rejected;
  if (note !== undefined) patch.note = note;
  const prompt = optText(body, "prompt");
  if (prompt !== undefined) patch.prompt = prompt;
  if (body.model !== undefined) {
    if (body.model !== null && (typeof body.model !== "string" || !MODEL_ID_RE.test(body.model))) throw new HttpError(400, "model must be a model id or null");
    patch.model = body.model as string | null;
  }
  const seeds = optIds(body, "seed_refs", 16);
  if (seeds !== undefined) patch.seed_refs = seeds;
  if (body.hero_version !== undefined) {
    const hero = body.hero_version;
    if (hero !== null && (typeof hero !== "number" || !Number.isInteger(hero) || hero < 1)) throw new HttpError(400, "hero_version must be a version number or null");
    if (hero !== null && (approved === false || rejected === true)) throw new HttpError(400, "A locked hero is an approved image");
    patch.hero_version = hero as number | null;
  }
  return patch;
}

export function parseAssetCreate(body: JsonBody): AssetCreateBody {
  onlyKeys(body, ["id", "kind", "description"]);
  if (typeof body.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(body.id)) throw new HttpError(400, "id must be a short lowercase name such as creator or product-closeup");
  if (typeof body.kind !== "string" || !(STUDIO_ASSET_KINDS as readonly string[]).includes(body.kind)) throw new HttpError(400, `kind must be one of ${STUDIO_ASSET_KINDS.join(", ")}`);
  const description = optText(body, "description", 400)?.trim();
  return { id: body.id, kind: body.kind as AssetCreateBody["kind"], ...(description ? { description } : {}) };
}

function parseClip(raw: unknown, index: number): ScriptClip {
  const where = `clips[${index}]`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, `${where} must be an object`);
  const row = raw as JsonBody;
  const extra = Object.keys(row).filter((k) => !["id", "title", "line", "caption", "visual", "duration_s"].includes(k));
  if (extra.length) throw new HttpError(400, `${where}: unknown field(s) ${extra.join(", ")}`);
  if (row.id !== undefined && (typeof row.id !== "string" || !ID_RE.test(row.id))) throw new HttpError(400, `${where}.id is not a clip id`);
  const text = (key: string, max: number): string => {
    const value = row[key];
    if (typeof value !== "string") throw new HttpError(400, `${where}.${key} must be a string`);
    if (value.length > max) throw new HttpError(400, `${where}.${key} is too long (max ${max} characters)`);
    return value;
  };
  const caption = row.caption === null || row.caption === undefined ? null : text("caption", 400).trim() || null;
  const duration = row.duration_s;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 1 || duration > 60) throw new HttpError(400, `${where}.duration_s must be a number from 1 to 60`);
  return { ...(row.id === undefined ? {} : { id: row.id as string }), title: text("title", 120).trim(), line: text("line", MAX_TEXT_CHARS), caption, visual: text("visual", MAX_TEXT_CHARS), duration_s: duration };
}

export function parseProjectPatch(body: JsonBody): ProjectPatch {
  onlyKeys(body, ["brief", "clips", "if_updated_at"]);
  const patch: ProjectPatch = {};
  if (body.brief !== undefined) {
    if (!body.brief || typeof body.brief !== "object" || Array.isArray(body.brief)) throw new HttpError(400, "brief must be an object");
    const raw = body.brief as JsonBody;
    onlyKeys(raw, ["goal", "audience", "hook", "duration_target_s", "product", "vibe", "angle", "pace_wps"]);
    const brief: Partial<Brief> = {};
    for (const key of ["goal", "audience", "hook", "product", "vibe", "angle"] as const) {
      const value = optText(raw, key, 2000);
      if (value !== undefined) brief[key] = value;
    }
    const target = optNumber(raw, "duration_target_s", 3, 600);
    if (target !== undefined) brief.duration_target_s = target;
    const pace = optNumber(raw, "pace_wps", 1, 6);
    if (pace !== undefined) brief.pace_wps = pace;
    patch.brief = brief;
  }
  if (body.clips !== undefined) {
    if (!Array.isArray(body.clips)) throw new HttpError(400, "clips must be a list");
    if (body.clips.length > MAX_CLIPS) throw new HttpError(400, `A script has at most ${MAX_CLIPS} clips`);
    patch.clips = body.clips.map(parseClip);
  }
  if (body.if_updated_at !== undefined) {
    if (typeof body.if_updated_at !== "string" || Number.isNaN(Date.parse(body.if_updated_at))) throw new HttpError(400, "if_updated_at must be an ISO date");
    patch.if_updated_at = body.if_updated_at;
  }
  if (patch.brief === undefined && patch.clips === undefined) throw new HttpError(400, "Nothing to change: send brief or clips");
  return patch;
}

export function parseSequencePatch(body: JsonBody): SequencePatch {
  onlyKeys(body, ["visual", "image_refs", "audio_ref", "models"]);
  const patch: SequencePatch = {};
  const visual = optText(body, "visual");
  if (visual !== undefined) patch.visual = visual;
  const refs = optIds(body, "image_refs", MAX_IMAGE_REFS);
  if (refs !== undefined) patch.image_refs = refs;
  if (body.audio_ref !== undefined) {
    if (body.audio_ref !== null && body.audio_ref !== "voice") throw new HttpError(400, 'audio_ref must be "voice" or null');
    patch.audio_ref = body.audio_ref;
  }
  const models = optIds(body, "models", 4, MODEL_ID_RE);
  if (models !== undefined) patch.models = models;
  return patch;
}

export function parseTakePatch(body: JsonBody): TakePatch {
  onlyKeys(body, ["picked", "in_s", "out_s", "note"]);
  const patch: TakePatch = {};
  const picked = optBool(body, "picked");
  const inS = optSeconds(body, "in_s");
  const outS = optSeconds(body, "out_s");
  const note = optNote(body);
  if (picked !== undefined) patch.picked = picked;
  if (inS !== undefined) patch.in_s = inS;
  if (outS !== undefined) patch.out_s = outS;
  if (note !== undefined) patch.note = note;
  return patch;
}

export function parseReferencePatch(body: JsonBody): ReferencePatch {
  onlyKeys(body, ["board", "note", "picked"]);
  const patch: ReferencePatch = {};
  if (body.board !== undefined) patch.board = parseBoard(body.board);
  const note = optNote(body);
  const picked = optBool(body, "picked");
  if (note !== undefined) patch.note = note;
  if (picked !== undefined) patch.picked = picked;
  return patch;
}

function parseBoard(value: unknown): Board {
  if (typeof value !== "string" || !BOARDS.includes(value as Board)) throw new HttpError(400, `board must be one of ${BOARDS.join(", ")}`);
  return value as Board;
}

/** Run a references call and turn its refusals into HTTP errors. */
async function withReferences<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ReferenceFailure) throw new HttpError(err.status, err.message);
    throw err;
  }
}

/** Apply one edit inside the project lock; an `EditRefusal` becomes its HTTP answer. */
export async function editProject<T>(projectsDir: string, key: string, change: (project: StudioProject) => T, event: { type: string; detail: Record<string, unknown> }) {
  try {
    return await mutateProject(key, change, { projectsDir, event: { ...event, actor: UI_ACTOR } });
  } catch (err) {
    if (err instanceof EditRefusal) throw new HttpError(err.status, err.message);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** `GET /api/projects` */
export function listProjectsRoute({ app }: RouteContext): Response {
  const body: ProjectsResponse = {
    projects: listProjects({ projectsDir: app.projectsDir }).map(({ projectDir, project }) => summarize(realDir(projectDir), project)),
    projects_dir: app.projectsDir,
  };
  return json(body);
}

/** `GET /api/projects/:key` */
export function getProjectRoute({ app, params }: RouteContext): Response {
  const { projectDir, project } = resolveProject(app.projectsDir, decodeId(params.key!, "project key"));
  return json(detail(projectDir, project));
}

/** `POST /api/projects` — create a new Studio project directly from the UI. */
export async function createProjectRoute({ req, app }: RouteContext): Promise<Response> {
  const body = await readJsonBody(req);
  onlyKeys(body, ["slug", "title", "format", "aspect_ratio", "goal", "audience", "hook"]);
  const rawSlug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
  const slug = rawSlug.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug)) {
    throw new HttpError(400, "slug must be a short lowercase name such as matcha-launch or peptide-serum");
  }
  const format = body.format === undefined ? "ugc-ads" : body.format;
  if (typeof format !== "string" || !isStudioFormat(format)) {
    throw new HttpError(400, "format must be ugc-ads or fiction-showcase");
  }
  const aspectRatio = body.aspect_ratio;
  if (aspectRatio !== undefined && (typeof aspectRatio !== "string" || !isStudioAspectRatio(aspectRatio))) {
    throw new HttpError(400, "aspect_ratio must be 9:16, 16:9, 1:1, or 4:5");
  }
  const title = optText(body, "title", 120)?.trim();
  const goal = optText(body, "goal", 500)?.trim();
  const audience = optText(body, "audience", 300)?.trim();
  const hook = optText(body, "hook", 300)?.trim();
  try {
    const brief = {
      ...(goal ? { goal } : {}),
      ...(audience ? { audience } : {}),
      ...(hook ? { hook } : {}),
    };
    const created = createStudioProject({
      slug,
      format,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(title ? { title } : {}),
      ...(Object.keys(brief).length ? { brief } : {}),
      projectsDir: app.projectsDir,
    });
    return json(detail(created.projectDir, created.project), 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new HttpError(/already exists/i.test(msg) ? 409 : 400, msg);
  }
}

/**
 * `PATCH /api/projects/:key` — `{brief?, clips?, if_updated_at?}`: the Script step's save.
 * 409 when `if_updated_at` is given and the project changed since it was read.
 */
export async function patchProjectRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const patch = parseProjectPatch(await readJsonBody(req));
  const updated = await editProject(
    app.projectsDir,
    key,
    (project) => {
      if (patch.if_updated_at !== undefined && project.updated_at !== patch.if_updated_at) {
        throw new HttpError(409, "This project changed since you opened it. Reload to see the latest script.", { updated_at: project.updated_at });
      }
      if (patch.brief) applyBrief(project, patch.brief);
      if (patch.clips) applyScript(project, patch.clips);
    },
    { type: "script_edited", detail: { ...(patch.brief ? { brief: Object.keys(patch.brief) } : {}), ...(patch.clips ? { clips: patch.clips.length } : {}) } },
  );
  return json(detail(updated.projectDir, updated.project));
}

/** `POST /api/projects/:key/assets` — `{id, kind, description?}`: a new, empty image. */
export async function createAssetRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const body = parseAssetCreate(await readJsonBody(req));
  const updated = await editProject(app.projectsDir, key, (project) => addAsset(project, body), { type: "asset_added", detail: { asset_id: body.id, kind: body.kind } });
  return json(detail(updated.projectDir, updated.project), 201);
}

/** `PATCH /api/projects/:key/assets/:assetId` — review, recipe (`prompt`, `model`, `seed_refs`) and Lock Hero. */
export async function patchAssetRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const assetId = decodeId(params.assetId!, "asset id");
  resolveProject(app.projectsDir, key);
  const patch = parseAssetPatch(await readJsonBody(req));
  const locked = typeof patch.hero_version === "number";
  const { prompt, ...logged } = patch;
  const updated = await editProject(app.projectsDir, key, (project) => applyAssetPatch(project, assetId, patch), {
    type: locked ? "hero_locked" : patch.approved === true ? "asset_approved" : patch.rejected === true ? "asset_rejected" : prompt !== undefined || patch.model !== undefined || patch.seed_refs !== undefined ? "asset_edited" : "asset_reviewed",
    detail: { asset_id: assetId, ...logged, ...(prompt === undefined ? {} : { prompt_chars: prompt.length }) },
  });
  return json(detail(updated.projectDir, updated.project));
}

/** `PATCH /api/projects/:key/sequences/:seqId` — a clip's wiring: `{visual?, image_refs?, audio_ref?, models?}`. */
export async function patchSequenceRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const seqId = decodeId(params.seqId!, "sequence id");
  resolveProject(app.projectsDir, key);
  const patch = parseSequencePatch(await readJsonBody(req));
  const { visual, ...logged } = patch;
  const updated = await editProject(app.projectsDir, key, (project) => applySequencePatch(project, seqId, patch), {
    type: "clip_wired",
    detail: { seq_id: seqId, ...logged, ...(visual === undefined ? {} : { visual_chars: visual.length }) },
  });
  return json(detail(updated.projectDir, updated.project));
}

/**
 * `PATCH /api/projects/:key/sequences/:seqId/takes/:takeId` — winner, trims, note.
 * Locking the first clip's winner queues `voice.extract`: its voice becomes `@Audio1`.
 */
export async function patchTakeRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const seqId = decodeId(params.seqId!, "sequence id");
  const takeId = decodeId(params.takeId!, "take id");
  resolveProject(app.projectsDir, key);
  const patch = parseTakePatch(await readJsonBody(req));
  const updated = await editProject(app.projectsDir, key, (project) => applyTakePatch(project, seqId, takeId, patch), {
    type: patch.picked === true ? "take_picked" : patch.picked === false ? "take_unpicked" : "take_reviewed",
    detail: { seq_id: seqId, take_id: takeId, ...patch },
  });
  const voiceFrom = updated.result.voice_from;
  // Free and local. A server without the kind (or a full queue) leaves the banner's button.
  if (voiceFrom) await app.runner.enqueue({ kind: "voice.extract", project_key: key, input: { take_id: voiceFrom } }).catch(() => null);
  return json(detail(updated.projectDir, updated.project));
}

/**
 * `POST /api/projects/:key/references` — `{item_id, board}`: save a library item onto a board.
 * A pin's full-size image is fetched and copied in; a video not yet downloaded is saved by
 * name and its download is queued, which fills the file in when it lands.
 */
export async function saveReferenceRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const body = await readJsonBody(req);
  exactKeys(body, ["item_id", "board"]);
  if (typeof body.item_id !== "string" || !ITEM_ID_RE.test(body.item_id)) throw new HttpError(400, "Invalid item id");
  const board = parseBoard(body.board);
  const itemId = body.item_id;

  const item = app.library.get(itemId);
  if (!item) throw new HttpError(404, `Item not found: ${itemId}`);
  if (item.media === "image") {
    // Best effort: with no network the feed-size image is saved instead.
    await ensureMedia(app.library, itemId, { fetchers: app.fetchers }).catch(() => null);
  }
  const saved = await withReferences(() => saveReference(app.projectsDir, app.library, key, itemId, board, UI_ACTOR));
  if (saved.needs_download) {
    await app.runner.enqueue({ kind: "library.download", project_key: key, input: { item_id: itemId } }).catch(() => null);
  }
  return json(detail(saved.projectDir, saved.project), saved.changed ? 201 : 200);
}

/** `PATCH /api/projects/:key/references/:refId` — `{board?, note?, picked?}` */
export async function patchReferenceRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const refId = decodeId(params.refId!, "reference id");
  resolveProject(app.projectsDir, key);
  const patch = parseReferencePatch(await readJsonBody(req));
  const updated = await withReferences(() => patchReference(app.projectsDir, key, refId, patch, UI_ACTOR));
  return json(detail(updated.projectDir, updated.project));
}

/** `DELETE /api/projects/:key/references/:refId` */
export async function deleteReferenceRoute({ app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const refId = decodeId(params.refId!, "reference id");
  resolveProject(app.projectsDir, key);
  const updated = await withReferences(() => removeReference(app.projectsDir, key, refId, UI_ACTOR));
  return json(detail(updated.projectDir, updated.project));
}
