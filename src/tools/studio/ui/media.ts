/**
 * Media for the Studio server: contained file resolution and hand-rolled 206 byte-range
 * streaming (Bun ignores Range on Bun.file responses).
 *
 * Every path a browser can name is resolved here and proven to sit inside its project.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import type { FileInfo } from "../../../../apps/studio/src/lib/contract.ts";
import { assertInsideDir } from "../../../lib/studio-media.ts";
import { readProject, type StudioProject } from "../../../lib/studio-project.ts";
import { baseHeaders, decodeId, decodeSafeSegments, fail, HttpError, PROJECT_KEY_RE, type RouteContext } from "./http.ts";

export const MEDIA_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
};

const MAX_TEXT_BYTES = 2 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Range streaming
// ---------------------------------------------------------------------------

export type ParsedRange = { start: number; end: number } | "unsatisfiable" | null;

/**
 * Parse a single `bytes=` range against `total`. Returns null when the header should be
 * ignored (absent, another unit, or multi-range: we answer those with the full file),
 * "unsatisfiable" for a malformed or out-of-bounds bytes range, else inclusive bounds.
 */
export function parseRange(header: string | null, total: number): ParsedRange {
  if (!header) return null;
  const trimmed = header.trim();
  const eq = trimmed.indexOf("=");
  if (eq < 0) return "unsatisfiable";
  if (trimmed.slice(0, eq).trim().toLowerCase() !== "bytes") return null;
  const spec = trimmed.slice(eq + 1).trim();
  if (spec.includes(",")) return null;
  const m = /^(\d*)-(\d*)$/.exec(spec);
  if (!m) return "unsatisfiable";
  const [, a, b] = m;
  if (!a && !b) return "unsatisfiable";
  if (total <= 0) return "unsatisfiable";

  if (!a) {
    const suffix = Number(b);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "unsatisfiable";
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }
  const start = Number(a);
  if (!Number.isSafeInteger(start) || start >= total) return "unsatisfiable";
  let end = b ? Number(b) : total - 1;
  if (!Number.isSafeInteger(end) || end < start) return "unsatisfiable";
  end = Math.min(end, total - 1);
  return { start, end };
}

export function streamFile(req: Request, absPath: string, contentType: string, cache: string): Response {
  const total = statSync(absPath).size;
  const headers = baseHeaders({
    "Accept-Ranges": "bytes",
    "Content-Type": contentType,
    "Cache-Control": cache,
  });
  const file = Bun.file(absPath);
  const head = req.method === "HEAD";
  const range = parseRange(req.headers.get("range"), total);

  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${total}`);
    return new Response(null, { status: 416, headers });
  }
  if (range === null) {
    headers.set("Content-Length", String(total));
    return new Response(head ? null : file, { status: 200, headers });
  }
  const length = range.end - range.start + 1;
  headers.set("Content-Range", `bytes ${range.start}-${range.end}/${total}`);
  headers.set("Content-Length", String(length));
  return new Response(head ? null : file.slice(range.start, range.end + 1), { status: 206, headers });
}

// ---------------------------------------------------------------------------
// Contained resolution
// ---------------------------------------------------------------------------

/** Canonical (symlink-free) directory, so containment checks and reported paths agree. */
export function realDir(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
}

/** Resolve a URL project key to its directory, contained in the projects root. */
export function resolveProject(projectsDir: string, key: string): { projectDir: string; project: StudioProject } {
  if (!PROJECT_KEY_RE.test(key)) throw new HttpError(400, "Invalid project key");
  let read: ReturnType<typeof readProject>;
  try {
    read = readProject(key, { projectsDir });
  } catch {
    throw new HttpError(404, `Project not found: ${key}`);
  }
  const projectDir = realDir(read.projectDir);
  try {
    assertInsideDir(projectsDir, projectDir);
  } catch {
    throw new HttpError(403, "Project outside the projects root");
  }
  return { projectDir, project: read.project };
}

export function mediaUrl(dirName: string, rel: string): string {
  return `/api/media/${encodeURIComponent(dirName)}/${rel.split(/[\\/]/).map(encodeURIComponent).join("/")}`;
}

/** Map a file string from project.json to where it lives and where to stream it. */
export function fileInfo(projectDir: string, dirName: string, file: string): FileInfo {
  const abs = isAbsolute(file) ? resolve(file) : resolve(projectDir, file);
  const rel = relative(projectDir, abs);
  const inside = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  let exists = false;
  let size: number | null = null;
  try {
    const st = statSync(abs);
    exists = st.isFile();
    size = exists ? st.size : null;
  } catch {
    // missing: the UI shows a placeholder
  }
  const servable = inside && exists && Boolean(MEDIA_TYPES[extname(abs).toLowerCase()]);
  return { url: servable ? mediaUrl(dirName, rel.split(sep).join("/")) : null, abs, exists, size };
}

/** Read a text file the project names, only if it stays inside the project. */
export function readProjectText(projectDir: string, file: string | null | undefined): string | null {
  if (!file) return null;
  try {
    const abs = assertInsideDir(projectDir, file);
    if (!existsSync(abs) || !statSync(abs).isFile()) return null;
    if (statSync(abs).size > MAX_TEXT_BYTES) return null;
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

/** `GET|HEAD /api/media/:key/*` — one project file, range-streamed. */
export function serveProjectMedia({ req, app, params, rest }: RouteContext): Response {
  const key = decodeId(params.key!, "project key");
  const segments = decodeSafeSegments(rest);
  const { projectDir } = resolveProject(app.projectsDir, key);
  let abs: string;
  try {
    abs = assertInsideDir(projectDir, segments.join("/"));
  } catch {
    return fail(403, "Path escapes the project");
  }
  const type = MEDIA_TYPES[extname(abs).toLowerCase()];
  if (!type) return fail(415, "Not a media file");
  if (!existsSync(abs) || !statSync(abs).isFile()) return fail(404, "Media not found");
  return streamFile(req, abs, type, "no-cache");
}
