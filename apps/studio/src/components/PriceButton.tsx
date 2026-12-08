/**
 * The only way to spend from the UI (and to start any job): quote → confirm → progress → result.
 *
 *   idle      `Scrape [$0.01]`   the price is a pill on the button's face before the click
 *   budget    the price turns amber; past a cap the click becomes press-and-hold (800 ms)
 *   running   the button itself is the progress bar, with the job's own label
 *   failed    back to idle, with a row under it: the provider's message, "Not charged", Retry
 *
 * It takes a list of job specs so a batch (three queries × two platforms) is one button with
 * one total; every spec is still its own job, and fails or retries on its own.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiFailure, api, describeError } from "../lib/api.ts";
import type { BudgetVerdict, Job, JobSpecBody, Quote } from "../lib/contract.ts";
import { usd } from "../lib/format.ts";
import { isActive, jobsStore, upsertJob, useStore } from "../lib/store.ts";
import { Icon, type IconName } from "./Icon.tsx";

export const HOLD_MS = 800;

const WORST: Record<BudgetVerdict, number> = { ok: 0, warn: 1, confirm: 2 };

export interface Total {
  estimate_only?: boolean;
  estimate_usd: number;
  up_to_usd: number;
  budget: BudgetVerdict;
  reason: string | null;
}

/** One total for a batch: the sum of the estimates and the strictest budget verdict. */
export function totalQuote(quotes: readonly Quote[]): Total {
  const total: Total = { estimate_usd: 0, up_to_usd: 0, budget: "ok", reason: null };
  for (const q of quotes) {
    if (q.estimate_only) total.estimate_only = true;
    total.estimate_usd += q.estimate_usd;
    total.up_to_usd += q.up_to_usd;
    if (WORST[q.budget] > WORST[total.budget]) {
      total.budget = q.budget;
      total.reason = q.budget_reason;
    }
  }
  return total;
}

/** How far a batch is: finished jobs count whole, running ones by their own progress. */
export function batchProgress(jobs: readonly Job[]): { fraction: number; label: string } {
  if (!jobs.length) return { fraction: 0, label: "Queued" };
  const done = jobs.filter((j) => !isActive(j)).length;
  const fraction = jobs.reduce((sum, j) => sum + (isActive(j) ? j.progress : 1), 0) / jobs.length;
  if (jobs.length > 1) return { fraction, label: `${done} of ${jobs.length}` };
  const [job] = jobs;
  return { fraction, label: job!.progress_label ?? (job!.state === "queued" ? "Queued" : "Working") };
}

export function PriceButton({
  specs,
  label,
  icon,
  accent,
  disabled,
  className,
  title,
  onQueued,
  onDone,
}: {
  specs: readonly JobSpecBody[];
  label: string;
  icon?: IconName;
  /** The screen's one accent action. */
  accent?: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
  onQueued?: (jobs: Job[]) => void;
  /** Every job of the batch has ended (succeeded, failed or canceled). */
  onDone?: (jobs: Job[]) => void;
}) {
  const specKey = useMemo(() => JSON.stringify(specs), [specs]);
  const [total, setTotal] = useState<Total | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [jobIds, setJobIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sendErrors, setSendErrors] = useState<string[]>([]);
  const [holding, setHolding] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reported = useRef(true);
  const latest = useRef({ specs, onQueued, onDone });
  latest.current = { specs, onQueued, onDone };

  // Quote whenever what would be queued changes. Free, and it changes nothing.
  useEffect(() => {
    setTotal(null);
    setQuoteError(null);
    const list = latest.current.specs;
    if (!list.length) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const quotes = await Promise.all(list.map((spec) => api.quoteJob(spec)));
        if (live) setTotal(totalQuote(quotes));
      } catch (err) {
        if (live) setQuoteError(describeError(err));
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [specKey]);

  const allJobs = useStore(jobsStore);
  const jobs = useMemo(() => (jobIds.length ? allJobs.filter((j) => jobIds.includes(j.id)) : []), [allJobs, jobIds]);
  const running = jobs.some(isActive);
  const failed = jobs.filter((j) => j.state === "failed");

  // Tell the owner once, when the last job of the batch ends.
  useEffect(() => {
    if (reported.current || !jobs.length || jobs.length < jobIds.length || running) return;
    reported.current = true;
    latest.current.onDone?.(jobs);
  }, [jobs, jobIds.length, running]);

  const spend = useCallback(async () => {
    const list = latest.current.specs;
    if (!list.length) return;
    setSending(true);
    setSendErrors([]);
    const confirm = total?.budget === "confirm";
    const settled = await Promise.allSettled(list.map((spec) => api.enqueueJob({ ...spec, confirm })));
    const queued: Job[] = [];
    const errors: string[] = [];
    for (const result of settled) {
      if (result.status === "fulfilled") queued.push(result.value.job);
      else if (result.reason instanceof ApiFailure && result.reason.status === 409) {
        // The budget moved between the quote and the click: ask again, as a hold.
        setTotal((t) => (t ? { ...t, budget: "confirm", reason: result.reason.message } : t));
        errors.push(result.reason.message);
      } else errors.push(describeError(result.reason));
    }
    if (queued.length) {
      jobsStore.update((all) => queued.reduce(upsertJob, all));
      reported.current = false;
      setJobIds(queued.map((j) => j.id));
      latest.current.onQueued?.(queued);
    }
    setSendErrors(errors);
    setSending(false);
  }, [total?.budget]);

  const retry = async (job: Job) => {
    try {
      const { job: next } = await api.retryJob(job.id);
      jobsStore.update((all) => upsertJob(all, next));
      reported.current = false;
    } catch (err) {
      setSendErrors([describeError(err)]);
    }
  };

  const endHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setHolding(false);
  };
  useEffect(() => endHold, []);

  const mustHold = total?.budget === "confirm";
  const busy = running || sending;
  const blocked = disabled || busy || !specs.length || !total;
  const startHold = () => {
    if (blocked || !mustHold || holdTimer.current) return;
    setHolding(true);
    holdTimer.current = setTimeout(() => {
      endHold();
      void spend();
    }, HOLD_MS);
  };

  const progress = batchProgress(jobs);
  const price = !total ? "…" : total.estimate_usd > 0 ? (total.estimate_only ? "≈" : "") + usd(total.estimate_usd) : "Free";
  const hint =
    quoteError ??
    title ??
    (total
      ? `${total.estimate_usd > 0 ? (total.estimate_only ? `Estimated from listed rates: ${usd(total.estimate_usd)}` : `About ${usd(total.estimate_usd)}, never more than ${usd(total.up_to_usd)}`) : "Runs on this machine. Free."}${total.reason ? ` · ${total.reason}` : ""}${mustHold ? " · press and hold to confirm" : ""}`
      : undefined);

  return (
    <span className={`price${className ? ` ${className}` : ""}`}>
      <button
        type="button"
        className={`price-btn${accent ? " is-accent" : ""}${busy ? " is-busy" : ""}${holding ? " is-holding" : ""}${total && total.budget !== "ok" ? " is-budget" : ""}${specs.length ? "" : " is-bare"}`}
        disabled={blocked && !busy}
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        title={hint}
        onClick={() => {
          if (!blocked && !mustHold) void spend();
        }}
        onPointerDown={startHold}
        onPointerUp={endHold}
        onPointerLeave={endHold}
        onPointerCancel={endHold}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !e.repeat) startHold();
        }}
        onKeyUp={endHold}
        onBlur={endHold}
      >
        <span className="price-fill" style={busy ? { width: `${Math.round(Math.max(0.04, progress.fraction) * 100)}%` } : undefined} aria-hidden="true" />
        <span className="price-face">
          {icon ? <Icon name={busy ? "clock" : icon} className={busy ? "spin-slow" : undefined} /> : null}
          {busy ? (
            <span className="price-label num">{sending ? "Queuing" : progress.label}</span>
          ) : (
            <>
              <span className="price-label">{mustHold ? `Hold to ${label.toLowerCase()}` : label}</span>
              {specs.length ? (
                <span className="price-usd num">
                  {total && total.estimate_usd > 0 ? <Icon name="coins" /> : null}
                  {price}
                </span>
              ) : null}
            </>
          )}
        </span>
      </button>
      {failed.length || sendErrors.length || quoteError ? (
        <span className="price-rows" role="status">
          {quoteError ? <span className="price-row">{quoteError}</span> : null}
          {sendErrors.map((message, i) => (
            <span key={`${i}:${message}`} className="price-row">
              {message}
            </span>
          ))}
          {failed.map((job) => (
            <span key={job.id} className="price-row">
              <span className="price-why">{job.error ?? "Failed"}</span>
              <span className="price-charged num">{job.provider === "kie" ? "See Kie.ai usage" : job.cost_usd ? `Charged ${usd(job.cost_usd)}` : "Not charged"}</span>
              {job.retryable ? (
                <button type="button" className="btn-ghost" onClick={() => void retry(job)}>
                  <Icon name="restart" />
                  Retry
                </button>
              ) : null}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}
