/**
 * Result tabs: "All" plus one per query run for this project, with counts. A running scrape
 * counts up in its tab; a failed one gets a row with the provider's own message and Retry.
 */
import { useMemo, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { api, describeError } from "../../lib/api.ts";
import type { Job, LibraryScrape } from "../../lib/contract.ts";
import { usd } from "../../lib/format.ts";
import { jobsStore, upsertJob, useStore } from "../../lib/store.ts";

function ScrapeTrouble({ scrape, job }: { scrape: LibraryScrape; job: Job | undefined }) {
  const { notify } = useStudio();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    if (!scrape.job_id) return;
    setBusy(true);
    try {
      const { job: next } = await api.retryJob(scrape.job_id);
      jobsStore.update((all) => upsertJob(all, next));
    } catch (err) {
      notify(describeError(err));
    }
    setBusy(false);
  };
  return (
    <p className="scrape-row is-failed">
      <span className="scrape-q">“{scrape.query}”</span>
      <span className="scrape-why">{scrape.error ?? "The scrape failed"}</span>
      <span className="num">{scrape.cost_usd ? `Charged ${usd(scrape.cost_usd)}` : "Not charged"}</span>
      {scrape.job_id && (!job || job.retryable) ? (
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void retry()}>
          <Icon name="restart" />
          Retry
        </button>
      ) : null}
    </p>
  );
}

export function ResultTabs({
  scrapes,
  selected,
  total,
  onSelect,
}: {
  scrapes: LibraryScrape[];
  /** A scrape id, or null for All. */
  selected: string | null;
  /** Items in the current view. */
  total: number;
  onSelect: (id: string | null) => void;
}) {
  const jobs = useStore(jobsStore);
  const jobOf = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);
  const running = scrapes.filter((s) => s.state === "running");
  const failed = scrapes.filter((s) => s.state === "failed");

  return (
    <div className="results">
      <div className="result-tabs" role="tablist" aria-label="Queries">
        <button type="button" role="tab" aria-selected={selected === null} className="result-tab" onClick={() => onSelect(null)}>
          <Icon name="layers" />
          All
          {selected === null ? <span className="num">{total}</span> : null}
        </button>
        {scrapes.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={selected === s.id}
            className={`result-tab is-${s.state}`}
            title={s.platform === "gethookd" ? s.found + " ads · " + (s.credits_used ?? "unreported") + " credits" : `${s.state === "imported" ? "Imported" : s.state === "running" ? "Scraping now" : s.state === "failed" ? "Failed" : `Scraped${s.cost_usd !== null ? ` for ${usd(s.cost_usd)}` : ""}`} · ${s.found} found`}
            onClick={() => onSelect(s.id)}
          >
            <Icon name={s.state === "running" ? "clock" : s.state === "failed" ? "x" : "search"} className={s.state === "running" ? "spin-slow" : undefined} />
            <span className="result-q">{s.query}</span>
            <span className="num">{s.found}</span>
          </button>
        ))}
      </div>
      {running.map((s) => {
        const job = s.job_id ? jobOf.get(s.job_id) : undefined;
        return (
          <p key={s.id} className="scrape-row is-running" role="status">
            <span className="scrape-q">“{s.query}”</span>
            <span className="num">{job?.progress_label ?? `Scraping · ${s.found} of ~${s.requested}`}</span>
            <span className="scrape-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(Math.min(1, job?.progress ?? (s.requested ? s.found / s.requested : 0)) * 100)}%` }} />
            </span>
          </p>
        );
      })}
      {failed.map((s) => (
        <ScrapeTrouble key={s.id} scrape={s} job={s.job_id ? jobOf.get(s.job_id) : undefined} />
      ))}
    </div>
  );
}
