import { randomUUID } from "node:crypto";
import type { GetHookdImportResult } from "../../../../../apps/studio/src/lib/contract.ts";
import { adRows, normalizeGetHookdAd, searchGetHookd } from "../../../../lib/studio/providers/gethookd.ts";
import { cacheThumbs } from "../../../../lib/studio/research/media.ts";
import type { NormalizedItem } from "../../../../lib/studio/research/types.ts";
import { HttpError, json, onlyKeys, PROJECT_KEY_RE, readJsonBody, type RouteContext } from "../http.ts";
import { resolveProject } from "../media.ts";

function storeResults(ctx: RouteContext, project: string, query: string, rows: unknown[], credits: number | null, imported: boolean): Response {
  const { app } = ctx;
  const items = rows.map(normalizeGetHookdAd).filter((row): row is NormalizedItem => row !== null);
  const unique = new Map(items.map(item => [item.id, item]));
  // One row per run keeps the actual credit charge and the search selections attached to that result set.
  const scrape = app.db.transaction(() => {
    const scrape = app.library.openScrape({ id: "gh_" + randomUUID(), platform: "gethookd", query,
      project_key: project, requested: rows.length, state: imported ? "imported" : "succeeded" });
    app.library.upsert([...unique.values()], scrape.id);
    app.library.updateScrape(scrape.id, { finished_at: new Date().toISOString(), credits_used: credits });
    for (const item of unique.values()) {
      if (typeof item.raw.transcript === "string" && !app.library.transcript(item.id)) {
        app.library.setTranscript(item.id, { text: item.raw.transcript, segments: [], language: null, created_at: new Date().toISOString() });
      }
    }
    return scrape;
  })();
  const announce = () => app.bus.publish("library", { scrape_id: scrape.id, added: unique.size });
  announce();
  // Thumbnails can arrive after the search receipt. Saving or downloading an item can fetch its full media independently.
  void cacheThumbs(app.library, [...unique.keys()], { concurrency: 3, fetchers: app.fetchers }).then(announce).catch(() => {});
  const receipt: GetHookdImportResult = { scrape_id: scrape.id, ads: unique.size, skipped: rows.length - items.length, credits_used: credits };
  return json(receipt);
}

function target(ctx: RouteContext, body: Record<string, unknown>): { project: string; query: string } {
  if (typeof body.project !== "string" || !PROJECT_KEY_RE.test(body.project)) throw new HttpError(400, "Invalid project key");
  resolveProject(ctx.app.projectsDir, body.project);
  if (typeof body.query !== "string" || !body.query.trim() || body.query.trim().length > 120) throw new HttpError(400, "Provide a query or import label of 1 to 120 characters");
  return { project: body.project, query: body.query.trim() };
}

export async function searchGetHookdRoute(ctx: RouteContext): Promise<Response> {
  const body = await readJsonBody(ctx.req);
  onlyKeys(body, ["project", "query", "limit", "platform", "format"]);
  const { project, query } = target(ctx, body);
  const limit = body.limit ?? 10;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, "limit must be a whole number from 1 to 100");
  const { format, platform } = body;
  if (format !== undefined && format !== "image" && format !== "video") throw new HttpError(400, "Choose image or video");
  if (platform !== undefined && platform !== "facebook" && platform !== "instagram") throw new HttpError(400, "Choose facebook or instagram");
  ctx.server.timeout(ctx.req, 55);
  let result;
  try {
    result = await searchGetHookd({ query, limit, format, platform }, ctx.req.signal);
  } catch (e) {
    throw new HttpError(502, e instanceof Error ? e.message : "GetHookd search failed");
  }
  const label = [query, platform, format].filter(Boolean).join(" · ");
  return storeResults(ctx, project, label, result.rows, result.credits, false);
}

export async function importGetHookdRoute(ctx: RouteContext): Promise<Response> {
  const body = await readJsonBody(ctx.req, { maxBytes: 4 * 1024 * 1024 });
  onlyKeys(body, ["project", "query", "ads"]);
  const { project, query } = target(ctx, body);
  let rows;
  try {
    rows = adRows(body.ads);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Invalid ad data");
  }
  if (!rows.length || rows.length > 100) throw new HttpError(400, "Import between 1 and 100 GetHookd ad rows at a time");
  if (!rows.some(normalizeGetHookdAd)) throw new HttpError(400, "No importable creative. Include the ad id and media fields with a GetHookd or Meta media URL.");
  return storeResults(ctx, project, query, rows, 0, true);
}
