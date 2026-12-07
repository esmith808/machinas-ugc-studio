/**
 * Watches the projects root and publishes a `project` event whenever a `project.json`
 * changes on disk, whoever wrote it: the Studio server, `os studio …` in a terminal, or an
 * agent editing the file. That is what makes an outside edit appear in the browser live.
 *
 * It only ever stats `<key>/project.json`. Events for media at any depth are ignored, and a
 * change is published once per new (mtime, size), so a burst of writes costs one refresh.
 */
import { existsSync, type FSWatcher, readdirSync, readFileSync, statSync, watch } from "node:fs";
import { join, sep } from "node:path";
import type { StudioEventBus } from "./events.ts";

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;

export interface WatchOptions {
  /** Quiet time after the last file event before the file is checked. */
  debounceMs?: number;
  /** Interval of the polling fallback, used only when the OS watch cannot start. */
  pollMs?: number;
}

/** Start watching. Returns the function that stops it. */
export function watchProjects(projectsDir: string, bus: StudioEventBus, options: WatchOptions = {}): () => void {
  const debounceMs = options.debounceMs ?? 40;
  const pollMs = options.pollMs ?? 1000;
  const signatures = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let stopped = false;

  const signatureOf = (key: string): string | null => {
    try {
      const st = statSync(join(projectsDir, key, "project.json"));
      return st.isFile() ? `${st.mtimeMs}:${st.size}` : null;
    } catch {
      return null;
    }
  };

  const updatedAt = (key: string): string | null => {
    try {
      const value = (JSON.parse(readFileSync(join(projectsDir, key, "project.json"), "utf8")) as { updated_at?: unknown }).updated_at;
      return typeof value === "string" ? value : null;
    } catch {
      // Mid-write or hand-edited into invalid JSON: still tell the client something changed.
      return null;
    }
  };

  const keysOnDisk = (): string[] => {
    try {
      return readdirSync(projectsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && KEY_RE.test(e.name))
        .map((e) => e.name);
    } catch {
      return [];
    }
  };

  const check = (key: string) => {
    if (stopped) return;
    const next = signatureOf(key);
    const prev = signatures.get(key) ?? null;
    if (next === prev) return;
    if (next === null) signatures.delete(key);
    else signatures.set(key, next);
    bus.publish("project", { key, updated_at: next === null ? null : updatedAt(key) });
  };

  const checkAll = () => {
    for (const key of new Set([...keysOnDisk(), ...signatures.keys()])) check(key);
  };

  const schedule = (key: string) => {
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        check(key);
      }, debounceMs),
    );
  };

  // What is already there is not news.
  for (const key of keysOnDisk()) {
    const sig = signatureOf(key);
    if (sig !== null) signatures.set(key, sig);
  }

  let watcher: FSWatcher | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  try {
    if (!existsSync(projectsDir)) throw new Error("projects root does not exist yet");
    watcher = watch(projectsDir, { recursive: true }, (_event, filename) => {
      if (!filename) {
        checkAll();
        return;
      }
      // `<key>` (folder created or removed) or `<key>/<file>` (project.json or its temp file).
      const parts = String(filename).split(sep);
      const key = parts[0];
      if (!key || parts.length > 2 || !KEY_RE.test(key)) return;
      schedule(key);
    });
    watcher.on("error", () => {
      watcher?.close();
      watcher = null;
      poll ??= setInterval(checkAll, pollMs);
    });
  } catch {
    poll = setInterval(checkAll, pollMs);
  }

  return () => {
    stopped = true;
    watcher?.close();
    if (poll) clearInterval(poll);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  };
}
