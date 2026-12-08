import type { ProjectExports } from "../../../../../apps/studio/src/lib/contract.ts";
import { availableExportSize, ExportError, readNamedExports, saveCurrentExport, validExportLabel } from "../../../../lib/studio/montage/exports.ts";
import { decodeId, exactKeys, HttpError, json, readJsonBody, type RouteContext } from "../http.ts";
import { mediaUrl, resolveProject } from "../media.ts";

export function projectExportsRoute({ app, params }: RouteContext): Response {
  const key = decodeId(params.key!, "project key");
  const { projectDir } = resolveProject(app.projectsDir, key);
  try {
    const entries = readNamedExports(projectDir);
    const exports = entries.flatMap(entry => {
      const size = availableExportSize(projectDir, entry.file);
      return size === null ? [] : [{ ...entry, size, url: mediaUrl(key, entry.file) }];
    });
    const body: ProjectExports = { exports, unavailable: entries.length - exports.length };
    return json(body);
  } catch (err) {
    if (err instanceof ExportError) throw new HttpError(err.status, err.message);
    throw err;
  }
}

export async function saveCurrentExportRoute({ app, params, req }: RouteContext): Promise<Response> {
  const key = decodeId(params.key!, "project key");
  resolveProject(app.projectsDir, key);
  const body = await readJsonBody(req);
  exactKeys(body, ["id", "title"]);
  if (typeof body.id !== "string" || typeof body.title !== "string" || !validExportLabel(body.id, body.title)) throw new HttpError(400, "Supply a valid ID and a title of 1–160 characters.");
  if (app.runner.list({ project: key, state: "running" }).some(job => job.kind === "montage.build")) throw new HttpError(409, "The master is being rendered. Save it when the build finishes.");
  try {
    return json(await saveCurrentExport(app.projectsDir, key, body.id, body.title.trim()), 201);
  } catch (err) {
    if (err instanceof ExportError) throw new HttpError(err.status, err.message);
    throw err;
  }
}
