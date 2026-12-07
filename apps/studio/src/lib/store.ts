/**
 * Small external stores on useSyncExternalStore, for state that changes on its own schedule:
 * jobs tick many times a second and must re-render a pill and a drawer, not the open step.
 *
 * The project itself stays in React context (`app/studio.tsx`).
 */
import { useRef, useSyncExternalStore } from "react";
import type { Costs, Job, LiveEvent } from "./contract.ts";

export interface Store<T> {
  get(): T;
  set(next: T): void;
  update(fn: (prev: T) => T): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  const set = (next: T) => {
    if (Object.is(next, state)) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: () => state,
    set,
    update: (fn) => set(fn(state)),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/** Newest first, as the server lists them. */
export const jobsStore = createStore<Job[]>([]);

const MAX_JOBS = 200;

/** Put one job (from a `job` event) into a list, keeping newest-first order. */
export function upsertJob(jobs: Job[], job: Job): Job[] {
  const at = jobs.findIndex((j) => j.id === job.id);
  if (at >= 0) {
    const next = jobs.slice();
    next[at] = job;
    return next;
  }
  return [job, ...jobs].slice(0, MAX_JOBS);
}

export const isActive = (job: Job): boolean => job.state === "queued" || job.state === "running";

/** Jobs still queued or running in a project, of some kinds; with `field`, for one thing: an image (`asset_id`), a clip (`seq_id`). */
export function activeJobsFor(jobs: readonly Job[], project: string, kinds: readonly string[], field?: string, value?: string): Job[] {
  return jobs.filter((j) => isActive(j) && j.project_key === project && kinds.includes(j.kind) && (field === undefined || j.input[field] === value));
}

/**
 * The same, live. The list keeps its identity until a job joins, leaves, or changes state or
 * label, so a step that shows "generating" does not re-render on every progress tick.
 */
export function useActiveJobs(project: string, kinds: readonly string[], field?: string, value?: string): Job[] {
  const last = useRef<{ key: string; jobs: Job[] }>({ key: "", jobs: [] });
  const read = () => {
    const jobs = activeJobsFor(jobsStore.get(), project, kinds, field, value);
    const key = jobs.map((j) => `${j.id}:${j.state}:${j.progress_label ?? ""}`).join("|");
    if (key !== last.current.key) last.current = { key, jobs };
    return last.current.jobs;
  };
  return useSyncExternalStore(jobsStore.subscribe, read, read);
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export type LibraryEvent = Extract<LiveEvent, { type: "library" }>["data"];

const libraryListeners = new Set<(event: LibraryEvent) => void>();

/**
 * The library has no client store: each open feed owns the page it shows. What it needs is
 * the news that rows joined a scrape, or that one item's media, transcript or analysis
 * changed. Returns the function that stops listening.
 */
export function onLibrary(listener: (event: LibraryEvent) => void): () => void {
  libraryListeners.add(listener);
  return () => {
    libraryListeners.delete(listener);
  };
}

export function emitLibrary(event: LibraryEvent): void {
  for (const listener of [...libraryListeners]) listener(event);
}

// ---------------------------------------------------------------------------
// Costs
// ---------------------------------------------------------------------------

/** The open project's spend (or all projects on the home screen). null until first loaded. */
export const costsStore = createStore<Costs | null>(null);

/** Apply a `cost` event to the loaded summary; the next full fetch fills in the breakdown. */
export function applyCost(costs: Costs | null, event: { project: string | null; usd_actual: number; usd_pending: number }): Costs | null {
  if (!costs || costs.project !== event.project) return costs;
  return { ...costs, usd_actual: event.usd_actual, usd_pending: event.usd_pending };
}

/** How full the project's soft cap is: `ok` below 80%, `warn` up to 100%, `over` past it. */
export function capState(costs: Costs | null): "ok" | "warn" | "over" {
  if (!costs?.project || costs.caps.project_usd <= 0) return "ok";
  const used = (costs.usd_actual + costs.usd_pending) / costs.caps.project_usd;
  return used > 1 ? "over" : used >= 0.8 ? "warn" : "ok";
}
