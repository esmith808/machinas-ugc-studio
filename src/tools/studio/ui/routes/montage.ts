/**
 * Audio and Montage routes: the state of the build, the sandboxed overlay preview, the
 * voice / music / edit settings, and Reveal in Finder.
 *
 * The build itself is a job (`montage.build`, `voice.convert`, `music.generate` through
 * `POST /api/jobs`); nothing here runs ffmpeg or calls a provider.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import type { CaptionPreset, EditPatch, MontageCut, MontageState, MontageTimeline, MusicPatch, RevealBody, VoicePatch } from "../../../../../apps/studio/src/lib/contract.ts";
import { CAPTION_PRESETS, MONTAGE_STAGES } from "../../../../../apps/studio/src/lib/contract.ts";
import { MontageError, overlayTemplate, readBuildLog } from "../../../../lib/studio/montage/engine.ts";
import { applyEditPatch, applyMusicPatch, applyVoicePatch, MAX_CHUNK_CHARS, MAX_CHUNKS } from "../../../../lib/studio/project-edits.ts";
import { isVoiceId } from "../../../../lib/studio/providers/elevenlabs.ts";
import { assertInsideDir } from "../../../../lib/studio-media.ts";
import type { StudioProject } from "../../../../lib/studio-project.ts";
import { baseHeaders, decodeId, decodeSafeSegments, exactKeys, HttpError, ID_RE, type JsonBody, json, onlyKeys, optBool, readJsonBody, type RouteContext } from "../http.ts";
import { resolveProject } from "../media.ts";
import { detail, editProject } from "./projects.ts";

const TIMELINE_FILE = "edit/work/timeline.json";
const CUTS_FILE = "edit/work/cuts.json";

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The timeline as the preview needs it. One written before the shared engine has no caption
 * style and does not say which clip a caption belongs to; both follow from the project.
 */
function readTimeline(projectDir: string, project: StudioProject): MontageTimeline | null {
  const raw = readJson(join(projectDir, TIMELINE_FILE)) as Partial<MontageTimeline> | null;
  if (!raw || !Array.isArray(raw.clips) || !Array.isArray(raw.captions) || typeof raw.duration !== "number") return null;
  const clips = raw.clips;
  const { font_px, y_px, preset } = project.edit.captions;
  return {
    width: raw.width ?? 1080,
    height: raw.height ?? 1920,
    fps: raw.fps ?? 30,
    duration: raw.duration,
    style: raw.style ?? { font_px, y_px, preset },
    clips,
    captions: raw.captions.map((caption) => ({
      ...caption,
      clip: caption.clip ?? clips.find((c) => caption.start >= c.start - 0.001 && caption.start < c.start + c.dur)?.id ?? clips.at(-1)?.id ?? "",
    })),
    overlays: Array.isArray(raw.overlays) ? raw.overlays : [],
  };
}

function readCuts(projectDir: string): MontageCut[] {
  const raw = readJson(join(projectDir, CUTS_FILE));
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c: Record<string, unknown>) =>
    typeof c?.id === "string" && typeof c.t_in === "number" && typeof c.t_out === "number" && typeof c.start === "number"
      ? [{ id: c.id, file: typeof c.file === "string" ? c.file : "", t_in: c.t_in, t_out: c.t_out, dur: typeof c.dur === "number" ? c.dur : c.t_out - c.t_in, start: c.start }]
      : [],
  );
}

const overlayUrl = (key: string) => `/api/projects/${encodeURIComponent(key)}/overlay/frame.html`;

/** `GET /api/projects/:key/montage` */
export async function getMontageRoute({ app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const { projectDir, project } = resolveProject(app.projectsDir, key);
  let plan: Awaited<ReturnType<typeof app.montage.plan>>;
  try {
    plan = await app.montage.plan(projectDir);
  } catch (err) {
    // The engine could not even look (no python, a broken project): say so, show nothing built.
    const problem = err instanceof MontageError || err instanceof Error ? err.message : String(err);
    plan = { problem, stages: MONTAGE_STAGES.map((id) => ({ id, state: "stale", built_at: null, seconds: null })), voice: { state: "off", reason: null }, template: "captions-native", measured: {} };
  }
  const body: MontageState = {
    problem: plan.problem,
    stages: plan.stages,
    voice: plan.voice,
    measured: plan.measured,
    timeline: readTimeline(projectDir, project),
    cuts: readCuts(projectDir),
    overlay: { url: overlayUrl(key), template: overlayTemplate(projectDir, project.edit.overlay).kind },
    log: readBuildLog(projectDir),
  };
  return json(body);
}

// ---------------------------------------------------------------------------
// The overlay preview frame
// ---------------------------------------------------------------------------

/**
 * What the frame may do: run the template's own inline script and styles, and load pictures
 * and fonts that sit beside it. No network, no forms, no nested frames; and only Studio may
 * embed it. The SPA embeds it with `sandbox="allow-scripts"`, so it also has no origin: it
 * cannot read Studio's API or storage even if a template tried.
 */
function frameCsp(origin: string): string {
  return ["default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", `img-src data: ${origin}`, `font-src data: ${origin}`, "base-uri 'none'", "form-action 'none'", `frame-ancestors ${origin}`].join("; ");
}

/**
 * The bridge between the page and the template's two globals: Studio posts `{setup}` once
 * with the timeline and `{t}` on every frame of playback; the template draws. The frame
 * answers `ready` when it has loaded, `setup` when a timeline is in, and `error` if the
 * template throws.
 */
const BRIDGE = `<script>
(() => {
  const say = (message) => parent.postMessage({ overlay: message.overlay, message: message.message || null }, '*');
  let live = false;
  addEventListener('message', (event) => {
    if (event.source !== parent) return;
    const data = event.data || {};
    try {
      if (data.setup) { window.setup(data.setup); live = true; say({ overlay: 'setup' }); }
      if (typeof data.t === 'number' && live) window.render(data.t);
    } catch (err) {
      say({ overlay: 'error', message: String((err && err.message) || err) });
    }
  });
  say({ overlay: 'ready' });
})();
</script>`;

const FRAME_ASSET_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

/**
 * `GET /api/projects/:key/overlay/*` — `frame.html` is the project's overlay template with
 * the bridge added, served under its own CSP; any other path is a picture or font from the
 * template's own folder.
 */
export function serveOverlayRoute({ req, url, app, params, rest }: RouteContext): Response {
  const key = decodeId(params.key!, "project key");
  const segments = decodeSafeSegments(rest);
  const { projectDir, project } = resolveProject(app.projectsDir, key);
  const template = overlayTemplate(projectDir, project.edit.overlay);

  if (segments.length === 1 && segments[0] === "frame.html") {
    const html = readFileSync(template.file, "utf8");
    const at = html.lastIndexOf("</body>");
    const page = at < 0 ? html + BRIDGE : html.slice(0, at) + BRIDGE + html.slice(at);
    return new Response(req.method === "HEAD" ? null : page, {
      headers: baseHeaders({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": frameCsp(url.origin) }),
    });
  }

  const type = FRAME_ASSET_TYPES[extname(segments.at(-1)!).toLowerCase()];
  if (!type) throw new HttpError(404, "Not an overlay asset");
  let abs: string;
  try {
    abs = assertInsideDir(dirname(template.file), join(...segments));
  } catch {
    throw new HttpError(403, "Outside the overlay folder");
  }
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new HttpError(404, "Overlay asset not found");
  // The frame has no origin, so its picture requests are cross-origin by definition.
  const headers = baseHeaders({ "Content-Type": type, "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "cross-origin", "Content-Security-Policy": "default-src 'none'; sandbox" });
  return new Response(req.method === "HEAD" ? null : Bun.file(abs), { headers });
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

function optRange(body: JsonBody, key: string, min: number, max: number, whole = false): number | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value))) {
    throw new HttpError(400, `${key} must be a ${whole ? "whole " : ""}number from ${min} to ${max}`);
  }
  return value;
}

function optObject(body: JsonBody, key: string): JsonBody | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, `${key} must be an object`);
  return value as JsonBody;
}

const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

export function parseVoicePatch(body: JsonBody): VoicePatch {
  onlyKeys(body, ["sts"]);
  const sts = optObject(body, "sts")!;
  onlyKeys(sts, ["enabled", "voice_id", "voice_name", "stability", "similarity", "style"]);
  if (sts.voice_id !== undefined && sts.voice_id !== null && !isVoiceId(sts.voice_id)) throw new HttpError(400, "voice_id must be an ElevenLabs voice id");
  if (sts.voice_name !== undefined && sts.voice_name !== null && (typeof sts.voice_name !== "string" || sts.voice_name.length > 120)) throw new HttpError(400, "voice_name must be a short string");
  return {
    sts: defined({
      enabled: optBool(sts, "enabled"),
      voice_id: sts.voice_id as string | null | undefined,
      voice_name: sts.voice_name === undefined ? undefined : ((sts.voice_name as string | null)?.trim() || null),
      stability: optRange(sts, "stability", 0, 1),
      similarity: optRange(sts, "similarity", 0, 1),
      style: optRange(sts, "style", 0, 1),
    }),
  };
}

export function parseMusicPatch(body: JsonBody): MusicPatch {
  onlyKeys(body, ["bgm_lufs", "duck", "picked"]);
  if (body.picked !== undefined && body.picked !== null && (typeof body.picked !== "string" || !ID_RE.test(body.picked))) throw new HttpError(400, "picked must be a track id or null");
  return defined({ bgm_lufs: optRange(body, "bgm_lufs", -40, -6), duck: optBool(body, "duck"), picked: body.picked as string | null | undefined });
}

function parseChunks(raw: JsonBody): Record<string, string[] | null> {
  const chunks: Record<string, string[] | null> = {};
  for (const [clipId, lines] of Object.entries(raw)) {
    if (!ID_RE.test(clipId)) throw new HttpError(400, `chunks names an invalid clip id: ${clipId}`);
    if (lines === null) {
      chunks[clipId] = null;
      continue;
    }
    if (!Array.isArray(lines) || !lines.length || lines.length > MAX_CHUNKS || lines.some((l) => typeof l !== "string")) throw new HttpError(400, `chunks.${clipId} must be 1 to ${MAX_CHUNKS} lines of text, or null`);
    const clean = (lines as string[]).map((l) => l.split(/\s+/).filter(Boolean).join(" "));
    if (clean.some((l) => !l || l.length > MAX_CHUNK_CHARS)) throw new HttpError(400, `Each caption chunk is 1 to ${MAX_CHUNK_CHARS} characters`);
    chunks[clipId] = clean;
  }
  return chunks;
}

export function parseEditPatch(body: JsonBody): EditPatch {
  onlyKeys(body, ["voice_lufs", "final_lufs", "final_tp", "captions", "overlay"]);
  const patch: EditPatch = defined({ voice_lufs: optRange(body, "voice_lufs", -24, -8), final_lufs: optRange(body, "final_lufs", -24, -8), final_tp: optRange(body, "final_tp", -6, -0.5) });

  const captions = optObject(body, "captions");
  if (captions) {
    onlyKeys(captions, ["preset", "max_words", "max_chars", "font_px", "y_px", "emphasis", "chunks"]);
    if (captions.preset !== undefined && !(CAPTION_PRESETS as readonly unknown[]).includes(captions.preset)) throw new HttpError(400, `preset must be one of ${CAPTION_PRESETS.join(", ")}`);
    const emphasis = captions.emphasis;
    if (emphasis !== undefined && (!Array.isArray(emphasis) || emphasis.length > 80 || emphasis.some((w) => typeof w !== "string" || !w.trim() || w.length > 40))) {
      throw new HttpError(400, "emphasis must be a list of up to 80 words");
    }
    const chunks = optObject(captions, "chunks");
    patch.captions = defined({
      preset: captions.preset as CaptionPreset | undefined,
      max_words: optRange(captions, "max_words", 1, 8, true),
      max_chars: optRange(captions, "max_chars", 8, 40, true),
      font_px: optRange(captions, "font_px", 36, 96, true),
      y_px: optRange(captions, "y_px", 200, 1700, true),
      emphasis: emphasis === undefined ? undefined : (emphasis as string[]).map((w) => w.trim().toLowerCase()),
      chunks: chunks ? parseChunks(chunks) : undefined,
    });
  }

  const overlay = optObject(body, "overlay");
  if (overlay) {
    exactKeys(overlay, ["enabled"]);
    patch.overlay = { enabled: optBool(overlay, "enabled") };
  }
  return patch;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** `PATCH /api/projects/:key/voice` — `{sts: {enabled?, voice_id?, voice_name?, stability?, similarity?, style?}}` */
export async function patchVoiceRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const patch = parseVoicePatch(await readJsonBody(req));
  const updated = await editProject(app.projectsDir, key, (project) => applyVoicePatch(project, patch), { type: "voice_set", detail: { ...patch.sts } });
  return json(detail(updated.projectDir, updated.project));
}

/** `PATCH /api/projects/:key/music` — `{bgm_lufs?, duck?, picked?}` */
export async function patchMusicRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const patch = parseMusicPatch(await readJsonBody(req));
  const updated = await editProject(app.projectsDir, key, (project) => applyMusicPatch(project, patch), { type: "music_set", detail: { ...patch } });
  return json(detail(updated.projectDir, updated.project));
}

/** `PATCH /api/projects/:key/edit` — loudness targets, caption style and chunks, the overlay switch. */
export async function patchEditRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const patch = parseEditPatch(await readJsonBody(req));
  const { captions, ...rest } = patch;
  const { chunks, ...style } = captions ?? {};
  const updated = await editProject(app.projectsDir, key, (project) => applyEditPatch(project, patch), {
    type: "edit_set",
    detail: { ...rest, ...(captions ? { captions: { ...style, ...(chunks ? { chunks: Object.fromEntries(Object.entries(chunks).map(([id, lines]) => [id, lines?.length ?? null])) } : {}) } } : {}) },
  });
  return json(detail(updated.projectDir, updated.project));
}

/**
 * `POST /api/projects/:key/reveal` — `{file}`: show one of the project's files in Finder.
 * The file is proven to sit inside the project and to exist; nothing else is ever opened.
 */
export async function revealRoute({ req, app, params }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  const { projectDir } = resolveProject(app.projectsDir, key);
  const body = (await readJsonBody(req)) as unknown as RevealBody & JsonBody;
  exactKeys(body, ["file"]);
  if (typeof body.file !== "string" || !body.file || body.file.length > 512 || body.file.includes("\0")) throw new HttpError(400, "file must be a path inside the project");
  let abs: string;
  try {
    abs = assertInsideDir(projectDir, body.file);
  } catch {
    throw new HttpError(403, "That file is outside the project");
  }
  if (!existsSync(abs)) throw new HttpError(404, `Not on disk: ${body.file}`);
  try {
    await app.reveal(abs);
  } catch (err) {
    throw new HttpError(err instanceof RevealUnsupported ? 501 : 500, err instanceof Error ? err.message : "Finder could not be opened");
  }
  return json({ ok: true, file: body.file, abs });
}

export class RevealUnsupported extends Error {}

/** Show a file in Finder (`open -R`). Only macOS has one. */
export async function revealInFinder(abs: string): Promise<void> {
  if (process.platform !== "darwin") throw new RevealUnsupported("Reveal in Finder works on macOS only");
  const proc = Bun.spawn(["/usr/bin/open", "-R", abs], { stdout: "ignore", stderr: "pipe" });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`Finder could not show the file: ${stderr.trim().slice(-200)}`);
}
