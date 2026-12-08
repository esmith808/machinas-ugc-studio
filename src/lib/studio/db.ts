/**
 * Studio's operational database: `data/studio.db` (bun:sqlite, WAL).
 *
 * It holds what is NOT a production decision: the job queue, the cost ledger, small settings,
 * the provider upload cache and the research library index (a cache: deleting it loses
 * history, not work). Everything
 * that describes an ad stays in that ad's `project.json`.
 *
 * The schema moves forward through `MIGRATIONS`, tracked in `PRAGMA user_version`.
 * A migration is appended, never edited.
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PROJECT_ROOT } from "../env.ts";

export const DEFAULT_STUDIO_DB = resolve(PROJECT_ROOT, "data", "studio.db");

/** In-memory database, for tests and one-off runs. */
export const MEMORY_DB = ":memory:";

/** The database the CLI opens: `STUDIO_DB` when set, else `data/studio.db`. */
export function studioDbPath(): string {
  return process.env.STUDIO_DB?.trim() || DEFAULT_STUDIO_DB;
}

const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE jobs (
    id             TEXT PRIMARY KEY,
    kind           TEXT NOT NULL,
    project_key    TEXT,
    step           TEXT,
    state          TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','failed','canceled')),
    input_json     TEXT NOT NULL,
    result_json    TEXT,
    error          TEXT,
    retryable      INTEGER NOT NULL DEFAULT 0,
    progress       REAL NOT NULL DEFAULT 0,
    progress_label TEXT,
    provider       TEXT NOT NULL,
    remote_id      TEXT,
    idem_key       TEXT NOT NULL,
    attempts       INTEGER NOT NULL DEFAULT 0,
    estimate_usd   REAL NOT NULL DEFAULT 0,
    cost_usd       REAL,
    parent_id      TEXT,
    created_at     TEXT NOT NULL,
    started_at     TEXT,
    finished_at    TEXT
  );
  CREATE INDEX jobs_by_state ON jobs (state, created_at);
  CREATE INDEX jobs_by_project ON jobs (project_key, created_at);

  CREATE TABLE ledger (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT NOT NULL,
    provider    TEXT NOT NULL,
    project_key TEXT,
    step        TEXT,
    job_id      TEXT,
    kind        TEXT NOT NULL CHECK (kind IN ('estimate','actual')),
    usd         REAL NOT NULL,
    units       REAL,
    unit        TEXT,
    note        TEXT
  );
  CREATE INDEX ledger_by_project ON ledger (project_key, ts);
  CREATE INDEX ledger_by_job ON ledger (job_id);

  CREATE TABLE kv (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2 — the research library: every scraped pin and video, the queries that found them.
  `
  CREATE TABLE items (
    id               TEXT PRIMARY KEY,
    platform         TEXT NOT NULL CHECK (platform IN ('pinterest','tiktok','ig')),
    media            TEXT NOT NULL CHECK (media IN ('image','video')),
    canonical_url    TEXT NOT NULL,
    author           TEXT,
    author_followers INTEGER,
    title            TEXT,
    caption          TEXT,
    source_domain    TEXT,
    published_at     TEXT,
    width            INTEGER,
    height           INTEGER,
    duration_s       REAL,
    views            INTEGER,
    likes            INTEGER,
    comments         INTEGER,
    shares           INTEGER,
    saves            INTEGER,
    outlier_score    REAL,
    creator_lift     REAL,
    engagement_rate  REAL,
    lift_estimated   INTEGER NOT NULL DEFAULT 0,
    remote_thumb     TEXT,
    remote_media     TEXT,
    thumb_file       TEXT,
    media_file       TEXT,
    proxy_file       TEXT,
    transcript       TEXT,
    analysis         TEXT,
    raw_json         TEXT,
    first_seen_at    TEXT NOT NULL,
    last_seen_at     TEXT NOT NULL
  );
  CREATE INDEX items_by_platform ON items (platform, outlier_score);

  CREATE TABLE scrapes (
    id           TEXT PRIMARY KEY,
    platform     TEXT NOT NULL,
    query        TEXT NOT NULL,
    project_key  TEXT,
    job_id       TEXT,
    state        TEXT NOT NULL CHECK (state IN ('running','succeeded','failed','canceled','imported')),
    requested    INTEGER NOT NULL DEFAULT 0,
    estimate_usd REAL NOT NULL DEFAULT 0,
    cost_usd     REAL,
    run_id       TEXT,
    dataset_id   TEXT,
    read_offset  INTEGER NOT NULL DEFAULT 0,
    error        TEXT,
    created_at   TEXT NOT NULL,
    finished_at  TEXT
  );
  CREATE INDEX scrapes_by_project ON scrapes (project_key, created_at);

  CREATE TABLE scrape_items (
    scrape_id TEXT NOT NULL REFERENCES scrapes(id) ON DELETE CASCADE,
    item_id   TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    rank      INTEGER NOT NULL,
    PRIMARY KEY (scrape_id, item_id)
  );
  CREATE INDEX scrape_items_by_item ON scrape_items (item_id);
  `,
  // 3 — the upload cache: a local file's sha256 → the link the provider gave for it.
  `
  CREATE TABLE uploads (
    sha256      TEXT PRIMARY KEY,
    provider    TEXT NOT NULL,
    url         TEXT NOT NULL,
    mime        TEXT,
    kind        TEXT,
    bytes       INTEGER NOT NULL DEFAULT 0,
    file_name   TEXT,
    uploaded_at TEXT NOT NULL
  );
  `,
  // Rebuild the CHECK constraint and preserve existing items and scrape memberships.
  `
  CREATE TABLE items_next (
    id               TEXT PRIMARY KEY,
    platform         TEXT NOT NULL CHECK (platform IN ('pinterest','tiktok','ig','gethookd')),
    media            TEXT NOT NULL CHECK (media IN ('image','video')),
    canonical_url    TEXT NOT NULL,
    author           TEXT,
    author_followers INTEGER,
    title            TEXT,
    caption          TEXT,
    source_domain    TEXT,
    published_at     TEXT,
    width            INTEGER,
    height           INTEGER,
    duration_s       REAL,
    views            INTEGER,
    likes            INTEGER,
    comments         INTEGER,
    shares           INTEGER,
    saves            INTEGER,
    outlier_score    REAL,
    creator_lift     REAL,
    engagement_rate  REAL,
    lift_estimated   INTEGER NOT NULL DEFAULT 0,
    remote_thumb     TEXT,
    remote_media     TEXT,
    thumb_file       TEXT,
    media_file       TEXT,
    proxy_file       TEXT,
    transcript       TEXT,
    analysis         TEXT,
    raw_json         TEXT,
    first_seen_at    TEXT NOT NULL,
    last_seen_at     TEXT NOT NULL
  );
  INSERT INTO items_next SELECT * FROM items;
  CREATE TEMP TABLE keep_scrape_items AS SELECT * FROM scrape_items;
  DROP TABLE items;
  ALTER TABLE items_next RENAME TO items;
  CREATE INDEX items_by_platform ON items (platform, outlier_score);
  INSERT INTO scrape_items SELECT * FROM keep_scrape_items;
  DROP TABLE keep_scrape_items;
  ALTER TABLE scrapes ADD COLUMN credits_used REAL;
  `,
];

export const STUDIO_DB_VERSION = MIGRATIONS.length;

function migrate(db: Database): void {
  const row = db.query("PRAGMA user_version").get() as { user_version: number } | null;
  const current = row?.user_version ?? 0;
  if (current > MIGRATIONS.length) {
    throw new Error(
      `studio.db is at schema ${current}, newer than this code (${MIGRATIONS.length}). Update the repo before opening it.`,
    );
  }
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}

/** Open (creating and migrating as needed) the Studio database. */
export function openStudioDb(path: string = DEFAULT_STUDIO_DB): Database {
  if (path !== MEMORY_DB) mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

/** Small settings kept beside the tables. Values are JSON. */
export function kvGet<T>(db: Database, key: string): T | null {
  const row = db.query("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | null;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export function kvSet(db: Database, key: string, value: unknown): void {
  db.query("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    JSON.stringify(value),
  );
}
