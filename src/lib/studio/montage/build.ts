/**
 * One montage build of a project, start to finish: run the engine, and when the build
 * reaches `verify` record the finished cut in project.json.
 *
 * A finished cut means the project points at the master, carries its measured length, and
 * remembers the inputs it was built from (`edit.built_from`), which is how the Montage step
 * knows a later edit made it stale. The job (`montage.build`) and the CLI
 * (`os studio montage`) both build through here, so a cut is recorded the same way whoever
 * asked for it.
 */
import type { MontageStageId } from "../../../../apps/studio/src/lib/contract.ts";
import { MONTAGE_STAGES } from "../../../../apps/studio/src/lib/contract.ts";
import { hashEditInputs, mutateProject, readProject } from "../../studio-project.ts";
import type { MontageEngine, MontageEvent, MontageResult } from "./engine.ts";

/** Where the engine writes the master, project-relative. */
export const MASTER_FILE = "final/final.mp4";

export interface BuildOptions {
  projectsDir?: string;
  /** The stages to bring up to date. Default: all eight. */
  stages?: readonly MontageStageId[] | null;
  fresh?: boolean;
  /** Let the engine call ElevenLabs when the converted voice is out of date. Default false. */
  convert?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: MontageEvent) => void;
  /** Who is building, for the project's event log. */
  actor: string;
}

export interface BuildOutcome extends MontageResult {
  /** The master's project-relative path when this build finished a cut; else null. */
  master: string | null;
  /** The project's `updated_at` after the cut was recorded; null when nothing was recorded. */
  updated_at: string | null;
}

export async function buildMontage(engine: MontageEngine, key: string, options: BuildOptions): Promise<BuildOutcome> {
  const { project, projectDir } = readProject(key, { projectsDir: options.projectsDir });
  // What this build reads, fixed now: an edit made while it runs leaves the cut stale.
  const builtFrom = hashEditInputs(project);
  const stages = options.stages?.length ? MONTAGE_STAGES.filter((s) => options.stages!.includes(s)) : [...MONTAGE_STAGES];
  const result = await engine.run(projectDir, { stages, fresh: options.fresh, offline: !options.convert, signal: options.signal, onEvent: options.onEvent });

  const final = stages.includes("verify") ? result.measured.final : null;
  if (!final) return { ...result, master: null, updated_at: null };

  const rebuilt = result.ran.includes("video");
  const updated = await mutateProject(
    key,
    (p) => {
      p.final.raw_file = MASTER_FILE;
      p.final.duration_s = final.duration;
      p.edit.built_from = builtFrom;
      if (rebuilt || !p.final.assembled_at) {
        p.final.assembled_at = new Date().toISOString();
        // A new master has not been watched yet.
        p.final.approved = false;
      }
    },
    { projectsDir: options.projectsDir, event: { type: "montage_built", actor: options.actor, detail: { ran: result.ran, duration_s: final.duration, lufs: final.lufs, tp: final.tp } } },
  );
  return { ...result, master: MASTER_FILE, updated_at: updated.project.updated_at };
}
