/**
 * `debug.sleep`: a free job that waits, reports progress, and can be told to fail.
 *
 * It calls no provider. It exists so the queue, the live stream and the Jobs drawer can be
 * exercised end to end (`os studio job run debug.sleep --input '{"ms":2000}'`) before the
 * paid kinds land.
 */
import { JobFailure, type JobKind } from "../jobs.ts";

export interface DebugSleepInput {
  ms: number;
  fail: boolean;
}

const MAX_MS = 60_000;
const TICKS = 10;

export const debugSleep: JobKind<DebugSleepInput> = {
  kind: "debug.sleep",
  step: null,
  lane: "local-media",

  parse(input) {
    const ms = input.ms ?? 1000;
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0 || ms > MAX_MS) {
      throw new Error(`ms must be a number between 0 and ${MAX_MS}`);
    }
    if (input.fail !== undefined && typeof input.fail !== "boolean") throw new Error("fail must be a boolean");
    const extra = Object.keys(input).filter((k) => k !== "ms" && k !== "fail");
    if (extra.length) throw new Error(`Unknown field(s): ${extra.join(", ")}`);
    return { ms: Math.round(ms), fail: input.fail === true };
  },

  async run({ input, signal, progress }) {
    const step = input.ms / TICKS;
    for (let i = 1; i <= TICKS; i++) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, step);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });
      progress(i / TICKS, `Waited ${Math.round(step * i)} of ${input.ms} ms`);
    }
    if (input.fail) throw new JobFailure("debug.sleep was asked to fail", true);
    return { result: { slept_ms: input.ms } };
  },
};
