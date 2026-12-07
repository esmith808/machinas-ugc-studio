/**
 * Research library routes: one page of a feed, one item in full, the queries that were run,
 * and the cached media. The feeds read only from this cache, which is why they are fast, work
 * offline and need no hole in the Content-Security-Policy.
 */
import { existsSync, statSync } from "node:fs";
import { extname } from "node:path";
import {
  LIBRARY_SORTS,
  type LibraryItemDetail,
  type LibraryItemsResponse,
  type LibraryScrapesResponse,
  type LibrarySort,
  PLATFORMS,
  type Platform,
} from "../../../../../apps/studio/src/lib/contract.ts";
import { MAX_PAGE, toWireItem, toWireScrape } from "../../../../lib/studio/research/library.ts";
import { savedInIndex } from "../../../../lib/studio/research/references.ts";
import { ITEM_ID_RE } from "../../../../lib/studio/research/types.ts";
import { assertInsideDir } from "../../../../lib/studio-media.ts";
import { decodeSafeSegments, fail, HttpError, json, PROJECT_KEY_RE, type RouteContext } from "../http.ts";
import { MEDIA_TYPES, streamFile } from "../media.ts";

const SCRAPE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const MAX_QUERY_CHARS = 120;

function platformParam(raw: string | null): Platform | null {
  if (raw === null) return null;
  if (!PLATFORMS.includes(raw as Platform)) throw new HttpError(400, `platform must be one of ${PLATFORMS.join(", ")}`);
  return raw as Platform;
}

function numberParam(url: URL, name: string, max: number): number | null {
  const raw = url.searchParams.get(name);
  if (raw === null) return null;
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `${name} must be a number between 0 and ${max}`);
  return n;
}

/** Decode an item id from a path segment (`tiktok%3A7705…` or `tiktok:7705…`). */
export function decodeItemId(raw: string): string {
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, "Malformed item id");
  }
  if (!ITEM_ID_RE.test(id)) throw new HttpError(400, "Invalid item id");
  return id;
}

/** `GET /api/library/items?platform&scrape&q&sort&min_lift&min_views&max_s&cursor&limit` */
export function listLibraryItemsRoute({ url, app }: RouteContext): Response {
  const p = url.searchParams;
  const sort = p.get("sort");
  if (sort !== null && !LIBRARY_SORTS.includes(sort as LibrarySort)) throw new HttpError(400, `sort must be one of ${LIBRARY_SORTS.join(", ")}`);
  const scrape = p.get("scrape");
  if (scrape !== null && !SCRAPE_ID_RE.test(scrape)) throw new HttpError(400, "Invalid scrape id");
  const q = p.get("q");
  if (q !== null && q.length > MAX_QUERY_CHARS) throw new HttpError(400, `q must be at most ${MAX_QUERY_CHARS} characters`);
  const cursor = p.get("cursor");
  if (cursor !== null && !/^\d{1,9}$/.test(cursor)) throw new HttpError(400, "Invalid cursor");
  const limit = numberParam(url, "limit", MAX_PAGE);
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) throw new HttpError(400, `limit must be an integer between 1 and ${MAX_PAGE}`);

  const page = app.library.query({
    platform: platformParam(p.get("platform")),
    scrape,
    q,
    sort: sort as LibrarySort | null,
    min_lift: numberParam(url, "min_lift", 1e9),
    min_views: numberParam(url, "min_views", 1e12),
    max_s: numberParam(url, "max_s", 86_400),
    cursor,
    limit,
  });
  const saved = savedInIndex(app.projectsDir);
  const body: LibraryItemsResponse = {
    items: page.rows.map((row) => toWireItem(row, saved.get(row.id) ?? [])),
    next_cursor: page.next_cursor,
    total: page.total,
  };
  return json(body);
}

/** `GET /api/library/items/:id` — the item, its transcript, its teardown, the scrapes that found it. */
export function getLibraryItemRoute({ app, params }: RouteContext): Response {
  const id = decodeItemId(params.id!);
  const row = app.library.get(id);
  if (!row) throw new HttpError(404, `Item not found: ${id}`);
  const body: LibraryItemDetail = {
    item: toWireItem(row, savedInIndex(app.projectsDir).get(id) ?? []),
    transcript: app.library.transcript(id),
    analysis: app.library.analysis(id),
    scrapes: app.library.itemScrapes(id).map(toWireScrape),
  };
  return json(body);
}

/** `GET /api/library/scrapes?project&platform` — the queries run, newest first, with counts and cost. */
export function listLibraryScrapesRoute({ url, app }: RouteContext): Response {
  const project = url.searchParams.get("project");
  if (project !== null && !PROJECT_KEY_RE.test(project)) throw new HttpError(400, "Invalid project key");
  const body: LibraryScrapesResponse = {
    scrapes: app.library.scrapes({ project, platform: platformParam(url.searchParams.get("platform")) }).map(toWireScrape),
  };
  return json(body);
}

/** `GET|HEAD /api/library/media/:platform/:file` — a cached cover, video or proxy, range-streamed. */
export function serveLibraryMedia({ req, app, params }: RouteContext): Response {
  const [platform, file] = decodeSafeSegments(`${params.platform}/${params.file}`);
  if (!PLATFORMS.includes(platform as Platform)) return fail(404, "Unknown platform");
  let abs: string;
  try {
    abs = assertInsideDir(app.library.mediaDir, `${platform}/${file}`);
  } catch {
    return fail(403, "Path escapes the library");
  }
  const type = MEDIA_TYPES[extname(abs).toLowerCase()];
  if (!type) return fail(415, "Not a media file");
  if (!existsSync(abs) || !statSync(abs).isFile()) return fail(404, "Media not found");
  // A cached file never changes under its name, so the browser may keep it for the session.
  return streamFile(req, abs, type, "private, max-age=3600");
}
