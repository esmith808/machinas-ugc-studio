/**
 * The door to the montage engine (`montage.py`, beside this file).
 *
 *   plan(projectDir)        which of the eight stages are cached or stale, and whether the
 *                           converted voice still fits. Builds nothing.
 *   run(projectDir, opts)   build the stale stages, reporting each stage as it goes.
 *
 * The engine is one Python file that reads `project.json` and nothing else, so the job
 * runner, `os studio montage` and a project's own `edit/build_montage.py` shim all cut the
 * same way. Tests hand the job kinds a stand-in for this interface.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { MontageMeasured, MontageStage, MontageStageId, VoiceStatus } from "../../../../apps/studio/src/lib/contract.ts";
import { MONTAGE_STAGES } from "../../../../apps/studio/src/lib/contract.ts";

export const MONTAGE_DIR = dirname(fileURLToPath(import.meta.url));
export const MONTAGE_SCRIPT = join(MONTAGE_DIR, "montage.py");
/** What a project keeps as `edit/build_montage.py`: a few lines that run this engine on it. */
export const PROJECT_SHIM = join(MONTAGE_DIR, "shim.py");

/** The shared overlay templates, by the name the engine reports. */
export const SHARED_TEMPLATES = {
  "captions-native": join(MONTAGE_DIR, "captions-native.html"),
  "captions-cards": join(MONTAGE_DIR, "captions-cards.html"),
} as const;
export type TemplateKind = "project" | keyof typeof SHARED_TEMPLATES;

/**
 * The template that draws a project's overlay: its own file when it has one, else the shared
 * layer for its style. The same rule as `Build.template()` in `montage.py`, so the preview
 * frame shows the page the build will render.
 */
export function overlayTemplate(projectDir: string, overlay: { enabled: boolean; file: string }): { kind: TemplateKind; file: string } {
  if (overlay.file) {
    const own = resolve(projectDir, overlay.file);
    const rel = relative(projectDir, own);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel) && existsSync(own) && statSync(own).isFile()) return { kind: "project", file: own };
  }
  const kind = overlay.enabled ? "captions-cards" : "captions-native";
  return { kind, file: SHARED_TEMPLATES[kind] };
}

export interface MontagePlan {
  /** Why nothing can be built yet; null when a build can start. */
  problem: string | null;
  stages: MontageStage[];
  voice: VoiceStatus;
  template: TemplateKind;
  measured: MontageMeasured;
}

export interface MontageEvent {
  stage: MontageStageId | "build";
  state: "cached" | "running" | "done" | "failed";
  /** 0..1 through the stage. */
  progress: number;
  message: string;
}

export interface MontageResult {
  /** Stages that ran, in order. */
  ran: MontageStageId[];
  cached: MontageStageId[];
  /** Seconds of the cut, from the timeline; null before the timeline stage has run. */
  duration: number | null;
  captions: number;
  measured: MontageMeasured;
}

export interface MontageRunOptions {
  /** Read a selection snapshot and isolate its work and final directories. */
  exportDir?: string;
  /** The stages to bring up to date. Default: all eight. */
  stages?: readonly MontageStageId[];
  /** Ignore every cache, the transcripts included. */
  fresh?: boolean;
  /** Stop the audio stage after the clean voice track. */
  voiceOnly?: boolean;
  /** Never call ElevenLabs: fail when the converted voice is out of date. Default true. */
  offline?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: MontageEvent) => void;
}

export interface MontageEngine {
  plan(projectDir: string): Promise<MontagePlan>;
  run(projectDir: string, options?: MontageRunOptions): Promise<MontageResult>;
}

/** The engine refused or a stage failed. `stage` is where it stopped. */
export class MontageError extends Error {
  constructor(
    message: string,
    readonly stage: MontageStageId | "build" = "build",
  ) {
    super(message);
  }
}

export interface PythonMontageOptions {
  /** Default `python3`. */
  python?: string;
  script?: string;
  /** Added to the engine's environment (tests point it at a fake whisper). */
  env?: Record<string, string>;
}

const isStage = (value: unknown): value is MontageStageId => typeof value === "string" && (MONTAGE_STAGES as readonly string[]).includes(value);

function templateKind(name: unknown): TemplateKind {
  if (name === "captions-native.html") return "captions-native";
  if (name === "captions-cards.html") return "captions-cards";
  return "project";
}

function parseEvent(line: string): (MontageEvent & { result?: MontageResult }) | null {
  if (!line.startsWith("{")) return null;
  try {
    const raw = JSON.parse(line) as Record<string, unknown>;
    if (typeof raw.stage !== "string" || typeof raw.state !== "string") return null;
    if (raw.stage !== "build" && !isStage(raw.stage)) return null;
    return {
      stage: raw.stage as MontageEvent["stage"],
      state: raw.state as MontageEvent["state"],
      progress: typeof raw.progress === "number" ? raw.progress : 0,
      message: typeof raw.message === "string" ? raw.message : "",
      result: raw.result as MontageResult | undefined,
    };
  } catch {
    return null;
  }
}

export function createPythonMontage(options: PythonMontageOptions = {}): MontageEngine {
  const python = options.python ?? "python3";
  const script = options.script ?? MONTAGE_SCRIPT;
  const env = { ...process.env, ...options.env, PYTHONUNBUFFERED: "1" };
  /** One run per project at a time: two builds would write the same working files. */
  const busy = new Map<string, Promise<unknown>>();
  const inTurn = <T>(projectDir: string, work: () => Promise<T>): Promise<T> => {
    const turn = (busy.get(projectDir) ?? Promise.resolve()).then(work, work);
    const settled = turn.catch(() => {});
    busy.set(projectDir, settled);
    void settled.then(() => {
      if (busy.get(projectDir) === settled) busy.delete(projectDir);
    });
    return turn;
  };

  return {
    async plan(projectDir) {
      const proc = Bun.spawn([python, script, "--project", projectDir, "--plan"], { stdout: "pipe", stderr: "pipe", env });
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      if (code !== 0) throw new MontageError(stderr.trim().replace(/^montage:\s*/, "") || `The montage engine exited with ${code}`);
      const raw = JSON.parse(stdout) as { problem: string | null; stages: MontageStage[]; voice: VoiceStatus; template: string; measured?: MontageMeasured };
      return {
        problem: raw.problem,
        stages: raw.stages.map(({ id, state, built_at, seconds }) => ({ id, state, built_at: built_at ?? null, seconds: seconds ?? null })),
        voice: raw.voice,
        template: templateKind(raw.template),
        measured: raw.measured ?? {},
      };
    },

    run(projectDir, run = {}) {
      return inTurn(projectDir, () => build(projectDir, run));
    },
  };

  async function build(projectDir: string, run: MontageRunOptions): Promise<MontageResult> {
      const args = [python, script, "--project", projectDir, "--events", ...(run.stages ?? [])];
      if (run.exportDir) args.push("--export-dir", run.exportDir);
      if (run.fresh) args.push("--fresh");
      if (run.voiceOnly) args.push("--voice-only");
      if (run.offline ?? true) args.push("--offline");
      if (run.signal?.aborted) throw new MontageError("The build was canceled");

      const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe", env });
      const stop = () => proc.kill("SIGTERM");
      run.signal?.addEventListener("abort", stop, { once: true });

      let result: MontageResult | null = null;
      let failure: MontageError | null = null;
      const stderr = new Response(proc.stderr).text();
      try {
        const decoder = new TextDecoder();
        let pending = "";
        const take = (line: string) => {
          const event = parseEvent(line.trim());
          if (!event) return;
          if (event.state === "failed") failure = new MontageError(event.message || "The build failed", event.stage);
          if (event.stage === "build" && event.state === "done" && event.result) result = event.result;
          const { result: _result, ...plain } = event;
          run.onEvent?.(plain);
        };
        for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
          pending += decoder.decode(chunk, { stream: true });
          let at: number;
          while ((at = pending.indexOf("\n")) >= 0) {
            take(pending.slice(0, at));
            pending = pending.slice(at + 1);
          }
        }
        if (pending.trim()) take(pending);
        const code = await proc.exited;
        if (run.signal?.aborted) throw new MontageError("The build was canceled");
        if (failure) throw failure;
        if (code !== 0 || !result) throw new MontageError((await stderr).trim().replace(/^montage:\s*/, "").slice(-400) || `The montage engine exited with ${code}`);
        return result;
      } finally {
        run.signal?.removeEventListener("abort", stop);
        if (proc.exitCode === null) proc.kill("SIGTERM");
      }
  }
}

/** The end of a project's build log, for the Build panel. Empty before the first build. */
export function readBuildLog(projectDir: string, maxChars = 6000): string {
  const file = join(projectDir, "edit", "work", "build.log");
  if (!existsSync(file)) return "";
  const text = readFileSync(file, "utf8").trimEnd();
  if (text.length <= maxChars) return text;
  const tail = text.slice(text.length - maxChars);
  return tail.slice(tail.indexOf("\n") + 1);
}
