/**
 * `scrape`: one query on one platform, through Apify, into the library.
 *
 *  1. start the actor run with `maxTotalChargeUsd` = the quote's ceiling
 *  2. every 2 s: read the run, then the next pages of its dataset
 *  3. normalise each page, upsert, cache covers, publish `library` (the open feed appends)
 *  4. on finish: the run's real charge goes to the ledger, the scrape row closes
 *  5. cancel aborts the run at Apify; rows already received are kept
 *  6. after a restart the job re-attaches by run id and resumes from the stored offset
 */
import { JobFailure, type JobContext, type JobKind, type JobOutcome } from "../jobs.ts";
import { actorPrices, isTerminal } from "../providers/apify.ts";
import { adapterFor } from "../research/adapters/index.ts";
import { cacheThumbs } from "../research/media.ts";
import type { NormalizedItem, Platform } from "../research/types.ts";
import type { ResearchServices } from "./services.ts";

export interface ScrapeInput {
  platform: Platform;
  query: string;
  limit: number;
}

export const SCRAPE_LIMITS = { min: 5, max: 200, default: 40 };
const MAX_QUERY_CHARS = 120;
const PAGE = 50;

const roundUsd = (usd: number) => Math.round(usd * 10_000) / 10_000;

/** The hard ceiling handed to Apify: a quarter above the estimate, and never under a cent. */
export function chargeCap(estimateUsd: number): number {
  return roundUsd(Math.max(estimateUsd * 1.25, 0.01));
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export function createScrapeKind(services: ResearchServices): JobKind<ScrapeInput> {
  const { library, apify, bus, ledger } = services;
  const pollMs = services.pollMs ?? 2000;

  /** Watch the run until it ends, filling the library as the dataset grows. */
  async function follow(ctx: JobContext<ScrapeInput>, scrapeId: string, runId: string): Promise<JobOutcome> {
    const { input, signal } = ctx;
    const adapter = adapterFor(input.platform)!;
    let scrape = library.getScrape(scrapeId)!;
    let offset = scrape.read_offset;
    let charged = 0;

    const drain = async (datasetId: string) => {
      for (;;) {
        const rows = await apify.readItems(datasetId, offset, PAGE, signal);
        if (!rows.length) return;
        offset += rows.length;
        const items = rows.map((row) => adapter.normalize(row)).filter((item): item is NormalizedItem => item !== null);
        const { added, ids } = library.upsert(items, scrapeId);
        await cacheThumbs(library, ids, { signal, fetchers: services.fetchers });
        library.updateScrape(scrapeId, { read_offset: offset });
        scrape = library.getScrape(scrapeId)!;
        bus.publish("library", { scrape_id: scrapeId, added });
        ctx.progress(scrape.found / input.limit, `Scraping · ${scrape.found} of ~${input.limit}${charged ? ` · $${charged.toFixed(3)}` : ""}`);
        if (rows.length < PAGE) return;
      }
    };

    for (;;) {
      if (signal.aborted) break;
      let run;
      try {
        run = await apify.getRun(runId, signal);
        charged = run.usageTotalUsd ?? charged;
        await drain(run.datasetId);
      } catch (err) {
        if (signal.aborted) break;
        throw err;
      }
      if (isTerminal(run)) {
        if (run.status !== "SUCCEEDED" && scrape.found === 0) {
          const reason = `Apify run ${run.status.toLowerCase()}${run.statusMessage ? `: ${run.statusMessage}` : ""}`;
          library.updateScrape(scrapeId, { state: "failed", error: reason, cost_usd: roundUsd(charged), finished_at: new Date().toISOString() });
          throw new JobFailure(reason, true, charged);
        }
        library.updateScrape(scrapeId, { state: "succeeded", cost_usd: roundUsd(charged), finished_at: new Date().toISOString() });
        bus.publish("library", { scrape_id: scrapeId, added: 0 });
        queueBest(ctx, scrapeId);
        return { result: { scrape_id: scrapeId, found: scrape.found }, cost_usd: charged, units: scrape.found, unit: "results" };
      }
      await sleep(pollMs, signal);
    }

    // Aborted. A cancel ends the run at Apify and books what it charged; a server stop leaves
    // the run alone, so the next boot re-attaches to it.
    if (services.runner()?.get(ctx.job.id)?.state === "canceled") {
      await apify.abortRun(runId).catch(() => {});
      const final = await apify.getRun(runId).catch(() => null);
      const cost = roundUsd(final?.usageTotalUsd ?? charged);
      library.updateScrape(scrapeId, { state: "canceled", cost_usd: cost, finished_at: new Date().toISOString() });
      if (cost > 0) {
        ledger.record({ kind: "actual", provider: "apify", project_key: ctx.job.project_key, step: "research", job_id: ctx.job.id, usd: cost, units: scrape.found, unit: "results", note: "scrape (canceled)" });
      }
      bus.publish("library", { scrape_id: scrapeId, added: 0 });
    }
    throw new Error("aborted");
  }

  /** Playback is local, so the best of a video scrape are fetched without being asked. */
  function queueBest(ctx: JobContext<ScrapeInput>, scrapeId: string): void {
    const runner = services.runner();
    const count = services.autoDownload ?? 12;
    if (!runner || count <= 0 || adapterFor(ctx.input.platform)?.media !== "video") return;
    for (const row of library.query({ scrape: scrapeId, sort: "outlier", limit: count }).rows) {
      if (row.proxy_file) continue;
      void runner.enqueue({ kind: "library.download", project_key: ctx.job.project_key, input: { item_id: row.id }, parent_id: ctx.job.id }).catch(() => {});
    }
  }

  return {
    kind: "scrape",
    step: "research",
    lane: "apify",

    parse(input) {
      const extra = Object.keys(input).filter((k) => !["platform", "query", "limit"].includes(k));
      if (extra.length) throw new Error(`Unknown field(s): ${extra.join(", ")}`);
      const adapter = typeof input.platform === "string" ? adapterFor(input.platform) : null;
      if (!adapter) throw new Error("platform must be one of pinterest, tiktok, ig");
      const query = typeof input.query === "string" ? input.query.replace(/\s+/g, " ").trim() : "";
      if (!query) throw new Error("query is required");
      if (query.length > MAX_QUERY_CHARS) throw new Error(`query must be at most ${MAX_QUERY_CHARS} characters`);
      const limit = input.limit ?? SCRAPE_LIMITS.default;
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < SCRAPE_LIMITS.min || limit > SCRAPE_LIMITS.max) {
        throw new Error(`limit must be a whole number between ${SCRAPE_LIMITS.min} and ${SCRAPE_LIMITS.max}`);
      }
      return { platform: adapter.platform, query, limit };
    },

    async quote(input) {
      const adapter = adapterFor(input.platform)!;
      const estimate = roundUsd(adapter.estimateUsd(input.limit, await actorPrices(services.db, apify, adapter)));
      return { estimate_usd: estimate, up_to_usd: chargeCap(estimate), breakdown: [{ label: `${input.limit} ${input.platform} results for “${input.query}”`, usd: estimate }] };
    },

    async run(ctx) {
      const { input, job } = ctx;
      const adapter = adapterFor(input.platform)!;
      const scrape = library.openScrape({ platform: input.platform, query: input.query, project_key: job.project_key, job_id: job.id, requested: input.limit, estimate_usd: job.estimate_usd });
      bus.publish("library", { scrape_id: scrape.id, added: 0 });
      let run;
      try {
        run = await apify.startRun(adapter.actor, adapter.buildInput(input.query, input.limit), { maxTotalChargeUsd: chargeCap(job.estimate_usd), signal: ctx.signal });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        library.updateScrape(scrape.id, { state: "failed", error: message, finished_at: new Date().toISOString() });
        bus.publish("library", { scrape_id: scrape.id, added: 0 });
        throw err;
      }
      // The run id is on the row before anything else happens, so a restart can find the run.
      ctx.setRemoteId(run.id);
      library.updateScrape(scrape.id, { run_id: run.id, dataset_id: run.datasetId });
      return follow(ctx, scrape.id, run.id);
    },

    async attach(ctx) {
      const scrape = library.scrapeOfJob(ctx.job.id);
      if (!scrape || !ctx.remoteId) throw new JobFailure("The scrape this job was running is no longer in the library", false);
      return follow(ctx, scrape.id, ctx.remoteId);
    },
  };
}
