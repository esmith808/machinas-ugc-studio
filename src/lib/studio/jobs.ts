/**
 * The job runner: every slow or paid thing Studio does goes through here.
 *
 *   enqueue(spec) → Job     quote(spec) → Quote     cancel(id)     retry(id)     list(filter)
 *
 * One table, one state machine: `queued → running → succeeded | failed | canceled`.
 *
 * Rules the rest of Studio relies on:
 *  - `idem_key` is on the row before a kind's `run` is ever called, so a provider POST that is
 *    repeated after a network error is the same request, not a second charge.
 *  - A restart never loses a paid job and never repeats one: `recover()` re-attaches a running
 *    job that has a `remote_id`, and fails the rest as `interrupted`.
 *  - Each lane runs a fixed number of jobs at once (`DEFAULT_LANE_LIMITS`).
 *  - The ledger gets an estimate when a job is queued and the actual when it ends.
 *
 * A job kind is a small object (`JobKind`); the runner knows nothing about providers.
 */
import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { Job, JobKindInfo, JobState, Quote, StepId } from "../../../apps/studio/src/lib/contract.ts";
import type { StudioEventBus } from "./events.ts";
import type { Ledger } from "./ledger.ts";
import { kvGet } from "./db.ts";

export type JobLane = "apify" | "vidlab" | "kie" | "elevenlabs" | "local-media" | "montage";

/** How many jobs of one lane run at once. One ffmpeg master at a time; takes in parallel. */
export const DEFAULT_LANE_LIMITS: Readonly<Record<JobLane, number>> = {
  apify: 3,
  vidlab: 6,
  kie: 3,
  elevenlabs: 2,
  "local-media": 2,
  montage: 1,
};

export const INTERRUPTED = "interrupted";

export interface JobQuoteParts {
  estimate_usd: number;
  /** The hard ceiling handed to the provider. Defaults to the estimate. */
  up_to_usd?: number;
  breakdown?: Array<{ label: string; usd: number }>;
}

export interface JobOutcome {
  result?: unknown;
  /** What the provider charged. Omitted or 0 for free work. */
  cost_usd?: number;
  units?: number;
  unit?: string;
}

export interface JobContext<I> {
  /** The row as it was when the job started. */
  job: Job;
  input: I;
  /** Send this with every provider request that creates billable work. */
  idemKey: string;
  /** The provider's id for the work, when a previous process had already submitted it. */
  remoteId: string | null;
  /** Aborted when the job is canceled or the runner stops. */
  signal: AbortSignal;
  progress(fraction: number, label?: string | null): void;
  /** Persist the provider's id the moment it is known, so a restart can re-attach. */
  setRemoteId(id: string): void;
}

export interface JobKind<I = unknown> {
  kind: string;
  step: StepId | null;
  lane: JobLane;
  /** Validate and normalize raw input. Throw an Error with a message the operator can act on. */
  parse(input: Record<string, unknown>): I;
  /** Price before running. Absent means free. */
  quote?(input: I, spec: { project_key: string | null }): JobQuoteParts | Promise<JobQuoteParts>;
  run(ctx: JobContext<I>): Promise<JobOutcome | void>;
  /** Resume waiting on `ctx.remoteId` after a restart. Kinds that set a remote id must provide it. */
  attach?(ctx: JobContext<I>): Promise<JobOutcome | void>;
}

/** Erased form, so kinds with different input types share one registry. */
export type AnyJobKind = JobKind<any>;

export interface JobSpec {
  kind: string;
  project_key?: string | null;
  input?: Record<string, unknown>;
  /** Required when the quote's budget verdict is `confirm`. */
  confirm?: boolean;
  parent_id?: string | null;
}

export interface JobFilter {
  project?: string | null;
  state?: JobState | null;
  limit?: number;
}

export type JobErrorCode = "unknown_kind" | "invalid_input" | "needs_confirm" | "not_found" | "bad_state";

const ERROR_STATUS: Record<JobErrorCode, number> = {
  unknown_kind: 400,
  invalid_input: 400,
  needs_confirm: 409,
  not_found: 404,
  bad_state: 409,
};

/** A request the runner refuses. `status` is the HTTP status the route answers with. */
export class JobError extends Error {
  readonly status: number;
  constructor(
    readonly code: JobErrorCode,
    message: string,
    readonly quote: Quote | null = null,
  ) {
    super(message);
    this.status = ERROR_STATUS[code];
  }
}

/**
 * A kind throws this from `run` to mark a failure that a retry cannot fix. `costUsd` is what
 * the provider charged before the failure (a text call that fails late is still billed).
 */
export class JobFailure extends Error {
  constructor(
    message: string,
    readonly retryable = false,
    readonly costUsd = 0,
  ) {
    super(message);
  }
}

export interface RecoveryReport {
  reattached: number;
  interrupted: number;
  requeued: number;
}

export interface JobRunner {
  kinds(): JobKindInfo[];
  quote(spec: JobSpec): Promise<Quote>;
  enqueue(spec: JobSpec): Promise<Job>;
  cancel(id: string): Job;
  retry(id: string): Job;
  get(id: string): Job | null;
  list(filter?: JobFilter): Job[];
  /** Call once at boot, in the one process that owns the queue. */
  recover(): RecoveryReport;
  /** Resolves with the job once it has ended. */
  wait(id: string): Promise<Job>;
  /** Resolves when this runner is executing nothing. */
  idle(): Promise<void>;
  /** Stop dispatching and abort running work, leaving rows for the next boot to recover. */
  stop(): void;
}

export interface JobRunnerOptions {
  db: Database;
  bus: StudioEventBus;
  ledger: Ledger;
  kinds: readonly AnyJobKind[];
  lanes?: Partial<Record<JobLane, number>>;
  now?: () => Date;
}

interface JobRow {
  id: string;
  kind: string;
  project_key: string | null;
  step: string | null;
  state: JobState;
  input_json: string;
  result_json: string | null;
  error: string | null;
  retryable: number;
  progress: number;
  progress_label: string | null;
  provider: string;
  remote_id: string | null;
  idem_key: string;
  attempts: number;
  estimate_usd: number;
  cost_usd: number | null;
  parent_id: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

const TERMINAL: ReadonlySet<JobState> = new Set(["succeeded", "failed", "canceled"]);
const MAX_LIST = 500;

const roundUsd = (usd: number) => Math.round(usd * 10_000) / 10_000;

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toJob(row: JobRow): Job {
  const input = parseJson(row.input_json);
  return {
    id: row.id,
    kind: row.kind,
    project_key: row.project_key,
    step: row.step as StepId | null,
    state: row.state,
    input: input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {},
    result: parseJson(row.result_json),
    error: row.error,
    retryable: row.retryable === 1,
    progress: row.progress,
    progress_label: row.progress_label,
    provider: row.provider,
    remote_id: row.remote_id,
    idem_key: row.idem_key,
    attempts: row.attempts,
    estimate_usd: row.estimate_usd,
    cost_usd: row.cost_usd,
    parent_id: row.parent_id,
    created_at: row.created_at,
    started_at: row.started_at,
    finished_at: row.finished_at,
  };
}

export function createJobRunner(options: JobRunnerOptions): JobRunner {
  const { db, bus, ledger } = options;
  const now = options.now ?? (() => new Date());
  const stamp = () => now().toISOString();
  const limits: Record<string, number> = { ...DEFAULT_LANE_LIMITS, ...options.lanes };
  const registry = new Map<string, AnyJobKind>();
  for (const kind of options.kinds) {
    if (registry.has(kind.kind)) throw new Error(`Duplicate job kind: ${kind.kind}`);
    registry.set(kind.kind, kind);
  }

  /** Jobs this process is executing right now. */
  const active = new Map<string, { lane: string; controller: AbortController }>();
  const waiters = new Map<string, Array<(job: Job) => void>>();
  let idleWaiters: Array<() => void> = [];
  let stopped = false;

  const rowOf = (id: string) => db.query("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | null;

  const mustGet = (id: string): JobRow => {
    const row = rowOf(id);
    if (!row) throw new JobError("not_found", `Job not found: ${id}`);
    return row;
  };

  const announce = (id: string): Job => {
    const job = toJob(mustGet(id));
    bus.publish("job", job);
    if (TERMINAL.has(job.state)) {
      for (const resolve of waiters.get(id) ?? []) resolve(job);
      waiters.delete(id);
    }
    return job;
  };

  /** Close the job's books: the actual (possibly $0) replaces the estimate. */
  const settleLedger = (row: JobRow, costUsd: number, outcome?: JobOutcome) => {
    if (!(row.estimate_usd > 0) && !(costUsd > 0)) return;
    ledger.record({
      kind: "actual",
      provider: row.provider,
      project_key: row.project_key,
      step: row.step,
      job_id: row.id,
      usd: costUsd,
      units: outcome?.units ?? null,
      unit: outcome?.unit ?? null,
      note: row.kind,
    });
  };

  const end = (
    row: JobRow,
    state: "succeeded" | "failed" | "canceled",
    fields: { result?: unknown; error?: string | null; retryable?: boolean; cost_usd?: number; outcome?: JobOutcome },
  ): Job => {
    const amounts = row.provider === "kie" ? kvGet<Record<string, number>>(db, "kie:usage:" + row.id) : null;
    const cost = roundUsd(amounts ? Object.values(amounts).reduce((sum, usd) => sum + usd, 0) : fields.cost_usd ?? 0);
    // A retry can download a previously billed task or collect the rest of a batch.
    // Keep the job's cumulative spend, and put only new spend into the ledger.
    const booked = amounts ? db.query("SELECT COALESCE(SUM(usd), 0) AS usd FROM ledger WHERE job_id = ? AND kind = 'actual'").get(row.id) as { usd: number } : null;
    db.query(
      `UPDATE jobs SET state = ?, result_json = ?, error = ?, retryable = ?, cost_usd = ?, finished_at = ?,
              progress = CASE WHEN ? = 'succeeded' THEN 1 ELSE progress END
       WHERE id = ?`,
    ).run(
      state,
      fields.result === undefined ? null : JSON.stringify(fields.result),
      fields.error ?? null,
      fields.retryable ? 1 : 0,
      cost,
      stamp(),
      state,
      row.id,
    );
    settleLedger(row, Math.max(0, roundUsd(cost - (booked?.usd ?? 0))), fields.outcome);
    return announce(row.id);
  };

  const laneLoad = (lane: string) => {
    let n = 0;
    for (const entry of active.values()) if (entry.lane === lane) n++;
    return n;
  };

  const start = (row: JobRow, kind: AnyJobKind, mode: "run" | "attach") => {
    if ((row.provider === "kie" || row.provider === "vidlab") && row.provider !== kind.lane) {
      end(row, "failed", { error: "Select the original provider (" + row.provider + ") and retry to resume this job.", retryable: true });
      return;
    }
    const controller = new AbortController();
    active.set(row.id, { lane: row.provider, controller });
    if (mode === "run") {
      db.query(
        "UPDATE jobs SET state = 'running', started_at = ?, attempts = attempts + 1, error = NULL, progress = 0, progress_label = NULL WHERE id = ?",
      ).run(stamp(), row.id);
    }
    const job = announce(row.id);

    const ctx: JobContext<unknown> = {
      job,
      input: job.input,
      idemKey: job.idem_key,
      remoteId: job.remote_id,
      signal: controller.signal,
      progress(fraction, label) {
        const value = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
        const changed = db
          .query("UPDATE jobs SET progress = ?, progress_label = COALESCE(?, progress_label) WHERE id = ? AND state = 'running'")
          .run(value, label ?? null, row.id).changes;
        if (changed) announce(row.id);
      },
      setRemoteId(id) {
        db.query("UPDATE jobs SET remote_id = ? WHERE id = ?").run(id, row.id);
      },
    };

    const work = mode === "attach" ? kind.attach! : kind.run;
    Promise.resolve()
      .then(() => work.call(kind, ctx))
      .then(
        (outcome) => {
          // Stopped: leave the row for the next boot (and the database may already be closed).
          if (stopped) return;
          const latest = rowOf(row.id);
          // Not running: a cancel already ended it.
          if (!latest || latest.state !== "running") return;
          const o = outcome ?? {};
          end(latest, "succeeded", { result: o.result ?? null, cost_usd: o.cost_usd ?? 0, outcome: o });
        },
        (err: unknown) => {
          if (stopped) return;
          const latest = rowOf(row.id);
          if (!latest || latest.state !== "running") return;
          const message = err instanceof Error ? err.message : String(err);
          end(latest, "failed", {
            error: message || "Job failed",
            retryable: err instanceof JobFailure ? err.retryable : true,
            cost_usd: err instanceof JobFailure ? err.costUsd : 0,
          });
        },
      )
      .finally(() => {
        active.delete(row.id);
        pump();
        if (active.size === 0) {
          const resolvers = idleWaiters;
          idleWaiters = [];
          for (const resolve of resolvers) resolve();
        }
      });
  };

  /** Start every queued job its lane has room for, oldest first. */
  function pump(): void {
    if (stopped) return;
    const queued = db.query("SELECT * FROM jobs WHERE state = 'queued' ORDER BY created_at, rowid").all() as JobRow[];
    for (const row of queued) {
      if (active.has(row.id)) continue;
      const kind = registry.get(row.kind);
      if (!kind) {
        end(row, "failed", { error: `Unknown job kind: ${row.kind}`, retryable: false });
        continue;
      }
      if (laneLoad(row.provider) >= (limits[row.provider] ?? 1)) continue;
      start(row, kind, "run");
    }
  }

  const resolveSpec = (spec: JobSpec) => {
    const kind = registry.get(spec.kind);
    if (!kind) {
      throw new JobError("unknown_kind", `Unknown job kind: ${spec.kind}. Known kinds: ${[...registry.keys()].join(", ") || "none"}`);
    }
    let input: unknown;
    try {
      input = kind.parse(spec.input ?? {});
    } catch (err) {
      throw new JobError("invalid_input", err instanceof Error ? err.message : String(err));
    }
    return { kind, input, project_key: spec.project_key ?? null };
  };

  const quoteResolved = async (kind: AnyJobKind, input: unknown, project_key: string | null): Promise<Quote> => {
    const parts = kind.quote ? await kind.quote(input, { project_key }) : { estimate_usd: 0 };
    const estimate = roundUsd(Math.max(0, parts.estimate_usd));
    const check = ledger.check({ project_key, provider: kind.lane, estimate_usd: estimate });
    return {
      kind: kind.kind,
      estimate_usd: estimate,
      up_to_usd: roundUsd(Math.max(estimate, parts.up_to_usd ?? estimate)),
      ...(kind.lane === "kie" ? { estimate_only: true } : {}),
      breakdown: parts.breakdown ?? [],
      budget: check.budget,
      budget_reason: check.reason,
    };
  };

  const recordEstimate = (row: JobRow) => {
    if (!(row.estimate_usd > 0)) return;
    ledger.record({
      kind: "estimate",
      provider: row.provider,
      project_key: row.project_key,
      step: row.step,
      job_id: row.id,
      usd: row.estimate_usd,
      note: row.kind,
    });
  };

  return {
    kinds() {
      return [...registry.values()].map((k) => ({ kind: k.kind, step: k.step, provider: k.lane }));
    },

    async quote(spec) {
      const { kind, input, project_key } = resolveSpec(spec);
      return quoteResolved(kind, input, project_key);
    },

    async enqueue(spec) {
      const { kind, input, project_key } = resolveSpec(spec);
      const quote = await quoteResolved(kind, input, project_key);
      if (quote.budget === "confirm" && !spec.confirm) {
        throw new JobError("needs_confirm", quote.budget_reason ?? "This job needs confirmation", quote);
      }

      const id = `j_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      db.query(
        `INSERT INTO jobs (id, kind, project_key, step, state, input_json, provider, idem_key, estimate_usd, parent_id, created_at)
         VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        kind.kind,
        project_key,
        kind.step,
        JSON.stringify(input ?? {}),
        kind.lane,
        randomUUID(),
        quote.estimate_usd,
        spec.parent_id ?? null,
        stamp(),
      );
      recordEstimate(mustGet(id));
      announce(id);
      pump();
      return toJob(mustGet(id));
    },

    cancel(id) {
      const row = mustGet(id);
      if (TERMINAL.has(row.state)) throw new JobError("bad_state", `Job ${id} already ${row.state}`);
      const job = end(row, "canceled", { error: null, retryable: true });
      active.get(id)?.controller.abort();
      return job;
    },

    retry(id) {
      const row = mustGet(id);
      if (row.state !== "failed" && row.state !== "canceled") {
        throw new JobError("bad_state", `Only a failed or canceled job can be retried (this one is ${row.state})`);
      }
      if (row.state === "failed" && row.retryable !== 1) {
        throw new JobError("bad_state", `Job ${id} cannot be retried: ${row.error ?? "it failed for good"}`);
      }
      // No remote id: the provider may or may not have seen the request, so the same key keeps a
      // repeat from being charged twice. With a remote id that work is over; a fresh key starts new work.
      const idemKey = row.provider === "kie" || row.remote_id === null ? row.idem_key : randomUUID();
      db.query(
        `UPDATE jobs SET state = 'queued', idem_key = ?, remote_id = NULL, error = NULL, retryable = 0, result_json = NULL,
                cost_usd = NULL, progress = 0, progress_label = NULL, started_at = NULL, finished_at = NULL
         WHERE id = ?`,
      ).run(idemKey, id);
      recordEstimate(mustGet(id));
      announce(id);
      pump();
      return toJob(mustGet(id));
    },

    get(id) {
      const row = rowOf(id);
      return row ? toJob(row) : null;
    },

    list(filter = {}) {
      const where: string[] = [];
      const args: Array<string | number> = [];
      if (filter.project) {
        where.push("project_key = ?");
        args.push(filter.project);
      }
      if (filter.state) {
        where.push("state = ?");
        args.push(filter.state);
      }
      const limit = Math.min(MAX_LIST, Math.max(1, Math.floor(filter.limit ?? 200)));
      const rows = db
        .query(`SELECT * FROM jobs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
        .all(...args, limit) as JobRow[];
      return rows.map(toJob);
    },

    recover() {
      const report: RecoveryReport = { reattached: 0, interrupted: 0, requeued: 0 };
      const running = db.query("SELECT * FROM jobs WHERE state = 'running' ORDER BY created_at, rowid").all() as JobRow[];
      for (const row of running) {
        if (active.has(row.id)) continue;
        const kind = registry.get(row.kind);
        if (row.remote_id !== null && kind?.attach) {
          start(row, kind, "attach");
          report.reattached++;
          continue;
        }
        // Without a remote id nothing was submitted for sure, so a retry (same key) is safe.
        // With one we cannot re-attach to, a retry could pay twice: leave that to the operator.
        end(row, "failed", { error: INTERRUPTED, retryable: row.remote_id === null });
        report.interrupted++;
      }
      report.requeued = (db.query("SELECT COUNT(*) AS n FROM jobs WHERE state = 'queued'").get() as { n: number }).n;
      pump();
      return report;
    },

    wait(id) {
      const row = mustGet(id);
      if (TERMINAL.has(row.state)) return Promise.resolve(toJob(row));
      return new Promise<Job>((resolve) => {
        const list = waiters.get(id) ?? [];
        list.push(resolve);
        waiters.set(id, list);
      });
    },

    idle() {
      if (active.size === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },

    stop() {
      stopped = true;
      for (const entry of active.values()) entry.controller.abort();
    },
  };
}
