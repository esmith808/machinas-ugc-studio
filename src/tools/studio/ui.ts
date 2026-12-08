/**
 * `os studio ui` — the local Studio server.
 *
 * One Bun process on 127.0.0.1 serves the SPA, the JSON API, project media and the live
 * event stream, and runs the job queue. This file is the place to read the whole surface:
 * the route table below has one line per route, and each handler lives in `ui/`.
 *
 *   ui/http.ts            guards, responses, body validators, the route matcher
 *   ui/media.ts           contained file resolution and 206 range streaming
 *   ui/static.ts          the built SPA, its fallback and its CSP
 *   ui/sse.ts             GET /api/events
 *   ui/routes/*.ts        projects, montage, library, jobs, costs, catalog
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadEnv, PROJECT_ROOT } from "../../lib/env.ts";
import { studioDbPath } from "../../lib/studio/db.ts";
import type { AnyJobKind, RecoveryReport } from "../../lib/studio/jobs.ts";
import { libraryDirPath } from "../../lib/studio/research/library.ts";
import { createStudioRuntime, type StudioRuntimeOptions } from "../../lib/studio/runtime.ts";
import { watchProjects } from "../../lib/studio/watch.ts";
import { getProjectsRoot } from "../../lib/studio-project.ts";
import { createRouter, fail, guardRequest, HttpError, type Route, type StudioApp } from "./ui/http.ts";
import { serveProjectMedia } from "./ui/media.ts";
import { listModelsRoute, listVoicesRoute, voicePreviewRoute } from "./ui/routes/catalog.ts";
import { getCostsRoute, putCapsRoute } from "./ui/routes/costs.ts";
import {
  cancelJobRoute,
  createJobRoute,
  getJobRoute,
  listJobKindsRoute,
  listJobsRoute,
  quoteJobRoute,
  retryJobRoute,
} from "./ui/routes/jobs.ts";
import { projectExportsRoute, saveCurrentExportRoute } from "./ui/routes/exports.ts";
import { importGetHookdRoute, searchGetHookdRoute } from "./ui/routes/gethookd.ts";
import { getLibraryItemRoute, listLibraryItemsRoute, listLibraryScrapesRoute, serveLibraryMedia } from "./ui/routes/library.ts";
import { getMontageRoute, patchEditRoute, patchMusicRoute, patchVoiceRoute, revealInFinder, revealRoute, serveOverlayRoute } from "./ui/routes/montage.ts";
import {
  createAssetRoute,
  createProjectRoute,
  deleteReferenceRoute,
  getProjectRoute,
  listProjectsRoute,
  patchAssetRoute,
  patchProjectRoute,
  patchReferenceRoute,
  patchSequenceRoute,
  patchTakeRoute,
  saveReferenceRoute,
} from "./ui/routes/projects.ts";
import { DEFAULT_HEARTBEAT_MS, serveEvents } from "./ui/sse.ts";
import { serveStatic } from "./ui/static.ts";

export { decodeSafeSegments, guardRequest } from "./ui/http.ts";
export { type ParsedRange, parseRange } from "./ui/media.ts";
export { parseAssetCreate, parseAssetPatch, parseProjectPatch, parseReferencePatch, parseSequencePatch, parseTakePatch } from "./ui/routes/projects.ts";

export const DEFAULT_STUDIO_PORT = 7777;
export const STUDIO_HOSTNAME = "127.0.0.1";
export const DEFAULT_DIST_DIR = resolve(PROJECT_ROOT, "apps/studio/dist");

// ---------------------------------------------------------------------------
// THE ROUTE TABLE
//
// Every route passes the same guards first (Host allowlist; Origin on mutations).
// GET also answers HEAD. The first matching line wins. `:key` is the project's folder name.
// ---------------------------------------------------------------------------

export const ROUTES: readonly Route[] = [
  // Projects
  ["GET", "/api/projects", listProjectsRoute],
  ["POST", "/api/projects", createProjectRoute],
  ["GET", "/api/projects/:key", getProjectRoute],
  ["PATCH", "/api/projects/:key", patchProjectRoute],
  ["POST", "/api/projects/:key/assets", createAssetRoute],
  ["PATCH", "/api/projects/:key/assets/:assetId", patchAssetRoute],
  ["PATCH", "/api/projects/:key/sequences/:seqId", patchSequenceRoute],
  ["PATCH", "/api/projects/:key/sequences/:seqId/takes/:takeId", patchTakeRoute],
  ["POST", "/api/projects/:key/references", saveReferenceRoute],
  ["PATCH", "/api/projects/:key/references/:refId", patchReferenceRoute],
  ["DELETE", "/api/projects/:key/references/:refId", deleteReferenceRoute],
  ["GET", "/api/media/:key/*", serveProjectMedia],

  // Voice, music and the montage build (the build itself is a job)
  ["GET", "/api/projects/:key/montage", getMontageRoute],
  ["GET", "/api/projects/:key/exports", projectExportsRoute],
  ["POST", "/api/projects/:key/exports", saveCurrentExportRoute],
  ["GET", "/api/projects/:key/overlay/*", serveOverlayRoute],
  ["PATCH", "/api/projects/:key/voice", patchVoiceRoute],
  ["PATCH", "/api/projects/:key/music", patchMusicRoute],
  ["PATCH", "/api/projects/:key/edit", patchEditRoute],
  ["POST", "/api/projects/:key/reveal", revealRoute],

  // Research library
  ["POST", "/api/library/gethookd/import", importGetHookdRoute],
  ["POST", "/api/library/gethookd/search", searchGetHookdRoute],
  ["GET", "/api/library/items", listLibraryItemsRoute],
  ["GET", "/api/library/items/:id", getLibraryItemRoute],
  ["GET", "/api/library/scrapes", listLibraryScrapesRoute],
  ["GET", "/api/library/media/:platform/:file", serveLibraryMedia],

  // Jobs and events
  ["POST", "/api/jobs/quote", quoteJobRoute],
  ["GET", "/api/jobs/kinds", listJobKindsRoute],
  ["POST", "/api/jobs", createJobRoute],
  ["GET", "/api/jobs", listJobsRoute],
  ["GET", "/api/jobs/:id", getJobRoute],
  ["POST", "/api/jobs/:id/cancel", cancelJobRoute],
  ["POST", "/api/jobs/:id/retry", retryJobRoute],
  ["GET", "/api/events", serveEvents],

  // Costs and the model catalogue
  ["GET", "/api/costs", getCostsRoute],
  ["PUT", "/api/costs/caps", putCapsRoute],
  ["GET", "/api/catalog/models", listModelsRoute],
  ["GET", "/api/catalog/voices", listVoicesRoute],
  ["GET", "/api/catalog/voices/:id/preview", voicePreviewRoute],
];

export interface StudioServerOptions {
  /** Port on 127.0.0.1. 0 picks a free one (tests). Default 7777. */
  port?: number;
  /** Projects root. Defaults to getProjectsRoot() (AI_VIDEOS_PROJECTS_DIR or lanes/ai-videos/projects). */
  projectsDir?: string;
  /** Built SPA directory. Defaults to apps/studio/dist. */
  distDir?: string;
  /**
   * Jobs and ledger database. Defaults to an in-memory one, so a server made in a test or a
   * script never touches (or recovers jobs in) the real `data/studio.db`. The CLI passes
   * `studioDbPath()`.
   */
  dbPath?: string;
  /** Job kinds to register. Defaults to every built-in kind. */
  kinds?: readonly AnyJobKind[];
  /** Where library media is kept. Defaults to a scratch folder; the CLI passes `libraryDirPath()`. */
  libraryDir?: string;
  /** Stand-ins for the providers and local tools the jobs call (tests). */
  services?: Pick<StudioRuntimeOptions, "apify" | "assist" | "vidlab" | "elevenlabs" | "montage" | "media" | "transcriber" | "fetchers" | "scrapePollMs" | "autoDownload">;
  /** Shows a file in Finder. Tests pass a stand-in; the default runs `open -R`. */
  reveal?: (abs: string) => Promise<void>;
  /** Publish a `project` event when a project.json changes on disk. Default true. */
  watch?: boolean;
  /** Milliseconds between SSE heartbeats. Default 15 000. */
  heartbeatMs?: number;
  /** Bun's idle timeout in seconds (default 10). Only tests change it. */
  idleTimeout?: number;
}

export interface StudioServerHandle {
  server: ReturnType<typeof Bun.serve>;
  port: number;
  url: string;
  projectsDir: string;
  /** The server's shared state: bus, ledger and job runner. */
  app: StudioApp;
  /** What boot recovery did with jobs a previous process left behind. */
  recovered: RecoveryReport;
  stop: () => Promise<void>;
}

export function createStudioServer(options: StudioServerOptions = {}): StudioServerHandle {
  const projectsDir = getProjectsRoot(options.projectsDir);
  const distDir = resolve(options.distDir ?? DEFAULT_DIST_DIR);

  const runtime = createStudioRuntime({ dbPath: options.dbPath, projectsDir, libraryDir: options.libraryDir, kinds: options.kinds, ...options.services });
  const { db, bus, ledger, runner, library } = runtime;
  const app: StudioApp = {
    projectsDir,
    distDir,
    db,
    bus,
    ledger,
    runner,
    library,
    vidlab: runtime.vidlab,
    elevenlabs: runtime.elevenlabs,
    montage: runtime.montage,
    reveal: options.reveal ?? revealInFinder,
    fetchers: runtime.fetchers,
    heartbeatMs: options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS,
    streams: new Set(),
  };
  const route = createRouter(ROUTES);

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      hostname: process.env.STUDIO_BIND_HOSTNAME?.trim() || STUDIO_HOSTNAME,
      port: options.port ?? DEFAULT_STUDIO_PORT,
      development: false,
      ...(options.idleTimeout === undefined ? {} : { idleTimeout: options.idleTimeout }),
      async fetch(req, srv) {
        const rejected = guardRequest(req, srv.port ?? 0);
        if (rejected) return rejected;

        const url = new URL(req.url);
        try {
          if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
            const match = route(req.method, url.pathname);
            if (match === null) return fail(404, "Unknown API route");
            if (match === "method-not-allowed") return fail(405, "Method not allowed");
            return await match.handler({ req, url, app, server: srv, params: match.params, rest: match.rest });
          }
          if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "Method not allowed");
          return serveStatic(req, distDir, url.pathname);
        } catch (err) {
          if (err instanceof HttpError) return fail(err.status, err.message, err.extra);
          const message = err instanceof Error ? err.message : String(err);
          if (/Timed out waiting for project lock/.test(message)) return fail(503, message);
          console.error(`[studio ui] ${req.method} ${url.pathname}: ${message}`);
          return fail(500, "Internal error");
        }
      },
    });
  } catch (err) {
    db.close();
    throw err;
  }

  // Only now that the port is ours: pick up what a previous process left behind.
  const recovered = runner.recover();
  const stopWatching = options.watch === false ? () => {} : watchProjects(projectsDir, bus);

  const port = server.port ?? 0;
  return {
    server,
    port,
    url: `http://${STUDIO_HOSTNAME}:${port}`,
    projectsDir,
    app,
    recovered,
    stop: async () => {
      stopWatching();
      runner.stop();
      for (const close of [...app.streams]) close();
      await server.stop(true);
      db.close();
    },
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function formatHelp(): string {
  return [
    "AI UGC Studio — Local Production Dashboard (Research · Script · Images · Clips · Audio · Montage)",
    "",
    "Usage:",
    "  bun run start [-- --port <n>] [-- --open]",
    "",
    "Options:",
    `  --port <n>   Port on 127.0.0.1 (default ${DEFAULT_STUDIO_PORT}, or STUDIO_PORT / PORT env)`,
    "  --open       Open the UI in the default browser",
    "  -h, --help   Show this help message",
    "",
    "Jobs, costs and the research library index are kept in data/studio.db (override with STUDIO_DB);",
    "projects in projects/ (override with AI_VIDEOS_PROJECTS_DIR); library media in library/ (override with STUDIO_LIBRARY_DIR).",
    "First run: bun run setup && bun run start",
  ].join("\n");
}

export async function run(args: string[]): Promise<number> {
  loadEnv();
  const envPort = Number(process.env.STUDIO_PORT || process.env.PORT || "");
  let port = Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535 ? envPort : DEFAULT_STUDIO_PORT;
  let open = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") {
      console.log(formatHelp());
      return 0;
    }
    if (arg === "--open") {
      open = true;
      continue;
    }
    if (arg === "--port" || arg.startsWith("--port=")) {
      const val = arg.includes("=") ? arg.slice("--port=".length) : args[++i];
      const n = Number(val);
      if (!val || !Number.isInteger(n) || n < 1 || n > 65535) {
        console.error("--port requires an integer between 1 and 65535");
        return 1;
      }
      port = n;
      continue;
    }
    console.error(`Unknown option: ${arg}`);
    console.error("Run `bun run start -- --help` for usage.");
    return 1;
  }

  let handle: StudioServerHandle;
  try {
    handle = createStudioServer({ port, dbPath: studioDbPath(), libraryDir: libraryDirPath() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      /EADDRINUSE|in use/i.test(message)
        ? `Port ${port} is already in use. Try: bun run start -- --port ${port + 1}`
        : `Could not start Studio UI: ${message}`,
    );
    return 1;
  }

  console.log(`AI UGC Studio → ${handle.url}`);
  console.log(`Projects: ${handle.projectsDir}`);
  const { reattached, interrupted, requeued } = handle.recovered;
  if (reattached + interrupted + requeued > 0) {
    console.log(`Jobs: ${reattached} re-attached · ${interrupted} interrupted · ${requeued} re-queued`);
  }
  if (!existsSync(join(DEFAULT_DIST_DIR, "index.html"))) {
    console.log("UI not built yet: bun run build");
  }
  console.log("Ctrl+C to stop.");

  if (open) {
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    try {
      Bun.spawn([opener, handle.url], { stdout: "ignore", stderr: "ignore" });
    } catch {
      console.log(`Could not open a browser. Visit ${handle.url}`);
    }
  }

  return await new Promise<number>((resolveExit) => {
    const shutdown = () => {
      process.off("SIGINT", shutdown);
      process.off("SIGTERM", shutdown);
      void handle.stop().finally(() => resolveExit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}
