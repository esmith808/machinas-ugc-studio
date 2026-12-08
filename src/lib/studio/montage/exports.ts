/** A project keeps its independently playable cuts in final/exports.json. */
import { randomUUID } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join } from "node:path";
import type { NamedExport } from "../../../../apps/studio/src/lib/contract.ts";
import { assertInsideDir } from "../../studio-media.ts";
import { hashEditInputs, mutateProject, readProject, writeJsonAtomic, type StudioProject } from "../../studio-project.ts";

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;

export class ExportError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export function validExportLabel(id: unknown, title: unknown): boolean {
  return typeof id === "string" && ID.test(id) && typeof title === "string" && title.trim().length > 0 && title.length <= 160;
}

function parentDir(projectDir: string): string {
  const path = join(projectDir, "final");
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new ExportError("The final directory must be inside the project.");
  return assertInsideDir(projectDir, "final");
}

function manifestPath(projectDir: string): string {
  return assertInsideDir(parentDir(projectDir), "exports.json");
}

/** Only ordinary non-hidden path segments below the actual final directory are served. */
function finalPath(projectDir: string, file: string): string {
  const [, ...parts] = file.split("/");
  if (!file.startsWith("final/") || !parts.length || parts.some(part => !part || part.startsWith(".") || /[\\\u0000-\u001f]/.test(part)) || extname(file).toLowerCase() !== ".mp4") {
    throw new ExportError("An export must name a project-relative MP4 inside final/.");
  }
  return assertInsideDir(parentDir(projectDir), parts.join("/"));
}

export function readNamedExports(projectDir: string): NamedExport[] {
  const path = manifestPath(projectDir);
  if (!existsSync(path)) return [];
  try {
    if (!statSync(path).isFile() || statSync(path).size > 4 * 1024 * 1024) throw new Error();
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    if (manifest?.version !== 1 || !Array.isArray(manifest.exports)) throw new Error();
    const ids = new Set<string>();
    return manifest.exports.map((row: NamedExport) => {
      if (!row || !validExportLabel(row.id, row.title) || ids.has(row.id) || typeof row.file !== "string" ||
        !Array.isArray(row.sequence_ids) || !row.sequence_ids.every(id => typeof id === "string")) throw new Error();
      ids.add(row.id);
      return { id: row.id, title: row.title, file: row.file, sequence_ids: row.sequence_ids };
    });
  } catch {
    throw new ExportError("Cannot read final/exports.json. Check its version, entries and unique IDs.");
  }
}

export function availableExportSize(projectDir: string, file: string): number | null {
  try {
    const info = statSync(finalPath(projectDir, file));
    return info.isFile() && info.size > 0 ? info.size : null;
  } catch { return null; }
}

type ExportLabel = Pick<NamedExport, "id" | "title" | "sequence_ids">;

function publishLocked(projectDir: string, entry: ExportLabel, source: string): NamedExport {
  if (!validExportLabel(entry.id, entry.title)) throw new ExportError("Supply a valid export ID and a title of 1–160 characters.", 400);
  const existing = readNamedExports(projectDir);
  const sourcePath = assertInsideDir(projectDir, isAbsolute(source) && existsSync(source) ? realpathSync(source) : source);
  const stat = statSync(sourcePath, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size || extname(sourcePath).toLowerCase() !== ".mp4") throw new ExportError("The finished MP4 is unavailable.");
  const file = "final/exports/" + entry.id + "-" + randomUUID() + ".mp4";
  const destination = finalPath(projectDir, file);
  const next = { id: entry.id, title: entry.title.trim(), file, sequence_ids: [...entry.sequence_ids] };
  const index = existing.findIndex(item => item.id === entry.id);
  if (index < 0) existing.push(next);
  else existing[index] = next;
  mkdirSync(dirname(destination), { recursive: true });
  // A fresh path protects the previous playable version during a rebuild or a failed copy.
  try {
    copyFileSync(sourcePath, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    const after = statSync(sourcePath);
    if (after.size !== stat.size || after.ino !== stat.ino || after.mtimeMs !== stat.mtimeMs) throw new ExportError("The source was being rendered. Save the finished video once the build completes.");
    writeJsonAtomic(manifestPath(projectDir), { version: 1, exports: existing });
  } catch (error) {
    rmSync(destination, { force: true });
    throw error;
  }
  return next;
}

/** Publish only after the engine has verified a finished file. Serializes updates with other project writers. */
export async function publishNamedExport(projectsDir: string, key: string, entry: ExportLabel, verifiedSource: string): Promise<NamedExport> {
  const { projectDir } = readProject(key, { projectsDir });
  const result = await mutateProject(key, () => publishLocked(projectDir, entry, verifiedSource), { projectsDir });
  return result.result;
}

function currentSequences(project: StudioProject, dir: string, source: string): string[] {
  const known = readNamedExports(dir).find(e => e.file === source);
  if (known) return known.sequence_ids;
  if (source !== "final/final.mp4" || project.edit.built_from !== hashEditInputs(project)) return [];
  try {
    const cuts = JSON.parse(readFileSync(assertInsideDir(dir, "edit/work/cuts.json"), "utf8"));
    if (Array.isArray(cuts) && cuts.every(row => typeof row?.id === "string")) return cuts.map(row => row.id);
  } catch { /* Imported masters may have no cuts metadata. */ }
  return [];
}

export async function saveCurrentExport(projectsDir: string, key: string, id: string, title: string): Promise<NamedExport> {
  const { projectDir } = readProject(key, { projectsDir });
  const result = await mutateProject(key, project => {
    const existing = readNamedExports(projectDir).find(entry => entry.id === id);
    if (existing) {
      if (existing.title === title && availableExportSize(projectDir, existing.file) !== null) return existing;
      throw new ExportError("This export ID is already in use.");
    }
    const source = project.final.upscaled_file ?? project.final.raw_file;
    if (!source) throw new ExportError("Build a project master before saving a copy.");
    const abs = isAbsolute(source) && existsSync(source) ? assertInsideDir(parentDir(projectDir), realpathSync(source)) : finalPath(projectDir, source);
    return publishLocked(projectDir, { id, title, sequence_ids: currentSequences(project, projectDir, source) }, abs);
  }, { projectsDir });
  return result.result;
}
