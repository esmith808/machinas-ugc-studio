/**
 * The montage build of the open project, as the server sees it now: which stages are cached,
 * whether the converted voice is the one the cut needs, the timeline and the log.
 *
 * It is read again when the project changes on disk and when a finish job ends, and never on
 * a clock. The last answer stays on screen while the next one loads.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, describeError } from "./api.ts";
import type { MontageState } from "./contract.ts";
import { useActiveJobs } from "./store.ts";

/** The jobs that change what a build would do or has done. */
export const FINISH_KINDS = ["montage.build", "voice.convert", "music.generate"] as const;

export interface MontageRead {
  montage: MontageState | null;
  /** Why the state could not be read; null while it is fine. */
  error: string | null;
  reload: () => void;
}

export function useMontage(projectKey: string, version: string): MontageRead {
  const [read, setRead] = useState<{ key: string; montage: MontageState | null; error: string | null }>({ key: projectKey, montage: null, error: null });
  const active = useActiveJobs(projectKey, FINISH_KINDS).length;
  const [tick, setTick] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const mine = ++latest.current;
    api.montage(projectKey).then(
      (montage) => {
        if (latest.current === mine) setRead({ key: projectKey, montage, error: null });
      },
      (err: unknown) => {
        if (latest.current === mine) setRead((prev) => ({ key: projectKey, montage: prev.key === projectKey ? prev.montage : null, error: describeError(err) }));
      },
    );
  }, [projectKey, version, active, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const own = read.key === projectKey;
  return { montage: own ? read.montage : null, error: own ? read.error : null, reload };
}
