/**
 * What the generate kinds share: their services, and the one loop every VidLab generation
 * goes through (quote → submit capped at the quote → wait → download at once).
 *
 * A job may make several generations (four image variations, a two-model bake-off). Each is
 * a `slot` with a name that is stable for the life of the job, and that is what makes the
 * money rules hold for a batch:
 *  - a slot's `Idempotency-Key` is the job's key plus the slot name, so a POST repeated after
 *    a network error or a restart is the same VidLab job, never a second charge;
 *  - the slot → generation id map is saved the moment an id is known (in the job row for
 *    boot recovery, and in `kv` so a retry after a cancel finds it), because VidLab cannot
 *    cancel a started generation: a retry collects what is already paid for instead of
 *    paying again;
 *  - `max_cost_usd` is the slot's own quote, and a failed slot costs $0.
 */
import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { kvGet, kvSet } from "../db.ts";
import type { StudioEventBus } from "../events.ts";
import { HandleError } from "../handles.ts";
import { type JobContext, JobError, JobFailure, type JobQuoteParts, type JobRunner } from "../jobs.ts";
import type { MediaTools } from "../media-tools.ts";
import type { AssistClient } from "../providers/assist.ts";
import { MODEL_ID_RE } from "../../../../apps/studio/src/lib/contract.ts";
import { type Generation, InputError, type VidlabClient, VidlabError } from "../providers/vidlab.ts";
import type { Transcriber } from "../research/transcribe.ts";
import { readProject, type StudioProject } from "../../studio-project.ts";

/** What the generate kinds reach for. Built once per process by `createStudioRuntime()`. */
export interface GenerateServices {
  db: Database;
  bus: StudioEventBus;
  projectsDir: string;
  vidlab: VidlabClient;
  assist: AssistClient;
  transcriber: Transcriber;
  media: MediaTools;
  /** The runner these kinds are registered in. Null only while it is being built. */
  runner: () => JobRunner | null;
}

export const roundUsd = (usd: number) => Math.round(usd * 10_000) / 10_000;

/** VidLab error codes that mean "the account stops this", not "try again". */
const ACCOUNT_CODES = new Set(["api_wallet_exhausted", "api_key_budget_exhausted", "key_spend_limit_reached", "key_quota_exceeded", "unauthorized", "api_key_required"]);

/** Words for a provider refusal the operator can act on. */
export function explain(err: unknown): string {
  if (err instanceof VidlabError && err.code && ACCOUNT_CODES.has(err.code)) {
    return err.code === "unauthorized" || err.code === "api_key_required" ? "VidLab refused the key: check VIDLAB_API_KEY in .env" : `VidLab stopped this: ${err.message} (add credit at vidlab.ai/credits or raise the key's limits)`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Can a retry of the same request work? */
function retryable(err: unknown): boolean {
  if (err instanceof InputError || err instanceof HandleError) return false;
  if (err instanceof VidlabError) return err.retryable;
  return !/VIDLAB_API_KEY not set/.test(err instanceof Error ? err.message : "");
}

/** In `quote`: a problem the operator must fix becomes a 400 with the reason, not a 500. */
export function refuseQuote(err: unknown): never {
  if (err instanceof JobError) throw err;
  throw new JobError("invalid_input", explain(err));
}

/** In `run`: the same problem ends the job with the reason and whether a retry can help. */
export function failJob(err: unknown): never {
  if (err instanceof JobFailure) throw err;
  throw new JobFailure(explain(err), retryable(err));
}

/** The project a job works on. Every generate kind needs one. */
export function projectOf(services: Pick<GenerateServices, "projectsDir">, key: string | null): { project: StudioProject; projectDir: string; key: string } {
  if (!key) throw new JobError("invalid_input", "This job needs a project");
  const { project, projectDir } = readProject(key, { projectsDir: services.projectsDir });
  return { project, projectDir, key };
}

/** Tell open tabs the project changed (the disk watcher says so too; a second refresh is free). */
export function announceProject(services: Pick<GenerateServices, "bus">, key: string, updatedAt: string | null): void {
  services.bus.publish("project", { key, updated_at: updatedAt });
}

/** Refuse fields a kind does not take, so a typo is an error and not a silent default. */
export function onlyFields(input: Record<string, unknown>, allowed: readonly string[]): void {
  const extra = Object.keys(input).filter((k) => !allowed.includes(k));
  if (extra.length) throw new Error(`Unknown field(s): ${extra.join(", ")}`);
}

export function requireId(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) throw new Error(`${key} is required`);
  return value;
}

export function optModel(input: Record<string, unknown>, key = "model"): string | null {
  const value = input[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !MODEL_ID_RE.test(value)) throw new Error(`${key} must be a model id`);
  return value;
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/** One generation a job makes. */
export interface Slot {
  /** Stable name inside the job: `1`…`4` for variations, the model id for a bake-off. */
  name: string;
  model: string;
  input: Record<string, unknown>;
}

export interface SlotResult {
  slot: Slot;
  generation_id: string | null;
  /** Absolute path of the downloaded file; null when the slot failed. */
  file: string | null;
  mime: string | null;
  /** What VidLab charged: its `price_usd` on success, 0 on failure. */
  price_usd: number;
  error: string | null;
}

/** The price of a batch: the sum of each slot's own quote. */
export async function quoteSlots(vidlab: VidlabClient, slots: readonly Slot[], label: (slot: Slot) => string): Promise<JobQuoteParts> {
  const quotes = await Promise.all(slots.map((slot) => vidlab.quote({ model: slot.model, input: slot.input })));
  const sum = quotes.reduce((n, q) => n + q.quoted_usd, 0);
  const short = quotes.find((q) => !q.enough_credit || (q.available_usd !== null && q.available_usd + 1e-8 < sum));
  if (short) {
    throw new JobError("invalid_input", `Provider balance is too low: this needs $${sum.toFixed(2)}${short.available_usd === null ? "" : ` and $${short.available_usd.toFixed(2)} is available`}`);
  }
  return {
    estimate_usd: roundUsd(sum),
    up_to_usd: roundUsd(sum),
    breakdown: slots.map((slot, i) => ({ label: label(slot), usd: roundUsd(quotes[i]!.quoted_usd) })),
  };
}

const mapKey = (jobId: string) => `gen:${jobId}`;

function readMap(db: Database, ctx: Pick<JobContext<unknown>, "job" | "remoteId">): Record<string, string> {
  const map: Record<string, string> = { ...(kvGet<Record<string, string>>(db, mapKey(ctx.job.id)) ?? {}) };
  try {
    const fromRow = ctx.remoteId ? (JSON.parse(ctx.remoteId) as unknown) : null;
    if (fromRow && typeof fromRow === "object") for (const [k, v] of Object.entries(fromRow)) if (typeof v === "string") map[k] = v;
  } catch {
    // a remote id written by something else: the kv copy is the one that counts
  }
  return map;
}

export interface RunSlotsOptions {
  /** Where slot's file is written, given its mime type. Absolute. */
  dest(slot: Slot, mime: string | null): string;
  /** The generation was accepted: record it (a take row) before the wait begins. */
  onSubmitted?(slot: Slot, generationId: string): Promise<void> | void;
}

/**
 * Run every slot of a job to its end, in parallel. Never throws for one slot's failure: the
 * caller decides what a partial batch means. Throws only when the job is aborted.
 */
export async function runSlots(ctx: JobContext<unknown>, services: Pick<GenerateServices, "db" | "vidlab">, slots: readonly Slot[], options: RunSlotsOptions): Promise<SlotResult[]> {
  const { vidlab, db } = services;
  const map = readMap(db, ctx);
  const save = () => {
    kvSet(db, mapKey(ctx.job.id), map);
    ctx.setRemoteId(JSON.stringify(map));
  };
  let settled = 0;
  const tick = (label: string) => ctx.progress(Math.min(0.98, (settled + 0.15) / slots.length), slots.length > 1 ? `${settled} of ${slots.length}` : label);

  const one = async (slot: Slot): Promise<SlotResult> => {
    let id: string | null = map[slot.name] ?? null;
    try {
      if (id) {
        // Known from an earlier run of this job. A failed one is free: make it again.
        const earlier = await vidlab.get(id, { signal: ctx.signal }).catch(() => null);
        if (earlier?.status === "failed") id = null;
      }
      if (!id) {
        const quote = await vidlab.quote({ model: slot.model, input: slot.input }, { signal: ctx.signal });
        const started = await vidlab.generate({ model: slot.model, input: slot.input, max_cost_usd: quote.quoted_usd, idemKey: `${ctx.idemKey}:${slot.name}` }, { signal: ctx.signal });
        id = started.id;
        map[slot.name] = id;
        save();
      }
      await options.onSubmitted?.(slot, id);
      tick("Generating");
      const done: Generation = await vidlab.wait(id, { signal: ctx.signal });
      if (done.status !== "succeeded") {
        return { slot, generation_id: id, file: null, mime: null, price_usd: 0, error: done.error?.message ?? "The generation failed" };
      }
      // The provider already finished billable work, even if the local download fails.
      if (vidlab.provider === "kie" && done.price_usd !== null) {
        const receiptKey = "kie:usage:" + ctx.job.id;
        const price = done.price_usd;
        db.transaction(() => {
          const amounts = kvGet<Record<string, number>>(db, receiptKey) ?? {};
          kvSet(db, receiptKey, { ...amounts, [done.id]: price });
        })();
      }
      const mime = done.outputs[0]?.mime ?? null;
      const file = options.dest(slot, mime);
      if (!existsSync(file)) await vidlab.download(id, file, { signal: ctx.signal });
      return { slot, generation_id: id, file, mime, price_usd: done.price_usd ?? 0, error: null };
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      return { slot, generation_id: id, file: null, mime: null, price_usd: 0, error: explain(err) };
    } finally {
      settled++;
      if (!ctx.signal.aborted) tick("Downloading");
    }
  };

  tick("Submitting");
  const results = await Promise.all(slots.map(one));
  return results;
}

/** The job is over for good: drop its slot map. */
export function forgetSlots(db: Database, jobId: string): void {
  db.query("DELETE FROM kv WHERE key = ?").run(mapKey(jobId));
}

/** The file extension a provider's mime type stands for. */
export function extOf(mime: string | null, fallback: string): string {
  const known: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "video/mp4": ".mp4", "video/quicktime": ".mov", "audio/mpeg": ".mp3", "audio/wav": ".wav" };
  return known[(mime ?? "").split(";")[0]!.trim().toLowerCase()] ?? fallback;
}
