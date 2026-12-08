/**
 * The research library: every scraped pin, TikTok and Reel, cached locally.
 *
 *   upsert(items, scrape)   store a page of results; an item seen twice is one row
 *   query(filter)           one page of a feed: filter, sort, page
 *   get(id)                 one item
 *   mediaPath(id, variant)  where its cover, video or proxy lives on disk
 *   importManifest(dir)     bring a `os studio scout` folder in, once
 *
 * The index is SQLite (`items`, `scrapes`, `scrape_items` in `data/studio.db`); media are plain
 * files under `lanes/ai-videos/research/library/<platform>/`. Both are a cache of what the
 * platforms returned: deleting them loses history, never work.
 */
import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import type {
  GetHookdAdSignals,
  ItemAnalysis,
  LibraryItem,
  LibraryScrape,
  LibrarySort,
  SavedIn,
  ScrapeState,
  Transcript,
} from "../../../../apps/studio/src/lib/contract.ts";
import { PROJECT_ROOT } from "../../env.ts";
import { igNativeId } from "./adapters/instagram.ts";
import { tiktokNativeId } from "./adapters/tiktok.ts";
import { grabFrame } from "./download.ts";
import { hostOf } from "./rows.ts";
import { computeOutlierScores } from "./score.ts";
import { itemId, type NormalizedItem, type Platform, splitItemId } from "./types.ts";

export const DEFAULT_LIBRARY_DIR = resolve(PROJECT_ROOT, "library");

/** The media folder the CLI uses: `STUDIO_LIBRARY_DIR` when set, else the default. */
export function libraryDirPath(): string {
  return process.env.STUDIO_LIBRARY_DIR?.trim() || DEFAULT_LIBRARY_DIR;
}

export const DEFAULT_PAGE = 60;
export const MAX_PAGE = 200;

export type MediaVariant = "thumb" | "media" | "proxy";

export interface ItemRow {
  raw_json: string | null;
  id: string;
  platform: Platform;
  media: "image" | "video";
  canonical_url: string;
  author: string | null;
  author_followers: number | null;
  title: string | null;
  caption: string | null;
  source_domain: string | null;
  published_at: string | null;
  width: number | null;
  height: number | null;
  duration_s: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  outlier_score: number | null;
  creator_lift: number | null;
  engagement_rate: number | null;
  lift_estimated: number;
  remote_thumb: string | null;
  remote_media: string | null;
  thumb_file: string | null;
  media_file: string | null;
  proxy_file: string | null;
  transcript: string | null;
  analysis: string | null;
  first_seen_at: string;
  last_seen_at: string;
}

export interface ScrapeRow {
  credits_used: number | null;
  id: string;
  platform: Platform;
  query: string;
  project_key: string | null;
  job_id: string | null;
  state: ScrapeState;
  requested: number;
  estimate_usd: number;
  cost_usd: number | null;
  run_id: string | null;
  dataset_id: string | null;
  read_offset: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  found: number;
}

export interface ItemFilter {
  platform?: Platform | null;
  scrape?: string | null;
  q?: string | null;
  sort?: LibrarySort | null;
  min_lift?: number | null;
  min_views?: number | null;
  max_s?: number | null;
  cursor?: string | null;
  limit?: number | null;
}

export interface ItemPage {
  rows: ItemRow[];
  total: number;
  next_cursor: string | null;
}

export interface UpsertResult {
  /** Items this call linked to the scrape (or, with no scrape, items new to the library). */
  added: number;
  /** Ids that did not exist in the library before. */
  created: string[];
  ids: string[];
}

export interface ScrapeSpec {
  id?: string;
  platform: Platform;
  query: string;
  project_key?: string | null;
  job_id?: string | null;
  requested?: number;
  estimate_usd?: number;
  state?: ScrapeState;
}

export type ScrapePatch = Partial<Pick<ScrapeRow, "state" | "credits_used" | "cost_usd" | "run_id" | "dataset_id" | "read_offset" | "error" | "finished_at" | "job_id">>;

export interface FilesPatch {
  thumb_file?: string | null;
  media_file?: string | null;
  proxy_file?: string | null;
  width?: number | null;
  height?: number | null;
  duration_s?: number | null;
}

export interface ImportReport {
  dir: string;
  query: string;
  items: number;
  /** Items whose video and proxy were brought into the library's media folder. */
  videos: number;
  scrapes: string[];
}

export interface Library {
  readonly mediaDir: string;
  upsert(items: NormalizedItem[], scrapeId?: string | null): UpsertResult;
  get(id: string): ItemRow | null;
  query(filter?: ItemFilter): ItemPage;
  itemScrapes(id: string): ScrapeRow[];
  scrapes(filter?: { project?: string | null; platform?: Platform | null }): ScrapeRow[];
  getScrape(id: string): ScrapeRow | null;
  scrapeOfJob(jobId: string): ScrapeRow | null;
  /** Start (or restart) a scrape: the same query on the same platform for the same project is one row. */
  openScrape(spec: ScrapeSpec): ScrapeRow;
  updateScrape(id: string, patch: ScrapePatch): void;
  setFiles(id: string, patch: FilesPatch): void;
  transcript(id: string): Transcript | null;
  setTranscript(id: string, transcript: Transcript): void;
  analysis(id: string): ItemAnalysis | null;
  setAnalysis(id: string, analysis: ItemAnalysis): void;
  /** Where a variant belongs on disk, whether or not it is there yet. */
  fileFor(id: string, variant: MediaVariant, ext?: string): { rel: string; abs: string };
  /** The variant's absolute path when it is really on disk, else null. */
  mediaPath(id: string, variant: MediaVariant): string | null;
  importManifest(dir: string): Promise<ImportReport>;
}

export interface LibraryOptions {
  mediaDir?: string;
  now?: () => Date;
}

const SORT_SQL: Record<Exclude<LibrarySort, "seen">, string> = {
  outlier: "i.outlier_score IS NULL, i.outlier_score DESC",
  lift: "i.creator_lift IS NULL, i.creator_lift DESC",
  views: "i.views IS NULL, i.views DESC",
  engagement: "i.engagement_rate IS NULL, i.engagement_rate DESC",
  newest: "i.published_at IS NULL, i.published_at DESC",
};

/** Items with a picture on disk come first in the two default orders, so a feed never opens on blanks. Asked-for sorts stay exact. */
const MEDIA_FIRST = "(i.thumb_file IS NULL AND i.proxy_file IS NULL)";

const SCRAPE_COLUMNS = "s.*, (SELECT COUNT(*) FROM scrape_items si WHERE si.scrape_id = s.id) AS found";

function parseJson<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** `tiktok/7705.proxy.mp4` → `/api/library/media/tiktok/7705.proxy.mp4` */
export function libraryMediaUrl(rel: string | null): string | null {
  if (!rel) return null;
  return `/api/library/media/${rel.split("/").map(encodeURIComponent).join("/")}`;
}

/** A stored row as the browser sees it. Remote URLs never leave the server: the CSP would refuse them. */
export function toWireItem(row: ItemRow, savedIn: SavedIn[] = []): LibraryItem {
  return {
    id: row.id,
    platform: row.platform,
    ...(row.platform === "gethookd" ? { ad: parseJson<GetHookdAdSignals>(row.raw_json) ?? undefined } : {}),
    media: row.media,
    canonical_url: row.canonical_url,
    author: row.author,
    author_followers: row.author_followers,
    title: row.title,
    caption: row.caption,
    source_domain: row.source_domain,
    published_at: row.published_at,
    width: row.width,
    height: row.height,
    duration_s: row.duration_s,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    saves: row.saves,
    outlier_score: row.outlier_score,
    creator_lift: row.creator_lift,
    engagement_rate: row.engagement_rate,
    lift_estimated: row.lift_estimated === 1,
    thumb_url: libraryMediaUrl(row.thumb_file),
    media_url: libraryMediaUrl(row.media_file),
    proxy_url: libraryMediaUrl(row.proxy_file),
    has_transcript: row.transcript !== null,
    has_analysis: row.analysis !== null,
    first_seen_at: row.first_seen_at,
    last_seen_at: row.last_seen_at,
    saved_in: savedIn,
  };
}

export function toWireScrape(row: ScrapeRow): LibraryScrape {
  return {
    id: row.id,
    platform: row.platform,
    query: row.query,
    project_key: row.project_key,
    job_id: row.job_id,
    state: row.state,
    requested: row.requested,
    found: row.found,
    credits_used: row.credits_used,
    estimate_usd: row.estimate_usd,
    cost_usd: row.cost_usd,
    error: row.error,
    created_at: row.created_at,
    finished_at: row.finished_at,
  };
}

/** Put `src` at `dest` without a second copy on disk when the filesystem allows a hard link. */
function placeFile(src: string, dest: string): void {
  if (existsSync(dest)) return;
  mkdirSync(dirname(dest), { recursive: true });
  try {
    linkSync(src, dest);
  } catch {
    copyFileSync(src, dest);
  }
}

interface ManifestItem {
  platform?: string;
  canonical_url?: string;
  cdn_video_url?: string | null;
  author?: string;
  author_followers?: number | null;
  caption?: string;
  duration_s?: number | null;
  published_at?: string | null;
  metrics?: { views?: number; likes?: number; comments?: number; shares?: number; saves?: number };
  local_file?: string | null;
  proxy_file?: string | null;
}

export function createLibrary(db: Database, options: LibraryOptions = {}): Library {
  const mediaDir = resolve(options.mediaDir ?? DEFAULT_LIBRARY_DIR);
  const now = options.now ?? (() => new Date());
  const stamp = () => now().toISOString();

  const itemOf = db.query("SELECT * FROM items WHERE id = ?");
  const exists = db.query("SELECT 1 AS one FROM items WHERE id = ?");
  const insertItem = db.query(
    `INSERT INTO items (id, platform, media, canonical_url, author, author_followers, title, caption, source_domain,
       published_at, width, height, duration_s, views, likes, comments, shares, saves,
       outlier_score, creator_lift, engagement_rate, lift_estimated, remote_thumb, remote_media, raw_json,
       first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       canonical_url = excluded.canonical_url,
       author = COALESCE(excluded.author, items.author),
       author_followers = COALESCE(excluded.author_followers, items.author_followers),
       title = COALESCE(excluded.title, items.title),
       caption = COALESCE(excluded.caption, items.caption),
       source_domain = COALESCE(excluded.source_domain, items.source_domain),
       published_at = COALESCE(excluded.published_at, items.published_at),
       width = COALESCE(items.width, excluded.width),
       height = COALESCE(items.height, excluded.height),
       duration_s = COALESCE(items.duration_s, excluded.duration_s),
       views = excluded.views, likes = excluded.likes, comments = excluded.comments,
       shares = excluded.shares, saves = excluded.saves,
       outlier_score = excluded.outlier_score, creator_lift = excluded.creator_lift,
       engagement_rate = excluded.engagement_rate, lift_estimated = excluded.lift_estimated,
       remote_thumb = COALESCE(excluded.remote_thumb, items.remote_thumb),
       remote_media = COALESCE(excluded.remote_media, items.remote_media),
       raw_json = excluded.raw_json,
       last_seen_at = excluded.last_seen_at`,
  );
  const linkItem = db.query(
    `INSERT OR IGNORE INTO scrape_items (scrape_id, item_id, rank)
     VALUES (?, ?, (SELECT COUNT(*) FROM scrape_items WHERE scrape_id = ?) + 1)`,
  );
  const scrapeOf = db.query(`SELECT ${SCRAPE_COLUMNS} FROM scrapes s WHERE s.id = ?`);

  const get = (id: string) => (itemOf.get(id) as ItemRow | null) ?? null;
  const getScrape = (id: string) => (scrapeOf.get(id) as ScrapeRow | null) ?? null;

  const fileFor: Library["fileFor"] = (id, variant, ext) => {
    const parts = splitItemId(id);
    if (!parts) throw new Error(`Not a library item id: ${id}`);
    const suffix = variant === "thumb" ? ".jpg" : variant === "proxy" ? ".proxy.mp4" : ext ? `.full${ext}` : ".mp4";
    const rel = `${parts.platform}/${parts.nativeId}${suffix}`;
    return { rel, abs: join(mediaDir, rel) };
  };

  const setFiles: Library["setFiles"] = (id, patch) => {
    const sets: string[] = [];
    const args: Array<string | number | null> = [];
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      sets.push(`${key} = ?`);
      args.push(value);
    }
    if (sets.length) db.query(`UPDATE items SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
  };

  const upsert: Library["upsert"] = (items, scrapeId = null) => {
    const result: UpsertResult = { added: 0, created: [], ids: [] };
    const at = stamp();
    db.transaction(() => {
      for (const item of items) {
        const isNew = exists.get(item.id) === null;
        const scores = item.metrics ? computeOutlierScores(item.metrics, item.author_followers, item.published_at) : null;
        insertItem.run(
          item.id,
          item.platform,
          item.media,
          item.canonical_url,
          item.author,
          item.author_followers,
          item.title,
          item.caption,
          item.source_domain,
          item.published_at,
          item.width,
          item.height,
          item.duration_s,
          item.metrics?.views ?? null,
          item.metrics?.likes ?? null,
          item.metrics?.comments ?? null,
          item.metrics?.shares ?? null,
          item.metrics?.saves ?? null,
          scores?.outlier_score ?? null,
          scores?.creator_lift ?? null,
          scores?.engagement_rate ?? null,
          item.metrics && item.author_followers === null ? 1 : 0,
          item.thumb_url,
          item.media_url,
          JSON.stringify(item.raw),
          at,
          at,
        );
        result.ids.push(item.id);
        if (isNew) result.created.push(item.id);
        if (scrapeId) result.added += linkItem.run(scrapeId, item.id, scrapeId).changes;
        else if (isNew) result.added++;
      }
    })();
    return result;
  };

  const query: Library["query"] = (filter = {}) => {
    const where: string[] = [];
    const args: Array<string | number> = [];
    let from = "items i";
    if (filter.scrape) {
      from += " JOIN scrape_items si ON si.item_id = i.id AND si.scrape_id = ?";
      args.push(filter.scrape);
    }
    if (filter.platform) {
      where.push("i.platform = ?");
      args.push(filter.platform);
    }
    const q = filter.q?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(i.caption LIKE ? ESCAPE '\\' OR i.title LIKE ? ESCAPE '\\' OR i.author LIKE ? ESCAPE '\\')");
      args.push(like, like, like);
    }
    if (filter.min_lift != null) {
      where.push("i.creator_lift >= ?");
      args.push(filter.min_lift);
    }
    if (filter.min_views != null) {
      where.push("i.views >= ?");
      args.push(filter.min_views);
    }
    if (filter.max_s != null) {
      where.push("i.duration_s <= ?");
      args.push(filter.max_s);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const sort = filter.sort ?? "outlier";
    const order = sort === "seen" ? `${MEDIA_FIRST}, ${filter.scrape ? "si.rank" : "i.rowid"}` : `${sort === "outlier" ? `${MEDIA_FIRST}, ` : ""}${SORT_SQL[sort]}, i.rowid`;
    const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(filter.limit ?? DEFAULT_PAGE)));
    const offset = Math.max(0, Math.floor(Number(filter.cursor ?? 0)) || 0);

    const total = (db.query(`SELECT COUNT(*) AS n FROM ${from} ${clause}`).get(...args) as { n: number }).n;
    const rows = db.query(`SELECT i.* FROM ${from} ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit, offset) as ItemRow[];
    return { rows, total, next_cursor: offset + rows.length < total ? String(offset + rows.length) : null };
  };

  const openScrape: Library["openScrape"] = (spec) => {
    const query = spec.query.trim();
    const project = spec.project_key ?? null;
    const prior = spec.id
      ? getScrape(spec.id)
      : (db
          .query(`SELECT ${SCRAPE_COLUMNS} FROM scrapes s WHERE s.platform = ? AND lower(s.query) = lower(?) AND s.project_key IS ?`)
          .get(spec.platform, query, project) as ScrapeRow | null);
    const state = spec.state ?? "running";
    if (prior) {
      db.query(
        `UPDATE scrapes SET job_id = ?, state = ?, requested = ?, estimate_usd = ?, cost_usd = NULL, run_id = NULL, dataset_id = NULL,
                read_offset = 0, error = NULL, finished_at = NULL WHERE id = ?`,
      ).run(spec.job_id ?? null, state, spec.requested ?? prior.requested, spec.estimate_usd ?? 0, prior.id);
      return getScrape(prior.id)!;
    }
    const id = spec.id ?? `s_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    db.query(
      `INSERT INTO scrapes (id, platform, query, project_key, job_id, state, requested, estimate_usd, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, spec.platform, query, project, spec.job_id ?? null, state, spec.requested ?? 0, spec.estimate_usd ?? 0, stamp());
    return getScrape(id)!;
  };

  const importManifest: Library["importManifest"] = async (dir) => {
    const root = resolve(dir);
    const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as { query?: string; created_at?: string; items?: ManifestItem[] };
    const queryText = manifest.query?.trim() || basename(root);
    const report: ImportReport = { dir: root, query: queryText, items: 0, videos: 0, scrapes: [] };

    const byPlatform = new Map<Platform, Array<{ item: NormalizedItem; source: ManifestItem }>>();
    for (const source of manifest.items ?? []) {
      const platform = source.platform === "tiktok" || source.platform === "ig" ? source.platform : null;
      const url = source.canonical_url;
      if (!platform || !url) continue;
      const id = itemId(platform, platform === "tiktok" ? tiktokNativeId(url) : igNativeId(url));
      if (!id) continue;
      const m = source.metrics ?? {};
      const item: NormalizedItem = {
        id,
        platform,
        media: "video",
        canonical_url: url,
        author: source.author ?? null,
        author_followers: source.author_followers ?? null,
        title: null,
        caption: source.caption || null,
        source_domain: hostOf(url),
        published_at: source.published_at ?? null,
        width: null,
        height: null,
        duration_s: source.duration_s ?? null,
        metrics: { views: m.views ?? 0, likes: m.likes ?? 0, comments: m.comments ?? 0, shares: m.shares ?? 0, saves: m.saves ?? 0 },
        thumb_url: null,
        media_url: source.cdn_video_url ?? null,
        raw: { imported_from: root, ...source },
      };
      const list = byPlatform.get(platform) ?? [];
      list.push({ item, source });
      byPlatform.set(platform, list);
    }

    for (const [platform, entries] of byPlatform) {
      // One row per folder and platform, so importing the same folder again changes nothing.
      const scrapeId = `imp_${basename(root).replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 80)}_${platform}`;
      const scrape = getScrape(scrapeId) ?? openScrape({ id: scrapeId, platform, query: queryText, state: "imported", requested: entries.length });
      db.query("UPDATE scrapes SET state = 'imported', finished_at = COALESCE(finished_at, ?) WHERE id = ?").run(manifest.created_at ?? stamp(), scrape.id);
      upsert(entries.map((e) => e.item), scrape.id);
      report.scrapes.push(scrape.id);
      report.items += entries.length;

      for (const { item, source } of entries) {
        const raw = source.local_file ? join(root, source.local_file) : null;
        const proxy = source.proxy_file ? join(root, source.proxy_file) : null;
        const patch: FilesPatch = {};
        if (raw && existsSync(raw)) {
          const target = fileFor(item.id, "media");
          placeFile(raw, target.abs);
          patch.media_file = target.rel;
        }
        if (proxy && existsSync(proxy)) {
          const target = fileFor(item.id, "proxy");
          placeFile(proxy, target.abs);
          patch.proxy_file = target.rel;
        }
        const playable = proxy && existsSync(proxy) ? proxy : raw && existsSync(raw) ? raw : null;
        if (playable) {
          const thumb = fileFor(item.id, "thumb");
          try {
            if (!existsSync(thumb.abs)) await grabFrame(playable, thumb.abs);
            patch.thumb_file = thumb.rel;
          } catch {
            // no cover: the tile shows a placeholder until the video is opened
          }
          report.videos++;
        }
        setFiles(item.id, patch);
      }
    }
    return report;
  };

  return {
    mediaDir,
    upsert,
    get,
    query,
    getScrape,
    openScrape,
    setFiles,
    fileFor,
    importManifest,

    itemScrapes(id) {
      return db
        .query(`SELECT ${SCRAPE_COLUMNS} FROM scrapes s JOIN scrape_items x ON x.scrape_id = s.id WHERE x.item_id = ? ORDER BY s.created_at DESC`)
        .all(id) as ScrapeRow[];
    },

    scrapes(filter = {}) {
      const where: string[] = [];
      const args: string[] = [];
      if (filter.platform) {
        where.push("s.platform = ?");
        args.push(filter.platform);
      }
      // A project sees its own queries and the ones nobody owns (imports, CLI scouts).
      if (filter.project) {
        where.push("(s.project_key = ? OR s.project_key IS NULL)");
        args.push(filter.project);
      }
      return db
        .query(`SELECT ${SCRAPE_COLUMNS} FROM scrapes s ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY s.created_at DESC, s.rowid DESC LIMIT 200`)
        .all(...args) as ScrapeRow[];
    },

    scrapeOfJob(jobId) {
      return (db.query(`SELECT ${SCRAPE_COLUMNS} FROM scrapes s WHERE s.job_id = ?`).get(jobId) as ScrapeRow | null) ?? null;
    },

    updateScrape(id, patch) {
      const sets: string[] = [];
      const args: Array<string | number | null> = [];
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        sets.push(`${key} = ?`);
        args.push(value);
      }
      if (sets.length) db.query(`UPDATE scrapes SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
    },

    transcript(id) {
      return parseJson<Transcript>(get(id)?.transcript ?? null);
    },
    setTranscript(id, transcript) {
      db.query("UPDATE items SET transcript = ? WHERE id = ?").run(JSON.stringify(transcript), id);
    },
    analysis(id) {
      return parseJson<ItemAnalysis>(get(id)?.analysis ?? null);
    },
    setAnalysis(id, analysis) {
      db.query("UPDATE items SET analysis = ? WHERE id = ?").run(JSON.stringify(analysis), id);
    },

    mediaPath(id, variant) {
      const row = get(id);
      const rel = row ? (variant === "thumb" ? row.thumb_file : variant === "proxy" ? row.proxy_file : row.media_file) : null;
      if (!rel) return null;
      const abs = join(mediaDir, rel);
      try {
        return statSync(abs).isFile() ? abs : null;
      } catch {
        return null;
      }
    },
  };
}

/** The extension a full-size image was saved with (`.full.jpg` → `.jpg`). */
export function fullImageExt(file: string): string {
  return extname(file).toLowerCase() || ".jpg";
}
