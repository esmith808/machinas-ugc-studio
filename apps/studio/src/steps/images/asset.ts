/** Small pure reads of one reference image: where it stands and which version to show. */
import type { Asset, AssetVersion } from "../../lib/contract.ts";

export type ReviewState = "pending" | "approved" | "rejected";

export function reviewState(a: Pick<Asset, "approved" | "rejected">): ReviewState {
  return a.approved ? "approved" : a.rejected ? "rejected" : "pending";
}

/** The version shown first: the hero when one is chosen, else the newest. */
export function shownVersion(a: Pick<Asset, "hero_version" | "versions">): number {
  return a.hero_version ?? a.versions.at(-1)?.version ?? 0;
}

export function findVersion(a: Pick<Asset, "versions">, version: number): AssetVersion | undefined {
  return a.versions.find((v) => v.version === version) ?? a.versions.at(-1);
}

/** What a new image is called by default: the kind, then the first free number. */
export function suggestAssetId(kind: Asset["kind"], taken: Iterable<string>): string {
  const base = kind === "character" ? "creator" : kind === "keyframe" ? "scene" : kind === "environment" ? "setting" : kind;
  const ids = new Set(taken);
  if (!ids.has(base)) return base;
  for (let n = 2; ; n++) if (!ids.has(`${base}-${n}`)) return `${base}-${n}`;
}
