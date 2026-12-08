/**
 * Where the library meets a project: saving an item onto a board, moving it, removing it,
 * and keeping a saved reference's files and teardown in step with the library.
 *
 * A reference is the only thing a project keeps of an item: a copy of its media under
 * `refs/<board>/` plus the `item_id` handle. Every write goes through `mutateProject()`.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import type { Board, ItemAnalysis, ReferencePatch, SavedIn, Transcript } from "../../../../apps/studio/src/lib/contract.ts";
import { assertInsideDir, probeMedia } from "../../studio-media.ts";
import { listProjects, mutateProject, readProject, type StudioProject, type StudioReference } from "../../studio-project.ts";
import { scaleImage } from "./download.ts";
import { toWireItem, type ItemRow, type Library } from "./library.ts";
import { type NormalizedItem, type Platform, splitItemId } from "./types.ts";

const BOARD_DIRS: readonly Board[] = ["character", "aesthetic", "structure"];
const REF_PREFIX: Record<Platform, string> = { pinterest: "pin", tiktok: "tt", ig: "ig", gethookd: "ad" };

/** A request the references module refuses. `status` is the HTTP status a route answers with. */
export class ReferenceFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Every saved item across every project: `item_id → where it is saved`. */
export function savedInIndex(projectsDir: string): Map<string, SavedIn[]> {
  const index = new Map<string, SavedIn[]>();
  for (const { project } of listProjects({ projectsDir })) {
    for (const ref of project.references) {
      if (!ref.item_id) continue;
      const list = index.get(ref.item_id) ?? [];
      list.push({ project: project.dirName, ref_id: ref.id, board: ref.board });
      index.set(ref.item_id, list);
    }
  }
  return index;
}

function freshRefId(project: StudioProject, item: ItemRow): string {
  const native = splitItemId(item.id)?.nativeId ?? "item";
  const tail = native.replace(/[^A-Za-z0-9]/g, "").slice(-10) || "item";
  const base = `${REF_PREFIX[item.platform]}-${tail}`;
  const taken = new Set(project.references.map((r) => r.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

function copyInto(projectDir: string, src: string | null, rel: string): boolean {
  if (!src) return false;
  const dest = assertInsideDir(projectDir, rel);
  if (existsSync(dest)) return true;
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  return true;
}

export interface SaveResult {
  project: StudioProject;
  projectDir: string;
  ref: StudioReference;
  /** False when the item was already on that board. */
  changed: boolean;
  /** A video whose file is not in the library yet: the caller queues its download. */
  needs_download: boolean;
}

/**
 * Save a library item onto a board. A pin's file is copied in at once; a video that is not
 * downloaded yet is saved by name, and `syncReferenceFiles` fills it in when the download lands.
 * Saving an item that is already in the project moves it to the new board.
 */
export async function saveReference(projectsDir: string, library: Library, key: string, itemId: string, board: Board, actor: string): Promise<SaveResult> {
  const item = library.get(itemId);
  if (!item) throw new ReferenceFailure(404, `Item not found: ${itemId}`);
  if (item.media === "video" && board !== "structure") throw new ReferenceFailure(400, "Videos are saved to the Structure board");
  if (item.media === "image" && board === "structure") throw new ReferenceFailure(400, "Pins are saved to the Character or Aesthetic board");

  let changed = true;
  let needsDownload = false;
  let saved: StudioReference | null = null;
  const updated = await mutateProject(
    key,
    (project) => {
      const existing = project.references.find((r) => r.item_id === itemId);
      if (existing) {
        changed = existing.board !== board;
        existing.board = board;
        saved = existing;
        return;
      }
      const id = freshRefId(project, item);
      const projectDir = readProject(key, { projectsDir }).projectDir;
      const ref: StudioReference = {
        id,
        source: item.canonical_url,
        file: "",
        proxy_file: null,
        duration_s: item.duration_s,
        note: null,
        teardown_file: null,
        picked: false,
        added_at: new Date().toISOString(),
        kind: item.media,
        board,
        item_id: itemId,
        platform: item.platform,
        source_url: item.canonical_url,
      };
      if (item.media === "image") {
        const src = library.mediaPath(itemId, "media") ?? library.mediaPath(itemId, "thumb");
        if (!src) throw new ReferenceFailure(409, "This pin's image is not cached yet");
        ref.file = `refs/${board}/${id}${extname(src).toLowerCase() || ".jpg"}`;
        copyInto(projectDir, src, ref.file);
      } else {
        ref.file = `refs/${board}/${id}.mp4`;
        ref.proxy_file = `refs/${board}/${id}.proxy.mp4`;
        const haveRaw = copyInto(projectDir, library.mediaPath(itemId, "media"), ref.file);
        const haveProxy = copyInto(projectDir, library.mediaPath(itemId, "proxy"), ref.proxy_file);
        needsDownload = !haveRaw || !haveProxy;
      }
      project.references.push(ref);
      saved = ref;
    },
    { projectsDir, event: () => (changed ? { type: "reference_saved", actor, detail: { item_id: itemId, board } } : null) },
  );
  return { project: updated.project, projectDir: updated.projectDir, ref: saved!, changed, needs_download: needsDownload };
}

/** Move a reference to another board, pin it, or note it. */
export async function patchReference(projectsDir: string, key: string, refId: string, patch: ReferencePatch, actor: string) {
  return mutateProject(
    key,
    (project) => {
      const ref = project.references.find((r) => r.id === refId);
      if (!ref) throw new ReferenceFailure(404, `Reference not found: ${refId}`);
      if (patch.board !== undefined) {
        if (ref.kind === "video" && patch.board !== "structure") throw new ReferenceFailure(400, "Videos stay on the Structure board");
        if (ref.kind === "image" && patch.board === "structure") throw new ReferenceFailure(400, "Pins go on the Character or Aesthetic board");
        ref.board = patch.board;
      }
      if (patch.note !== undefined) ref.note = patch.note;
      if (patch.picked !== undefined) ref.picked = patch.picked;
    },
    { projectsDir, event: { type: "reference_updated", actor, detail: { ref_id: refId, ...patch } } },
  );
}

/** True for a path this module wrote: `refs/<board>/…` or the reference's own teardown. */
function ownedFile(rel: string | null, refId: string): rel is string {
  if (!rel) return false;
  if (rel === `refs/${refId}.teardown.md`) return true;
  return BOARD_DIRS.some((board) => rel.startsWith(`refs/${board}/`));
}

/**
 * Remove a reference. Only the copies Studio made under `refs/<board>/` are deleted; a file
 * someone placed by hand anywhere else stays on disk.
 */
export async function removeReference(projectsDir: string, key: string, refId: string, actor: string) {
  let removed: StudioReference | null = null;
  const updated = await mutateProject(
    key,
    (project) => {
      const at = project.references.findIndex((r) => r.id === refId);
      if (at < 0) throw new ReferenceFailure(404, `Reference not found: ${refId}`);
      removed = project.references.splice(at, 1)[0]!;
    },
    { projectsDir, event: { type: "reference_removed", actor, detail: { ref_id: refId } } },
  );
  const ref = removed as StudioReference | null;
  if (ref?.item_id) {
    for (const rel of [ref.file, ref.proxy_file, ref.teardown_file]) {
      if (!ownedFile(rel, ref.id)) continue;
      try {
        const abs = assertInsideDir(updated.projectDir, rel);
        rmSync(abs, { force: true });
        // The board folder goes with its last file; rmdir refuses a folder that still holds anything.
        rmdirSync(dirname(abs));
      } catch {
        // outside the project, already gone, or the folder still has files: nothing more to delete
      }
    }
  }
  return updated;
}

/**
 * After an item's video lands in the library: copy it into every reference that was saved
 * before the download finished. Returns the keys of the projects that changed.
 */
export async function syncReferenceFiles(projectsDir: string, library: Library, itemId: string): Promise<string[]> {
  const item = library.get(itemId);
  if (!item) return [];
  const touched: string[] = [];
  for (const { project, projectDir } of listProjects({ projectsDir })) {
    const waiting = project.references.filter((r) => {
      if (r.item_id !== itemId) return false;
      return [r.file, r.proxy_file].some((rel) => rel && ownedFile(rel, r.id) && !existsSync(join(projectDir, rel)));
    });
    if (!waiting.length) continue;
    for (const ref of waiting) {
      copyInto(projectDir, library.mediaPath(itemId, "media"), ref.file);
      if (ref.proxy_file) copyInto(projectDir, library.mediaPath(itemId, "proxy"), ref.proxy_file);
    }
    await mutateProject(
      project.dirName,
      (p) => {
        for (const ref of p.references) if (ref.item_id === itemId && ref.duration_s === null) ref.duration_s = item.duration_s;
      },
      { projectsDir, event: { type: "reference_media_ready", actor: "studio-jobs", detail: { item_id: itemId } } },
    );
    touched.push(project.dirName);
  }
  return touched;
}

const clockOf = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The teardown as the markdown a project keeps beside its reference. */
export function renderTeardownMarkdown(item: ItemRow, transcript: Transcript | null, analysis: ItemAnalysis): string {
  const ad = item.platform === "gethookd" ? toWireItem(item).ad : null;
  const lines: string[] = [
    `# Teardown — ${item.author ?? item.id}`,
    "",
    `- **Source:** ${item.canonical_url}`,
    ad ? `- **Days active:** ${ad.days_active ?? "–"} · **Uses:** ${ad.used_count ?? "–"} · **GetHookd tier:** ${ad.performance_tier ?? "–"}` : `- **Views:** ${item.views?.toLocaleString("en-US") ?? "–"} · **Lift:** ${item.creator_lift ?? "–"}×${item.lift_estimated ? " (estimated)" : ""} · **Outlier score:** ${item.outlier_score ?? "–"}`,
    `- **Analysed by:** ${analysis.model} on ${analysis.created_at.slice(0, 10)}`,
    "",
    analysis.summary,
    "",
  ];
  // The same three sections, in the same order, as the Research panel.
  if (transcript?.text) lines.push("## Transcript", "", ...(transcript.segments.length ? transcript.segments.map((s) => `- \`${clockOf(s.start)}\` ${s.text}`) : [transcript.text]), "");
  const cell = (text: string) => text.replace(/\s+/g, " ").replace(/\|/g, "\\|");
  lines.push(
    "## Script & Visual Analysis",
    "",
    "### Hook",
    "",
    analysis.hook,
    "",
    "### What's happening",
    "",
    "| Time | Beat | Spoken | Visual | Why |",
    "|---|---|---|---|---|",
    ...analysis.beats.map((b) => `| ${clockOf(b.start_s)}–${clockOf(b.end_s)} | ${cell(b.label)} | ${cell(b.spoken)} | ${cell(b.visual)} | ${cell(b.purpose)} |`),
    "",
    "### Pacing",
    "",
    analysis.pacing,
    "",
    "### Product integration",
    "",
    analysis.product_integration,
    "",
    "## Strengths",
    "",
    ...analysis.strengths.map((s) => `- ${s}`),
    "",
  );
  return lines.join("\n");
}

/** Write the item's teardown beside every reference that points at it, and name the file in project.json. */
export async function writeTeardowns(projectsDir: string, library: Library, itemId: string): Promise<string[]> {
  const item = library.get(itemId);
  const analysis = library.analysis(itemId);
  if (!item || !analysis) return [];
  const markdown = renderTeardownMarkdown(item, library.transcript(itemId), analysis);
  const touched: string[] = [];
  for (const { project, projectDir } of listProjects({ projectsDir })) {
    const refs = project.references.filter((r) => r.item_id === itemId);
    if (!refs.length) continue;
    for (const ref of refs) {
      const file = assertInsideDir(projectDir, `refs/${ref.id}.teardown.md`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, markdown, "utf8");
    }
    await mutateProject(
      project.dirName,
      (p) => {
        for (const ref of p.references) if (ref.item_id === itemId) ref.teardown_file = `refs/${ref.id}.teardown.md`;
      },
      { projectsDir, event: { type: "reference_teardown", actor: "studio-jobs", detail: { item_id: itemId } } },
    );
    touched.push(project.dirName);
  }
  return touched;
}

export interface PinImportReport {
  project: string;
  /** Pins brought into the library and linked to their reference. */
  pins: number;
  scrape: string | null;
}

/**
 * Bring a project's hand-collected Pinterest pins into the library, so they show in the
 * Pinterest feed as saved. A pin scraped by hand has no Pinterest id left, so its id is a
 * hash of the image itself: the same picture in two projects is one item.
 */
export async function importProjectPins(projectsDir: string, library: Library, key: string): Promise<PinImportReport> {
  const { project, projectDir } = readProject(key, { projectsDir });
  const report: PinImportReport = { project: project.dirName, pins: 0, scrape: null };
  const links = new Map<string, string>();
  const items: NormalizedItem[] = [];
  const sources = new Map<string, string>();

  for (const ref of project.references) {
    if (ref.kind !== "image" || ref.platform !== "pinterest" || ref.item_id) continue;
    let abs: string;
    try {
      abs = assertInsideDir(projectDir, ref.file);
    } catch {
      continue;
    }
    if (!existsSync(abs)) continue;
    const id = `pinterest:h${createHash("sha1").update(readFileSync(abs)).digest("hex").slice(0, 20)}`;
    let width: number | null = null;
    let height: number | null = null;
    try {
      const probe = await probeMedia(abs);
      width = probe.width || null;
      height = probe.height || null;
    } catch {
      // an image ffprobe cannot read still gets a tile, at a default shape
    }
    links.set(ref.id, id);
    sources.set(id, abs);
    items.push({
      id,
      platform: "pinterest",
      media: "image",
      canonical_url: ref.source_url ?? "https://www.pinterest.com/",
      author: null,
      author_followers: null,
      title: ref.note ?? ref.id,
      caption: null,
      source_domain: null,
      published_at: null,
      width,
      height,
      duration_s: null,
      metrics: null,
      thumb_url: null,
      media_url: null,
      raw: { imported_from: project.dirName, ref_id: ref.id, file: ref.file },
    });
  }
  if (!items.length) return report;

  const scrapeId = `imp_${project.dirName.slice(0, 80)}_pinterest`;
  const scrape = library.getScrape(scrapeId) ?? library.openScrape({ id: scrapeId, platform: "pinterest", query: `${project.title} moodboard`, state: "imported", requested: items.length });
  library.updateScrape(scrape.id, { state: "imported", finished_at: scrape.finished_at ?? new Date().toISOString() });
  library.upsert(items, scrape.id);
  report.scrape = scrape.id;

  for (const item of items) {
    const src = sources.get(item.id)!;
    const full = library.fileFor(item.id, "media", extname(src).toLowerCase() || ".jpg");
    const thumb = library.fileFor(item.id, "thumb");
    if (!existsSync(full.abs)) {
      mkdirSync(dirname(full.abs), { recursive: true });
      copyFileSync(src, full.abs);
    }
    let thumbRel: string | null = null;
    try {
      if (!existsSync(thumb.abs)) await scaleImage(src, thumb.abs);
      thumbRel = thumb.rel;
    } catch {
      // the feed falls back to the full-size file
    }
    library.setFiles(item.id, { media_file: full.rel, thumb_file: thumbRel });
  }

  await mutateProject(
    project.dirName,
    (p) => {
      for (const ref of p.references) {
        const id = links.get(ref.id);
        if (id && !ref.item_id) {
          ref.item_id = id;
          report.pins++;
        }
      }
    },
    { projectsDir, event: { type: "references_linked", actor: "studio-library", detail: { pins: links.size } } },
  );
  return report;
}
