/**
 * The montage build as the Audio and Montage steps see it: stage names, how a build job's
 * progress label names its stage, and caption chunk edits on a loaded timeline.
 *
 * Pure and dependency-free, like `contract.ts`: the server writes the labels this module
 * reads, and the engine (`src/lib/studio/montage/montage.py`) times captions by the same
 * rules `retime()` uses, so what the preview shows is what the next build renders.
 */
import type { CaptionChunks, Edit, Job, MontageMeasured, MontageStage, MontageStageId, MontageTimeline, TimelineCaption, TimelineWord } from "./contract.ts";
import { MONTAGE_STAGES } from "./contract.ts";

export const STAGE_NAMES: Readonly<Record<MontageStageId, string>> = {
  words: "Words",
  cuts: "Cuts",
  timeline: "Timeline",
  overlay: "Overlay",
  audio: "Audio",
  video: "Video",
  proxy: "Proxy",
  verify: "Verify",
};

/** What each stage does, for its tooltip. */
export const STAGE_HINTS: Readonly<Record<MontageStageId, string>> = {
  words: "Word timings of every winner, matched to the caption text",
  cuts: "In and out points, snapped to each take's frames",
  timeline: "Caption chunks and overlay events on the final timeline",
  overlay: "The overlay drawn frame by frame in headless Chrome",
  audio: "Voice, music bed and ducking, mixed to the final level",
  video: "The 1080×1920 master",
  proxy: "A 720p copy for playback",
  verify: "Measures the master and saves one keyframe per clip",
};

/** The stages that only make the mix: what "Preview mix" builds. */
export const MIX_STAGES: readonly MontageStageId[] = ["words", "cuts", "audio"];

/** Share of a full build each stage takes, roughly: the progress bar moves at an even pace. */
const WEIGHT: Readonly<Record<MontageStageId, number>> = { words: 14, cuts: 1, timeline: 1, overlay: 30, audio: 6, video: 36, proxy: 8, verify: 4 };

const SEP = " · ";

/** A build job's progress label: the stage, then what it is doing. */
export function stageLabel(stage: MontageStageId, message: string): string {
  return message ? `${stage}${SEP}${message}` : stage;
}

/** The stage a build job's progress label names; null for any other label. */
export function parseStageLabel(label: string | null | undefined): { stage: MontageStageId; message: string } | null {
  if (!label) return null;
  const [head, ...rest] = label.split(SEP);
  if (!(MONTAGE_STAGES as readonly string[]).includes(head!)) return null;
  return { stage: head as MontageStageId, message: rest.join(SEP) };
}

/** How far a build of `stages` is when `stage` is `progress` (0..1) through. */
export function buildFraction(stages: readonly MontageStageId[], stage: MontageStageId, progress: number): number {
  const order = MONTAGE_STAGES.filter((s) => stages.includes(s));
  const total = order.reduce((n, s) => n + WEIGHT[s], 0);
  const at = order.indexOf(stage);
  if (at < 0 || !total) return 0;
  const before = order.slice(0, at).reduce((n, s) => n + WEIGHT[s], 0);
  return Math.min(1, (before + WEIGHT[stage] * Math.min(1, Math.max(0, progress))) / total);
}

export type PillState = "cached" | "stale" | "running" | "failed";

export interface StagePill {
  id: MontageStageId;
  state: PillState;
  /** What a running stage is doing right now. */
  message: string;
  seconds: number | null;
}

/**
 * The eight pills of the Build panel: the engine's own cached/stale verdict, with the stage a
 * live build job is on shown as running (and the one a failed job stopped at as failed).
 */
export function stagePills(stages: readonly MontageStage[], job: Pick<Job, "state" | "progress_label"> | null): StagePill[] {
  const at = job ? parseStageLabel(job.progress_label) : null;
  return MONTAGE_STAGES.map((id) => {
    const known = stages.find((s) => s.id === id);
    let state: PillState = known?.state ?? "stale";
    let message = "";
    if (job && at?.stage === id) {
      if (job.state === "running" || job.state === "queued") {
        state = "running";
        message = at.message;
      } else if (job.state === "failed") {
        state = "failed";
      }
    }
    return { id, state, message, seconds: known?.seconds ?? null };
  });
}

// ---------------------------------------------------------------------------
// The cut
// ---------------------------------------------------------------------------

/** As much of a clip as its length needs: the winner's trim, on a take or a planned clip. */
export interface CutClip {
  duration_s: number;
  takes: ReadonlyArray<{ picked: boolean; in_s: number | null; out_s: number | null; duration_s: number | null }>;
}

/** Seconds of the cut: what every winner keeps, end to end. Clips without a winner add nothing. */
export function cutSeconds(clips: readonly CutClip[]): number {
  let total = 0;
  for (const clip of clips) {
    const winner = clip.takes.find((t) => t.picked);
    if (!winner) continue;
    total += Math.max(0, (winner.out_s ?? winner.duration_s ?? clip.duration_s) - (winner.in_s ?? 0));
  }
  return Math.round(total * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Caption chunks
// ---------------------------------------------------------------------------

/** The captions of one clip as lines of text, one per chunk. */
export function chunkLines(timeline: Pick<MontageTimeline, "captions">, clipId: string): string[] {
  return timeline.captions.filter((c) => c.clip === clipId).map((c) => c.words.map((w) => w.text).join(" "));
}

const wordsOf = (line: string) => line.split(/\s+/).filter(Boolean);

/** Break chunk `index` before its word `wordIndex`. A break at either end changes nothing. */
export function splitChunk(lines: readonly string[], index: number, wordIndex: number): string[] {
  const words = wordsOf(lines[index] ?? "");
  if (wordIndex <= 0 || wordIndex >= words.length) return [...lines];
  return [...lines.slice(0, index), words.slice(0, wordIndex).join(" "), words.slice(wordIndex).join(" "), ...lines.slice(index + 1)];
}

/** Join chunk `index` with the one after it. */
export function mergeChunk(lines: readonly string[], index: number): string[] {
  if (index < 0 || index >= lines.length - 1) return [...lines];
  return [...lines.slice(0, index), `${lines[index]} ${lines[index + 1]}`, ...lines.slice(index + 2)];
}

/** Reword chunk `index`. Emptying it removes the chunk. */
export function retextChunk(lines: readonly string[], index: number, text: string): string[] {
  const clean = wordsOf(text).join(" ");
  return clean ? lines.map((line, i) => (i === index ? clean : line)) : lines.filter((_, i) => i !== index);
}

/** The word a caret sits after: where Enter breaks a chunk. A caret inside a word breaks after it. */
export function caretWord(text: string, caret: number): number {
  return wordsOf(text.slice(0, Math.max(0, caret))).length;
}

/** What is saved for a clip whose chunks were set by hand. */
export function chunkOverride(captionText: string, lines: readonly string[]): CaptionChunks {
  return { from: captionText, lines: lines.map((l) => wordsOf(l).join(" ")).filter(Boolean) };
}

/** The hand-set chunks of a clip, while they still belong to its caption text. */
export function liveChunks(chunks: Record<string, CaptionChunks> | undefined, clipId: string, captionText: string): string[] | null {
  const own = chunks?.[clipId];
  return own && own.from === captionText && own.lines.length ? own.lines : null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The timeline with one clip's captions regrouped into `lines`, for the live preview.
 *
 * Words keep their spoken times when the lines only move the breaks. A reworded line shares
 * its time span evenly between its words, which is close; the next build re-aligns them to
 * the audio. Chunk times follow the engine: shown 50 ms early, held up to 450 ms, never past
 * the next chunk or the end of the clip.
 */
export function retime(timeline: MontageTimeline, clipId: string, lines: readonly string[]): MontageTimeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  const own = timeline.captions.filter((c) => c.clip === clipId);
  if (!clip || !own.length) return timeline;
  const clipEnd = clip.start + clip.dur;
  const spoken: TimelineWord[] = own.flatMap((c) => c.words);
  const wanted = lines.map(wordsOf).filter((l) => l.length);
  const flat = wanted.flat();

  let timed: TimelineWord[];
  if (flat.length === spoken.length) {
    timed = flat.map((text, i) => ({ ...spoken[i]!, text }));
  } else {
    // A different word count: spread the clip's spoken span over the new words by length.
    const from = spoken[0]!.start;
    const to = spoken.at(-1)!.end;
    const weights = flat.map((w) => w.length + 1);
    const total = weights.reduce((n, w) => n + w, 0) || 1;
    let run = 0;
    timed = flat.map((text, i) => {
      const start = from + ((to - from) * run) / total;
      run += weights[i]!;
      return { text, start: round3(start), end: round3(from + ((to - from) * run) / total) };
    });
  }

  const chunks: TimelineWord[][] = [];
  let at = 0;
  for (const line of wanted) {
    chunks.push(timed.slice(at, at + line.length));
    at += line.length;
  }
  const captions: TimelineCaption[] = chunks.map((words, i) => {
    const start = Math.max(clip.start, words[0]!.start - 0.05);
    const next = i + 1 < chunks.length ? chunks[i + 1]![0]!.start - 0.05 : clipEnd;
    const end = Math.min(next, words.at(-1)!.end + 0.45, clipEnd);
    return { start: round3(start), end: round3(end), clip: clipId, words };
  });

  const first = timeline.captions.findIndex((c) => c.clip === clipId);
  const rest = timeline.captions.filter((c) => c.clip !== clipId);
  return { ...timeline, captions: [...rest.slice(0, first), ...captions, ...rest.slice(first)] };
}

/**
 * The timeline the preview draws: the last built one, with the project's caption size and
 * height as they are now and every clip's hand-set chunks applied. `captionOf` gives a clip's
 * caption text, which decides whether its hand-set chunks still belong to it.
 */
export function previewTimeline(timeline: MontageTimeline, captions: Edit["captions"], captionOf: (clipId: string) => string | null): MontageTimeline {
  let next: MontageTimeline = { ...timeline, style: { ...timeline.style, font_px: captions.font_px, y_px: captions.y_px } };
  for (const clip of timeline.clips) {
    const text = captionOf(clip.id);
    const lines = text === null ? null : liveChunks(captions.chunks, clip.id, text);
    if (lines) next = retime(next, clip.id, lines);
  }
  return next;
}

/** The caption on screen at `t`; -1 between captions. */
export function captionAt(timeline: Pick<MontageTimeline, "captions">, t: number): number {
  return timeline.captions.findIndex((c) => t >= c.start && t < c.end);
}

/** The clip playing at `t` on the final timeline, and how far into it. */
export function clipAt(timeline: Pick<MontageTimeline, "clips">, t: number): { index: number; offset: number } | null {
  const index = timeline.clips.findIndex((c) => t >= c.start && t < c.start + c.dur);
  if (index < 0) return null;
  return { index, offset: t - timeline.clips[index]!.start };
}

// ---------------------------------------------------------------------------
// Waveforms and levels
// ---------------------------------------------------------------------------

/** The loudest sample in each of `buckets` equal slices: what a waveform draws. 0..1. */
export function peaksOf(samples: ArrayLike<number>, buckets: number): number[] {
  const n = Math.max(1, Math.floor(buckets));
  const size = samples.length / n;
  if (!samples.length) return Array.from({ length: n }, () => 0);
  const peaks: number[] = [];
  for (let b = 0; b < n; b++) {
    const from = Math.floor(b * size);
    const to = Math.max(from + 1, Math.floor((b + 1) * size));
    let peak = 0;
    for (let i = from; i < to && i < samples.length; i++) {
      const v = Math.abs(samples[i]!);
      if (v > peak) peak = v;
    }
    peaks.push(Math.min(1, peak));
  }
  return peaks;
}

/** A level in dB as a linear gain: how the browser previews a LUFS offset. */
export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

/** Where a level sits on a meter that runs from `floor` to 0 dB, as 0..1. */
export function meterPosition(db: number, floor = -36): number {
  return Math.min(1, Math.max(0, (db - floor) / -floor));
}

/** Seconds of speech → ElevenLabs credits. Speech-to-Speech is billed by the minute of audio. */
export const STS_CREDITS_PER_MINUTE = 1000;

export function stsCredits(seconds: number): number {
  return Math.ceil((Math.max(0, seconds) / 60) * STS_CREDITS_PER_MINUTE);
}

/**
 * How loud to play the music bed beside the voice in the browser, as a linear gain for the
 * bed with the voice at 1. Each track is moved from the level it was measured at to its
 * target; unmeasured tracks are taken as equally loud. Approximate: no ducking, no limiter.
 */
export function bedPreviewGain(targets: { voice_lufs: number; bgm_lufs: number }, measured: Pick<MontageMeasured, "voice_lufs" | "bgm_lufs"> = {}): number {
  const voiceMove = typeof measured.voice_lufs === "number" ? targets.voice_lufs - measured.voice_lufs : 0;
  const bedMove = typeof measured.bgm_lufs === "number" ? targets.bgm_lufs - measured.bgm_lufs : targets.bgm_lufs - targets.voice_lufs;
  return Math.min(1, Math.max(0, dbToGain(bedMove - voiceMove)));
}

/** A loudness within this many LU of its target is on target. */
export const LUFS_TOLERANCE = 1;
/** Encoding to AAC lifts peaks a little: a true peak this far over its limit still passes. */
export const PEAK_ALLOWANCE = 1;

/** Does a measured level meet the project's targets? */
export function levelVerdict(measured: { lufs: number; tp: number }, target: { final_lufs: number; final_tp: number }): { lufs: boolean; tp: boolean } {
  return { lufs: Math.abs(measured.lufs - target.final_lufs) <= LUFS_TOLERANCE, tp: measured.tp <= target.final_tp + PEAK_ALLOWANCE };
}

const signed = (n: number) => n.toFixed(1).replace("-", "−");

/** A level the way a meter prints it: `−14.0 LUFS`. */
export function lufsText(n: number): string {
  return `${signed(n)} LUFS`;
}

/** The measured facts of a master on one line: `1080×1920 · 30 fps · 45.50 s · −14.0 LUFS / −1.9 dBTP`. */
export function masterLine(final: NonNullable<MontageMeasured["final"]>): string {
  return `${final.width}×${final.height} · ${Number(final.fps.toFixed(2))} fps · ${final.duration.toFixed(2)} s · ${lufsText(final.lufs)} / ${signed(final.tp)} dBTP`;
}
