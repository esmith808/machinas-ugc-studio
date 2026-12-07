/**
 * The one live connection: a single EventSource on `GET /api/events`.
 *
 * `job` and `cost` events go straight into their stores; `project` events are handed to the
 * project store, which decides when to refetch. The browser reconnects a dropped stream by
 * itself; while it is down, the project store falls back to polling.
 *
 * One stream per tab is one of the browser's six connections to this origin for as long as
 * the tab is open, so more than five Studio tabs at once will stall. One tab is the design.
 */
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon.tsx";
import { api } from "../lib/api.ts";
import type { Job, LiveEvent } from "../lib/contract.ts";
import { ago } from "../lib/format.ts";
import { applyCost, costsStore, createStore, emitLibrary, jobsStore, upsertJob } from "../lib/store.ts";

export type StreamState = "connecting" | "open" | "retrying";

export const streamStore = createStore<StreamState>("connecting");

type DataOf<T extends LiveEvent["type"]> = Extract<LiveEvent, { type: T }>["data"];

export interface LiveHandlers {
  /** A project.json changed on disk, whoever wrote it. */
  onProject(data: DataOf<"project">): void;
  /** The stream opened or re-opened: anything may have been missed, so refetch. */
  onOpen(): void;
}

/** How long to wait before replacing a stream the browser gave up on. */
const REOPEN_MS = 3000;

function parse<T>(event: Event): T | null {
  try {
    return JSON.parse((event as MessageEvent<string>).data) as T;
  } catch {
    return null;
  }
}

export async function loadJobs(): Promise<void> {
  try {
    jobsStore.set((await api.jobs()).jobs);
  } catch {
    // offline: the list refills when the stream re-opens
  }
}

let costTimer: ReturnType<typeof setTimeout> | null = null;

/** A `cost` event carries the totals; the breakdown by provider and step is fetched once things settle. */
function refreshCostsSoon(): void {
  if (costTimer) clearTimeout(costTimer);
  costTimer = setTimeout(async () => {
    costTimer = null;
    const shown = costsStore.get();
    if (!shown) return;
    try {
      const next = await api.costs(shown.project);
      if (costsStore.get()?.project === next.project) costsStore.set(next);
    } catch {
      // offline: the totals from the event stand
    }
  }, 500);
}

/** Open the stream. Returns the function that closes it for good. */
export function connectLive(handlers: LiveHandlers): () => void {
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const open = () => {
    if (closed) return;
    const es = new EventSource("/api/events");
    source = es;
    es.onopen = () => {
      streamStore.set("open");
      void loadJobs();
      handlers.onOpen();
    };
    es.onerror = () => {
      streamStore.set("retrying");
      // CONNECTING means the browser is retrying on its own; CLOSED means it will not.
      if (es.readyState === EventSource.CLOSED && !closed) {
        es.close();
        timer = setTimeout(open, REOPEN_MS);
      }
    };
    es.addEventListener("job", (e) => {
      const job = parse<Job>(e);
      if (job) jobsStore.update((jobs) => upsertJob(jobs, job));
    });
    es.addEventListener("cost", (e) => {
      const cost = parse<DataOf<"cost">>(e);
      if (!cost) return;
      costsStore.update((costs) => applyCost(costs, cost));
      refreshCostsSoon();
    });
    es.addEventListener("library", (e) => {
      const data = parse<DataOf<"library">>(e);
      if (data) emitLibrary(data);
    });
    es.addEventListener("project", (e) => {
      const data = parse<DataOf<"project">>(e);
      if (data) handlers.onProject(data);
    });
  };

  const drop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    source?.close();
    source = null;
  };

  // A page the browser keeps in its back/forward cache would keep its stream too, and a
  // browser allows six connections to one origin: six cached pages and nothing else loads.
  // So the stream is released when the page is hidden for good and reopened if it returns.
  const onHide = () => {
    drop();
    streamStore.set("connecting");
  };
  const onShow = (e: Event) => {
    if ((e as PageTransitionEvent).persisted && !source) open();
  };
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", onShow);

  open();
  return () => {
    closed = true;
    window.removeEventListener("pagehide", onHide);
    window.removeEventListener("pageshow", onShow);
    drop();
  };
}

/** What the operator sees: how fresh the screen is, and why it might not be. */
export type LiveState = "connecting" | "live" | "polling" | "editing" | "hidden" | "offline";

const LIVE_TEXT: Record<LiveState, string> = {
  connecting: "Connecting",
  live: "Live",
  polling: "Live · polling",
  editing: "Paused while editing",
  hidden: "Paused",
  offline: "Offline · retrying",
};

const LIVE_TITLE: Record<LiveState, string> = {
  connecting: "Opening the live stream",
  live: "Changes on disk appear here as they happen",
  polling: "The live stream is down; checking every 3 seconds instead",
  editing: "Updates wait while you type, so nothing you write is replaced",
  hidden: "Updates resume when this tab is visible",
  offline: "Can't reach the Studio server. Is `bun run start` running?",
};

export function LiveChip({ state, lastSync }: { state: LiveState; lastSync: number | null }) {
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);
  const synced = lastSync ? ago(new Date(lastSync).toISOString()) : null;
  const on = state === "live" || state === "polling";
  return (
    <span className={`live is-${state}`} role="status" aria-live="polite" title={`${LIVE_TITLE[state]}${synced ? ` · last update ${synced}` : ""}`}>
      {state === "editing" || state === "hidden" ? <Icon name="clock" /> : <span className="live-dot" aria-hidden="true" />}
      <span className="live-word">{LIVE_TEXT[state]}</span>
      {on && synced ? <span className="live-age num">{synced}</span> : null}
    </span>
  );
}
