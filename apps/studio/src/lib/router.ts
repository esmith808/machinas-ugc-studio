/**
 * Path routing. The server's SPA fallback answers every one of these with index.html.
 *
 *   /                                 Projects home
 *   /p/<key>                          the project's first step that is not done
 *   /p/<key>/research/<tab?>          Research (tab: moodboard)
 *   /p/<key>/script                   Brief & Script
 *   /p/<key>/images/<assetId?>        Reference Images
 *   /p/<key>/clips/<clipId?>          Clips
 *   /p/<key>/audio                    Voice & Music
 *   /p/<key>/montage                  Montage & Export
 *
 * The v1 paths still resolve: /p/<key>/assets → images, /p/<key>/sequences?seq=<id> → clips.
 */
import { useEffect, useState, type MouseEvent } from "react";
import { STEPS, type StepId, type Steps } from "./contract.ts";

export const STEP_META: ReadonlyArray<{ id: StepId; label: string; title: string; key: string }> = [
  { id: "research", label: "Research", title: "Research", key: "1" },
  { id: "script", label: "Script", title: "Brief & Script", key: "2" },
  { id: "images", label: "Images", title: "Reference Images", key: "3" },
  { id: "clips", label: "Clips", title: "Clips", key: "4" },
  { id: "audio", label: "Audio", title: "Voice & Music", key: "5" },
  { id: "montage", label: "Montage", title: "Montage & Export", key: "6" },
];

export interface Route {
  /** Project folder name; null on the projects home. */
  key: string | null;
  /** null with a key means "wherever this project is up to". */
  step: StepId | null;
  /** The step's own selection: a research tab, an asset id, a clip id. */
  sub: string | null;
}

const HOME: Route = { key: null, step: null, sub: null };

/** Steps that take a second path segment. */
const HAS_SUB: ReadonlySet<StepId> = new Set(["research", "images", "clips"]);

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseRoute(pathname: string, search = ""): Route {
  const parts = pathname.split("/").filter(Boolean).map(decode);
  if (parts[0] !== "p" || !parts[1]) return HOME;
  const key = parts[1];
  const segment = parts[2] ?? null;
  if (segment === "assets") return { key, step: "images", sub: null };
  if (segment === "sequences") return { key, step: "clips", sub: new URLSearchParams(search).get("seq") };
  const step = STEPS.find((s) => s === segment) ?? null;
  if (!step) return { key, step: null, sub: null };
  return { key, step, sub: HAS_SUB.has(step) ? (parts[3] ?? null) : null };
}

export function hrefFor(route: { key: string | null; step?: StepId | null; sub?: string | null }): string {
  if (!route.key) return "/";
  const base = `/p/${encodeURIComponent(route.key)}`;
  if (!route.step) return base;
  const sub = route.sub && HAS_SUB.has(route.step) ? `/${encodeURIComponent(route.sub)}` : "";
  return `${base}/${route.step}${sub}`;
}

/** Where a project is up to: its first step that is not done, or Montage when all are. */
export function firstOpenStep(steps: Steps): StepId {
  return STEPS.find((id) => steps[id].state !== "done") ?? "montage";
}

const EVENT = "studio:navigate";

export function navigate(href: string, replace = false): void {
  if (href === window.location.pathname + window.location.search) return;
  if (replace) history.replaceState(null, "", href);
  else history.pushState(null, "", href);
  window.dispatchEvent(new Event(EVENT));
}

/** onClick for internal <a>: plain left clicks route in-app, modified clicks open a tab. */
export function linkClick(href: string) {
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href);
  };
}

export function useRoute(): Route {
  const read = () => parseRoute(window.location.pathname, window.location.search);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const sync = () => setRoute(read());
    window.addEventListener("popstate", sync);
    window.addEventListener(EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(EVENT, sync);
    };
  }, []);
  return route;
}
