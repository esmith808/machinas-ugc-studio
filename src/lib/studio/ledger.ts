/**
 * The cost ledger: what Studio expects to spend and what it did spend.
 *
 *   record(entry)   an `estimate` when a job is queued; the `actual` when it ends replaces it
 *   summary(scope)  spent and pending, by provider and by step, with the caps
 *   check(spec)     ok | warn | confirm against the soft caps, before money is spent
 *
 * Caps are soft by design: `confirm` asks the operator to press and hold, it never blocks.
 * The hard ceiling per job is enforced at the provider (`max_cost_usd`, `maxTotalChargeUsd`).
 */
import type { Database } from "bun:sqlite";
import type { BudgetVerdict, Caps, CostBucket, Costs } from "../../../apps/studio/src/lib/contract.ts";
import { kvGet, kvSet } from "./db.ts";
import type { StudioEventBus } from "./events.ts";

export const DEFAULT_CAPS: Caps = { project_usd: 40, apify_daily_usd: 2 };

/** The share of a cap at which the chip turns amber. */
export const WARN_AT = 0.8;

const CAPS_KEY = "caps";
const MAX_CAP_USD = 100_000;

export interface LedgerEntry {
  kind: "estimate" | "actual";
  provider: string;
  project_key: string | null;
  step: string | null;
  job_id: string | null;
  usd: number;
  /** Provider units behind the dollars: credits, seconds, results. */
  units?: number | null;
  unit?: string | null;
  note?: string | null;
}

export interface LedgerScope {
  project?: string | null;
  /** ISO time; only entries at or after it count. */
  since?: string | null;
}

export interface BudgetSpec {
  project_key: string | null;
  provider: string;
  estimate_usd: number;
}

export interface BudgetCheck {
  budget: BudgetVerdict;
  reason: string | null;
}

export interface Ledger {
  record(entry: LedgerEntry): void;
  summary(scope?: LedgerScope): Costs;
  check(spec: BudgetSpec): BudgetCheck;
  caps(): Caps;
  setCaps(patch: Partial<Caps>): Caps;
}

export interface LedgerOptions {
  /** Publishes a `cost` event after every entry. */
  bus?: StudioEventBus;
  now?: () => Date;
}

const round = (usd: number) => Math.round(usd * 10_000) / 10_000;
const money = (usd: number) => `$${usd.toFixed(2)}`;

interface SumRow {
  bucket: string | null;
  kind: "estimate" | "actual";
  usd: number;
}

function toBuckets(rows: SumRow[]): Record<string, CostBucket> {
  const out: Record<string, CostBucket> = {};
  for (const row of rows) {
    const bucket = (out[row.bucket ?? "none"] ??= { usd_actual: 0, usd_pending: 0 });
    if (row.kind === "actual") bucket.usd_actual = round(bucket.usd_actual + row.usd);
    else bucket.usd_pending = round(bucket.usd_pending + row.usd);
  }
  return out;
}

function total(buckets: Record<string, CostBucket>): CostBucket {
  const sum: CostBucket = { usd_actual: 0, usd_pending: 0 };
  for (const b of Object.values(buckets)) {
    sum.usd_actual = round(sum.usd_actual + b.usd_actual);
    sum.usd_pending = round(sum.usd_pending + b.usd_pending);
  }
  return sum;
}

export function createLedger(db: Database, options: LedgerOptions = {}): Ledger {
  const now = options.now ?? (() => new Date());

  /** Local midnight today, as the ISO instant entries are stamped with. */
  const startOfToday = () => {
    const d = now();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
  };

  const sums = (column: "provider" | "step", scope: LedgerScope & { provider?: string }): SumRow[] => {
    const where: string[] = [];
    const args: string[] = [];
    if (scope.project) {
      where.push("project_key = ?");
      args.push(scope.project);
    }
    if (scope.since) {
      where.push("ts >= ?");
      args.push(scope.since);
    }
    if (scope.provider) {
      where.push("provider = ?");
      args.push(scope.provider);
    }
    const sql = `SELECT ${column} AS bucket, kind, SUM(usd) AS usd FROM ledger ${
      where.length ? `WHERE ${where.join(" AND ")}` : ""
    } GROUP BY ${column}, kind`;
    return db.query(sql).all(...args) as SumRow[];
  };

  const caps = (): Caps => ({ ...DEFAULT_CAPS, ...(kvGet<Partial<Caps>>(db, CAPS_KEY) ?? {}) });

  const summary = (scope: LedgerScope = {}): Costs => {
    const project = scope.project ?? null;
    const since = scope.since ?? null;
    const byProvider = toBuckets(sums("provider", { project, since }));
    const today = startOfToday();
    return {
      project,
      since,
      ...total(byProvider),
      today: total(toBuckets(sums("provider", { project, since: since && since > today ? since : today }))),
      apify_today: total(toBuckets(sums("provider", { since: today, provider: "apify" }))),
      by_provider: byProvider,
      by_step: toBuckets(sums("step", { project, since })),
      caps: caps(),
    };
  };

  const insert = db.query(
    `INSERT INTO ledger (ts, provider, project_key, step, job_id, kind, usd, units, unit, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const dropEstimates = db.query("DELETE FROM ledger WHERE job_id = ? AND kind = 'estimate'");

  return {
    record(entry) {
      if (!Number.isFinite(entry.usd) || entry.usd < 0) throw new Error(`Ledger amount must be a non-negative number, got ${entry.usd}`);
      db.transaction(() => {
        // The actual replaces the job's estimate, so money is never counted as both spent and pending.
        if (entry.kind === "actual" && entry.job_id) dropEstimates.run(entry.job_id);
        insert.run(
          now().toISOString(),
          entry.provider,
          entry.project_key,
          entry.step,
          entry.job_id,
          entry.kind,
          round(entry.usd),
          entry.units ?? null,
          entry.unit ?? null,
          entry.note ?? null,
        );
      })();
      if (options.bus) {
        const s = summary({ project: entry.project_key });
        options.bus.publish("cost", { project: entry.project_key, usd_actual: s.usd_actual, usd_pending: s.usd_pending });
      }
    },

    summary,

    check(spec) {
      if (!(spec.estimate_usd > 0)) return { budget: "ok", reason: null };
      const limits = caps();
      const verdicts: BudgetCheck[] = [];
      const judge = (after: number, cap: number, label: string) => {
        if (cap <= 0) return;
        if (after > cap) verdicts.push({ budget: "confirm", reason: `This takes ${label} to ${money(after)}, over its ${money(cap)} cap` });
        else if (after >= cap * WARN_AT) verdicts.push({ budget: "warn", reason: `${label} reaches ${money(after)} of its ${money(cap)} cap` });
      };

      if (spec.project_key) {
        const spent = summary({ project: spec.project_key });
        judge(round(spent.usd_actual + spent.usd_pending + spec.estimate_usd), limits.project_usd, "the project");
      }
      if (spec.provider === "apify") {
        const today = total(toBuckets(sums("provider", { since: startOfToday(), provider: "apify" })));
        judge(round(today.usd_actual + today.usd_pending + spec.estimate_usd), limits.apify_daily_usd, "today's Apify spend");
      }
      return verdicts.find((v) => v.budget === "confirm") ?? verdicts[0] ?? { budget: "ok", reason: null };
    },

    caps,

    setCaps(patch) {
      const next = caps();
      for (const key of ["project_usd", "apify_daily_usd"] as const) {
        const value = patch[key];
        if (value === undefined) continue;
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_CAP_USD) {
          throw new RangeError(`${key} must be a number between 0 and ${MAX_CAP_USD}`);
        }
        next[key] = round(value);
      }
      kvSet(db, CAPS_KEY, next);
      return next;
    },
  };
}
