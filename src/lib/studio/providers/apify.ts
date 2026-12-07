/**
 * Apify, as Studio uses it: start an actor run with a hard charge cap, watch it, read its
 * dataset page by page while it is still running, abort it, and read an actor's prices.
 *
 * The token travels in the `Authorization` header, never in a URL (URLs end up in logs).
 * A finished pay-per-event run reports what it charged in `usageTotalUsd` (checked against
 * real runs: 60 posts × $0.000297 = $0.01782).
 */
import type { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnvContent, PROJECT_ROOT } from "../../env.ts";
import { kvGet, kvSet } from "../db.ts";
import type { ActorPrices, PlatformAdapter } from "../research/types.ts";

export const APIFY_BASE_URL = "https://api.apify.com";

const TERMINAL = new Set(["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"]);

export interface ApifyRun {
  id: string;
  status: string;
  statusMessage: string | null;
  datasetId: string;
  /** What the run has charged so far, in USD. Final once the run has ended. */
  usageTotalUsd: number | null;
}

export const isTerminal = (run: Pick<ApifyRun, "status">): boolean => TERMINAL.has(run.status);

export interface ApifyClient {
  startRun(actor: string, input: Record<string, unknown>, options: { maxTotalChargeUsd: number; signal?: AbortSignal }): Promise<ApifyRun>;
  getRun(runId: string, signal?: AbortSignal): Promise<ApifyRun>;
  /** One page of a dataset, from `offset`. An empty page means nothing new yet. */
  readItems(datasetId: string, offset: number, limit: number, signal?: AbortSignal): Promise<Record<string, unknown>[]>;
  abortRun(runId: string): Promise<void>;
  /** Current price per charge event, from the actor's `pricingInfos`. */
  prices(actor: string, signal?: AbortSignal): Promise<ActorPrices>;
}

export interface ApifyClientOptions {
  /** Resolved on first use, so a server without a token still boots and says why a scrape fails. */
  token: () => string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

/** `APIFY_TOKEN` from the repo's `.env`, then the environment. Throws when neither has it. */
export function resolveApifyToken(): string {
  const envPath = resolve(PROJECT_ROOT, ".env");
  if (existsSync(envPath)) {
    const parsed = parseEnvContent(readFileSync(envPath, "utf8"));
    if (parsed.APIFY_TOKEN) return parsed.APIFY_TOKEN;
  }
  if (process.env.APIFY_TOKEN) return process.env.APIFY_TOKEN;
  throw new Error("APIFY_TOKEN not set in .env or environment");
}

function toRun(data: unknown): ApifyRun {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (typeof d.id !== "string" || typeof d.defaultDatasetId !== "string") throw new Error("Apify answered without a run id");
  return {
    id: d.id,
    status: typeof d.status === "string" ? d.status : "UNKNOWN",
    statusMessage: typeof d.statusMessage === "string" ? d.statusMessage : null,
    datasetId: d.defaultDatasetId,
    usageTotalUsd: typeof d.usageTotalUsd === "number" && Number.isFinite(d.usageTotalUsd) ? d.usageTotalUsd : null,
  };
}

/** `pricingInfos` → `{event: usd}`. The newest entry wins; the FREE tier is the highest price a plan pays. */
export function pricesFromActor(actor: unknown): ActorPrices {
  const infos = (actor as { pricingInfos?: unknown } | null)?.pricingInfos;
  const latest = Array.isArray(infos) ? (infos.at(-1) as Record<string, unknown> | undefined) : undefined;
  const events = (latest?.pricingPerEvent as { actorChargeEvents?: Record<string, unknown> } | undefined)?.actorChargeEvents ?? {};
  const prices: ActorPrices = {};
  for (const [name, raw] of Object.entries(events)) {
    const event = raw as { eventPriceUsd?: unknown; eventTieredPricingUsd?: Record<string, { tieredEventPriceUsd?: unknown }> };
    const tiers = Object.values(event.eventTieredPricingUsd ?? {})
      .map((t) => t?.tieredEventPriceUsd)
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    const price = typeof event.eventPriceUsd === "number" ? event.eventPriceUsd : tiers.length ? Math.max(...tiers) : null;
    if (price !== null && price >= 0) prices[name] = price;
  }
  return prices;
}

export function createApifyClient(options: ApifyClientOptions): ApifyClient {
  const base = (options.baseUrl ?? APIFY_BASE_URL).replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const slug = (actor: string) => encodeURIComponent(actor.replace("/", "~"));

  const call = async (path: string, init: RequestInit = {}): Promise<unknown> => {
    const res = await doFetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${options.token()}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // an HTML error page: reported by status below
    }
    if (!res.ok) {
      const message = (body as { error?: { message?: string } } | null)?.error?.message;
      throw new Error(`Apify answered ${res.status}${message ? `: ${message}` : ""}`);
    }
    return body;
  };
  const data = (body: unknown) => (body as { data?: unknown } | null)?.data;

  return {
    async startRun(actor, input, { maxTotalChargeUsd, signal }) {
      const cap = encodeURIComponent(String(maxTotalChargeUsd));
      return toRun(data(await call(`/v2/acts/${slug(actor)}/runs?maxTotalChargeUsd=${cap}`, { method: "POST", body: JSON.stringify(input), signal })));
    },
    async getRun(runId, signal) {
      return toRun(data(await call(`/v2/actor-runs/${encodeURIComponent(runId)}`, { signal })));
    },
    async readItems(datasetId, offset, limit, signal) {
      const rows = await call(`/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json&offset=${offset}&limit=${limit}`, { signal });
      return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    },
    async abortRun(runId) {
      await call(`/v2/actor-runs/${encodeURIComponent(runId)}/abort`, { method: "POST" });
    },
    async prices(actor, signal) {
      return pricesFromActor(data(await call(`/v2/acts/${slug(actor)}`, { signal })));
    },
  };
}

const PRICE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * An actor's prices, read live at most once a day and kept in `kv`. When Apify cannot be
 * reached the last known prices are used, then the adapter's own fallback.
 */
export async function actorPrices(db: Database, client: ApifyClient, adapter: PlatformAdapter, now: () => Date = () => new Date()): Promise<ActorPrices> {
  const key = `apify.prices.${adapter.actor}`;
  const cached = kvGet<{ at: number; prices: ActorPrices }>(db, key);
  if (cached && now().getTime() - cached.at < PRICE_TTL_MS) return cached.prices;
  try {
    const prices = await client.prices(adapter.actor, AbortSignal.timeout(4000));
    if (Object.keys(prices).length) {
      kvSet(db, key, { at: now().getTime(), prices });
      return prices;
    }
  } catch {
    // offline, or no token yet: quote from what we last knew
  }
  return cached?.prices ?? adapter.fallbackPrices;
}
