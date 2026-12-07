/**
 * What the finish kinds share (voice conversion, music, the montage build): their services,
 * the fixed files the montage engine works in, and how an engine event becomes job progress.
 */
import { buildFraction, cutSeconds as cutLength, stageLabel } from "../../../../apps/studio/src/lib/montage.ts";
import type { MontageStageId } from "../../../../apps/studio/src/lib/contract.ts";
import type { StudioProject } from "../../studio-project.ts";
import { type JobContext, JobFailure } from "../jobs.ts";
import { type MontageEngine, MontageError, type MontageEvent } from "../montage/engine.ts";
import { type ElevenLabsClient, ElevenLabsError } from "../providers/elevenlabs.ts";
import { failJob, type GenerateServices } from "./generation.ts";

/** What the finish kinds reach for. Built once per process by `createStudioRuntime()`. */
export interface FinishServices extends GenerateServices {
  elevenlabs: ElevenLabsClient;
  montage: MontageEngine;
}

// The engine's fixed files, project-relative (see `montage.py`).
export const VOICE_CLEAN_FILE = "edit/work/voice_clean.wav";
export const VOICE_CONVERTED_FILE = "edit/work/voice_elevenlabs.mp3";
/** Voice and music at the final level: what the audio stage leaves, and what the master carries. */
export const MIX_FILE = "edit/work/mix.wav";
/** What the converted voice was made from. The engine reads it to tell fresh from stale. */
export const VOICE_RECORD_FILE = "edit/work/voice_elevenlabs.json";

/** Seconds of the cut: what every winner keeps, end to end. */
export function cutSeconds(project: Pick<StudioProject, "sequences">): number {
  return cutLength(project.sequences);
}

/**
 * Report an engine run as job progress: the label names the stage (`audio · Mixing`), which is
 * what the Build panel's pills read, and the fraction covers `from`..`to` of the job.
 */
export function engineProgress(ctx: Pick<JobContext<unknown>, "progress">, stages: readonly MontageStageId[], span: { from: number; to: number } = { from: 0, to: 1 }): (event: MontageEvent) => void {
  return (event) => {
    if (event.stage === "build") return;
    const within = event.state === "running" ? event.progress : event.state === "failed" ? 0 : 1;
    const fraction = span.from + (span.to - span.from) * buildFraction(stages, event.stage, within);
    ctx.progress(fraction, stageLabel(event.stage, event.state === "running" ? event.message : ""));
  };
}

/** In `run`: end the job with words the operator can act on, and whether a retry can help. */
export function failFinish(err: unknown): never {
  if (err instanceof JobFailure) throw err;
  if (err instanceof ElevenLabsError) throw new JobFailure(err.message, err.retryable);
  // A build that stopped can be run again once its reason is fixed (a voice to convert, a winner to lock).
  if (err instanceof MontageError) throw new JobFailure(err.message, true);
  if (err instanceof Error && /ELEVENLABS_API_KEY not set/.test(err.message)) throw new JobFailure(err.message, false);
  failJob(err);
}
