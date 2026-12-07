/**
 * Jobs drawer (⌘J): every job with its progress, price, and cancel or retry.
 * It reads the jobs store, which the live stream keeps current, so an open drawer costs
 * nothing while idle and the open step never re-renders for a job tick.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Command, Empty, Segmented } from "../components/bits.tsx";
import { Icon } from "../components/Icon.tsx";
import { api, describeError } from "../lib/api.ts";
import type { Job, JobState } from "../lib/contract.ts";
import { ago, usd } from "../lib/format.ts";
import { isActive, jobsStore, upsertJob, useStore } from "../lib/store.ts";
import { useStudio } from "./studio.tsx";

const STATE_LABEL: Record<JobState, string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Done",
  failed: "Failed",
  canceled: "Canceled",
};

function JobRow({ job }: { job: Job }) {
  const { notify } = useStudio();
  const [busy, setBusy] = useState(false);

  const act = async (run: () => Promise<{ job: Job }>) => {
    setBusy(true);
    try {
      const { job: next } = await run();
      jobsStore.update((jobs) => upsertJob(jobs, next));
    } catch (err) {
      notify(describeError(err));
    }
    setBusy(false);
  };

  const active = isActive(job);
  const canRetry = job.state === "canceled" || (job.state === "failed" && job.retryable);
  const price = job.state === "succeeded" ? usd(job.cost_usd ?? 0) : job.estimate_usd > 0 ? `~${usd(job.estimate_usd)}` : "Free";
  const pct = Math.round(job.progress * 100);

  return (
    <li className={`job is-${job.state}`}>
      <div className="job-head">
        <span className="job-kind mono">{job.kind}</span>
        <span className={`badge${job.state === "succeeded" ? " is-ok" : job.state === "running" ? " is-wait" : ""}`}>
          {job.state === "succeeded" ? <Icon name="check" /> : job.state === "running" ? <Icon name="clock" className="spin-slow" /> : null}
          {STATE_LABEL[job.state]}
        </span>
        <span className="job-price num">{price}</span>
      </div>
      {active || job.state === "failed" ? (
        <div className="job-bar" role="progressbar" aria-label={`${job.kind} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      <p className="job-line">
        {job.error ? <span className="job-error">{job.error}</span> : (job.progress_label ?? (job.state === "queued" ? `Waiting for a free ${job.provider} slot` : ""))}
      </p>
      <div className="job-foot">
        <span className="job-meta num">
          {job.project_key ? `${job.project_key} · ` : ""}
          {job.provider} · {ago(job.finished_at ?? job.started_at ?? job.created_at)}
          {job.attempts > 1 ? ` · attempt ${job.attempts}` : ""}
        </span>
        {active ? (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => act(() => api.cancelJob(job.id))}>
            <Icon name="x" />
            Cancel
          </button>
        ) : canRetry ? (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => act(() => api.retryJob(job.id))}>
            <Icon name="restart" />
            Retry
          </button>
        ) : null}
      </div>
    </li>
  );
}

export function JobsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeKey } = useStudio();
  const jobs = useStore(jobsStore);
  const dialog = useRef<HTMLDialogElement>(null);
  const [scope, setScope] = useState<"project" | "all">("all");

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  const shown = useMemo(
    () => (scope === "project" && activeKey ? jobs.filter((j) => j.project_key === activeKey) : jobs),
    [jobs, scope, activeKey],
  );
  const running = shown.filter(isActive).length;

  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-label="Jobs"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="drawer-inner">
          <header className="drawer-head">
            <h2>Jobs</h2>
            <span className="sec-meta num">{running ? `${running} running` : `${shown.length} total`}</span>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close jobs">
              <Icon name="close" />
            </button>
          </header>
          {activeKey ? (
            <div className="drawer-tools">
              <Segmented
                label="Which jobs"
                value={scope}
                onChange={setScope}
                options={[
                  { value: "all", label: "All projects" },
                  { value: "project", label: "This project" },
                ]}
              />
            </div>
          ) : null}
          {shown.length ? (
            <ul className="jobs">
              {shown.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </ul>
          ) : (
            <div className="drawer-empty">
              <Empty icon="layers" title="No jobs yet">
                <p>Scrapes, generations and montage builds will queue here. Try the queue with a free test job:</p>
                <Command cmd={`os studio job run debug.sleep --input '{"ms":4000}'`} />
              </Empty>
            </div>
          )}
        </div>
      ) : null}
    </dialog>
  );
}
