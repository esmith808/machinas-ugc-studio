/**
 * TikTok and Instagram Reels are one feed module with two skins. A third platform (Shorts)
 * would be one more object here; the gap and radius of each skin live in research.css under
 * `[data-skin]`, because the radius alone tells you which feed you are in.
 */
import type { LibraryItem } from "../../../lib/contract.ts";

export type VideoPlatform = "tiktok" | "ig";
export type MetricKey = "views" | "likes" | "comments" | "shares" | "saves";

export interface Skin {
  platform: VideoPlatform;
  /** What one item is called. */
  noun: string;
  plural: string;
  /** TikTok keeps the action rail inside the frame; Reels puts it outside, with labels. */
  railInside: boolean;
  metrics: readonly MetricKey[];
}

export const SKINS: Record<VideoPlatform, Skin> = {
  tiktok: { platform: "tiktok", noun: "TikTok", plural: "TikToks", railInside: true, metrics: ["views", "likes", "comments", "shares", "saves"] },
  // Reels rarely report shares or saves: they are left out rather than shown as 0.
  ig: { platform: "ig", noun: "Reel", plural: "Reels", railInside: false, metrics: ["views", "likes", "comments"] },
};

export const METRIC_LABEL: Record<MetricKey, string> = { views: "Views", likes: "Likes", comments: "Comments", shares: "Shares", saves: "Saves" };

/** The metrics a skin shows for one item: its own list, minus the ones the scrape did not carry. */
export function shownMetrics(skin: Skin, item: Pick<LibraryItem, MetricKey>): Array<{ key: MetricKey; value: number }> {
  const out: Array<{ key: MetricKey; value: number }> = [];
  for (const key of skin.metrics) {
    const value = item[key];
    if (value !== null && value !== undefined) out.push({ key, value });
  }
  return out;
}

/** `tiktok:7705…` → `/api/library/media/tiktok/7705….jpg`: where an item's cached cover is served. */
export function coverUrl(itemId: string | null | undefined): string | null {
  const at = itemId ? itemId.indexOf(":") : -1;
  if (!itemId || at < 1) return null;
  return `/api/library/media/${encodeURIComponent(itemId.slice(0, at))}/${encodeURIComponent(itemId.slice(at + 1))}.jpg`;
}
