/**
 * The in-process event bus that feeds `GET /api/events`.
 *
 * Producers (the job runner, the ledger, the projects watcher) publish; the SSE route
 * subscribes one listener per open stream. Nothing is stored: a client that reconnects
 * refetches state, so a missed event costs a refresh, never correctness.
 */
import type { LiveEvent, LiveEventType } from "../../../apps/studio/src/lib/contract.ts";

export type StudioEvent = LiveEvent;
export type StudioEventData<T extends LiveEventType> = Extract<LiveEvent, { type: T }>["data"];
export type StudioEventListener = (event: StudioEvent) => void;

export interface StudioEventBus {
  publish<T extends LiveEventType>(type: T, data: StudioEventData<T>): void;
  /** Returns the function that removes the listener. */
  subscribe(listener: StudioEventListener): () => void;
  /** Open listeners, for diagnostics and tests. */
  readonly size: number;
}

export function createEventBus(): StudioEventBus {
  const listeners = new Set<StudioEventListener>();
  return {
    publish(type, data) {
      const event = { type, data } as StudioEvent;
      // A listener that throws (a stream that just closed) must not starve the others.
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch {
          listeners.delete(listener);
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get size() {
      return listeners.size;
    },
  };
}
