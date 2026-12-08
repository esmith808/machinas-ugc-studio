/**
 * One Studio process's working parts, wired together: the database, the event bus, the
 * ledger, the research library, the providers and the job runner with every kind registered.
 *
 * The server, the `os studio job` door and the scout facade all build this, so a job runs
 * the same way wherever it was started.
 */
import type { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getProjectsRoot } from "../studio-project.ts";
import { MEMORY_DB, openStudioDb } from "./db.ts";
import { createEventBus, type StudioEventBus } from "./events.ts";
import { type AnyJobKind, createJobRunner, type JobLane, type JobRunner } from "./jobs.ts";
import type { FinishServices } from "./kinds/finish.ts";
import type { GenerateServices } from "./kinds/generation.ts";
import { finishJobKinds, generateJobKinds, researchJobKinds, STUDIO_JOB_KINDS } from "./kinds/index.ts";
import type { ResearchServices } from "./kinds/services.ts";
import { createLedger, type Ledger } from "./ledger.ts";
import { localMediaTools, type MediaTools } from "./media-tools.ts";
import { createPythonMontage, type MontageEngine } from "./montage/engine.ts";
import { type ApifyClient, createApifyClient, resolveApifyToken } from "./providers/apify.ts";
import { type AssistClient, createAssist, resolveVidlabKey } from "./providers/assist.ts";
import { createGenerationProvider, generationProvider, resolveKieKey } from "./providers/generation-provider.ts";
import { createElevenLabs, type ElevenLabsClient, resolveCreditRate, resolveElevenLabsKey } from "./providers/elevenlabs.ts";
import { type VidlabClient } from "./providers/vidlab.ts";
import { createLibrary, type Library } from "./research/library.ts";
import type { MediaFetchers } from "./research/media.ts";
import { localWhisper, type Transcriber } from "./research/transcribe.ts";

export interface StudioRuntimeOptions {
  /** Jobs, ledger and library index. Defaults to an in-memory database. */
  dbPath?: string;
  projectsDir?: string;
  /** Where library media is kept. Defaults to a scratch folder unless a real database is named. */
  libraryDir?: string;
  /** Replaces the whole kind list (tests). Default: every built-in kind. */
  kinds?: readonly AnyJobKind[];
  /** Added to the built-in kinds. */
  extraKinds?: readonly AnyJobKind[];
  lanes?: Partial<Record<JobLane, number>>;
  apify?: ApifyClient;
  assist?: AssistClient;
  /**
   * The generation provider. Tests pass one pointed at a fake server; the function form is
   * given this runtime's database, which holds the upload cache.
   */
  vidlab?: VidlabClient | ((db: Database) => VidlabClient);
  /** ffmpeg work (proxies, thumbnails, the voice). Tests pass a stand-in. */
  media?: MediaTools;
  /**
   * The voice provider. Tests pass one pointed at a fake server; the function form is given
   * the folder voice samples are kept in.
   */
  elevenlabs?: ElevenLabsClient | ((previewDir: string) => ElevenLabsClient);
  /** The montage engine. Tests pass a stand-in. */
  montage?: MontageEngine;
  transcriber?: Transcriber;
  fetchers?: Partial<MediaFetchers>;
  scrapePollMs?: number;
  autoDownload?: number;
}

export interface StudioRuntime {
  db: Database;
  bus: StudioEventBus;
  ledger: Ledger;
  library: Library;
  runner: JobRunner;
  /** Catalogue, balance, uploads and generations. */
  vidlab: VidlabClient;
  /** Voices, their samples, credits and Speech-to-Speech. */
  elevenlabs: ElevenLabsClient;
  /** The montage engine: plans and builds. */
  montage: MontageEngine;
  projectsDir: string;
  /** The stand-ins for the CDN and yt-dlp this runtime was given (tests), if any. */
  fetchers: Partial<MediaFetchers> | undefined;
  close(): void;
}

export function createStudioRuntime(options: StudioRuntimeOptions = {}): StudioRuntime {
  const dbPath = options.dbPath ?? MEMORY_DB;
  const projectsDir = getProjectsRoot(options.projectsDir);
  const db = openStudioDb(dbPath);
  const bus = createEventBus();
  const ledger = createLedger(db, { bus });
  // A throwaway database must never write media into the real library folder.
  const library = createLibrary(db, { mediaDir: options.libraryDir ?? (dbPath === MEMORY_DB ? join(tmpdir(), `machina-studio-library-${process.pid}`) : undefined) });

  let runner: JobRunner | null = null;
  const provider = generationProvider();
  const assist = options.assist ?? createAssist({ provider, apiKey: provider === "kie" ? resolveKieKey : resolveVidlabKey });
  const transcriber = options.transcriber ?? localWhisper;
  // The upload cache lives in this database, so a hero is sent to VidLab once per content.
  const vidlab = typeof options.vidlab === "function" ? options.vidlab(db) : (options.vidlab ?? createGenerationProvider(db));
  const generate: GenerateServices = { db, bus, projectsDir, vidlab, assist, transcriber, media: options.media ?? localMediaTools, runner: () => runner };
  // Voice samples are a cache like the library's media, and live beside it.
  const previewDir = join(library.mediaDir, "voices");
  const elevenlabs = typeof options.elevenlabs === "function" ? options.elevenlabs(previewDir) : (options.elevenlabs ?? createElevenLabs({ apiKey: resolveElevenLabsKey, previewDir, usdPerThousandCredits: resolveCreditRate() }));
  const montage = options.montage ?? createPythonMontage();
  const finish: FinishServices = { ...generate, elevenlabs, montage };
  const services: ResearchServices = {
    db,
    bus,
    ledger,
    library,
    projectsDir,
    apify: options.apify ?? createApifyClient({ token: resolveApifyToken }),
    assist,
    transcriber,
    fetchers: options.fetchers,
    runner: () => runner,
    pollMs: options.scrapePollMs,
    autoDownload: options.autoDownload,
  };
  const kinds = options.kinds ?? [...STUDIO_JOB_KINDS, ...researchJobKinds(services), ...generateJobKinds(generate), ...finishJobKinds(finish), ...(options.extraKinds ?? [])];
  runner = createJobRunner({ db, bus, ledger, kinds, lanes: options.lanes });

  return {
    db,
    bus,
    ledger,
    library,
    runner,
    vidlab,
    elevenlabs,
    montage,
    projectsDir,
    fetchers: options.fetchers,
    close() {
      runner?.stop();
      db.close();
    },
  };
}
