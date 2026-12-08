/**
 * Research vocabulary shared by the adapters, the library and the scrape job.
 *
 * An Item is one scraped pin, TikTok or Reel; its id is `platform:nativeId`. The wire shape
 * the browser sees (`LibraryItem`) lives in the contract; `NormalizedItem` is what an adapter
 * turns one provider row into, before it is stored.
 */
import type { ItemMedia, Platform } from "../../../../apps/studio/src/lib/contract.ts";

export type { ItemMedia, Platform };

export const PLATFORM_IDS: readonly Platform[] = ["pinterest", "tiktok", "ig", "gethookd"];

export interface ItemMetrics {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
}

export interface ItemScores {
  outlier_score: number;
  creator_lift: number;
  engagement_rate: number;
}

/** What the two video normalisers have always returned (the `ScoutItem` core). */
export interface ScoutVideoFields {
  platform: "tiktok" | "ig";
  canonical_url: string;
  cdn_video_url: string | null;
  author: string;
  author_followers: number | null;
  caption: string;
  duration_s: number | null;
  published_at: string | null;
  metrics: ItemMetrics;
}

export interface NormalizedItem {
  /** `platform:nativeId` */
  id: string;
  platform: Platform;
  media: ItemMedia;
  canonical_url: string;
  author: string | null;
  author_followers: number | null;
  title: string | null;
  caption: string | null;
  source_domain: string | null;
  published_at: string | null;
  width: number | null;
  height: number | null;
  duration_s: number | null;
  /** Videos only. A pin carries no view metrics. */
  metrics: ItemMetrics | null;
  /** Remote cover (video) or feed-size image (pin). Cached to disk at scrape time. */
  thumb_url: string | null;
  /** Remote video file, or the pin's full-size image. Fetched on demand. */
  media_url: string | null;
  raw: Record<string, unknown>;
}

/** Charge per event of one actor, in USD, keyed by Apify's event name. */
export type ActorPrices = Record<string, number>;

/** The seam that makes Pinterest a peer of TikTok and Instagram. */
export interface PlatformAdapter {
  platform: Platform;
  actor: string;
  media: ItemMedia;
  /** Used until the actor's live `pricingInfos` have been read (and when they cannot be). */
  fallbackPrices: ActorPrices;
  buildInput(query: string, limit: number): Record<string, unknown>;
  estimateUsd(limit: number, prices: ActorPrices): number;
  normalize(row: Record<string, unknown>): NormalizedItem | null;
}

const NATIVE_ID_RE = /^[A-Za-z0-9_-]{1,96}$/;
export const ITEM_ID_RE = /^(pinterest|tiktok|ig|gethookd):[A-Za-z0-9_-]{1,96}$/;

/** `tiktok` + `7705…` → `tiktok:7705…`, or null when the native id cannot name a file. */
export function itemId(platform: Platform, nativeId: string | null | undefined): string | null {
  return nativeId && NATIVE_ID_RE.test(nativeId) ? `${platform}:${nativeId}` : null;
}

export function splitItemId(id: string): { platform: Platform; nativeId: string } | null {
  if (!ITEM_ID_RE.test(id)) return null;
  const at = id.indexOf(":");
  return { platform: id.slice(0, at) as Platform, nativeId: id.slice(at + 1) };
}
