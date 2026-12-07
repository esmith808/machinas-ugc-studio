/**
 * Pinterest: `epctex/pinterest-scraper`, one keyword search per run.
 *
 * `getDetails` MUST stay false. The actor's default is true, which bills a "pin detail" event
 * for every pin: thirty times the list price. A feed needs the image, its size, the title and
 * the link, and the list result carries all four.
 */
import { asRecord, firstString, hostOf, isoDate, positive, unwrapRow } from "../rows.ts";
import { itemId, type PlatformAdapter } from "../types.ts";

const SEARCH_EVENT = "search-pins";
const PIN_EVENT = "dataset-item";
/** Pins the search event already pays for. */
const FREE_PINS = 15;

interface PinImage {
  url: string;
  width: number | null;
  height: number | null;
}

function imageAt(images: Record<string, unknown>, ...sizes: string[]): PinImage | null {
  for (const size of sizes) {
    const entry = asRecord(images[size]);
    const url = firstString(entry.url);
    if (url) return { url, width: positive(entry.width), height: positive(entry.height) };
  }
  return null;
}

export const pinterest: PlatformAdapter = {
  platform: "pinterest",
  actor: "epctex/pinterest-scraper",
  media: "image",
  fallbackPrices: { [SEARCH_EVENT]: 0.0015, [PIN_EVENT]: 0.0001 },

  buildInput(query, limit) {
    return { search: query, maxItems: limit, getDetails: false, includeComments: false, includeCommentReplies: false };
  },

  estimateUsd(limit, prices) {
    const search = prices[SEARCH_EVENT] ?? this.fallbackPrices[SEARCH_EVENT]!;
    const pin = prices[PIN_EVENT] ?? this.fallbackPrices[PIN_EVENT]!;
    return search + Math.max(0, limit - FREE_PINS) * pin;
  },

  normalize(row) {
    const raw = unwrapRow(row);
    if (raw.type !== undefined && raw.type !== "pin") return null;
    const url = firstString(raw.url, raw.link);
    const id = itemId("pinterest", firstString(raw.id) ?? (url ? (/\/pin\/([A-Za-z0-9_-]+)/.exec(url)?.[1] ?? null) : null));
    if (!id) return null;

    const images = asRecord(raw.images);
    // 474 wide is the 236 px column at 2× density; the largest size is kept for the lightbox and for saving.
    const thumb = imageAt(images, "474x", "236x", "736x", "orig");
    const full = imageAt(images, "orig", "736x", "474x") ?? thumb;
    const fallback = firstString(raw.image, raw.imageUrl, asRecord(raw.image).url);
    if (!thumb && !fallback) return null;

    const pinner = asRecord(raw.pinner ?? raw.owner);
    const username = firstString(pinner.username);
    const link = firstString(raw.link);
    return {
      id,
      platform: "pinterest",
      media: "image",
      canonical_url: firstString(raw.url) ?? `https://www.pinterest.com/pin/${id.slice("pinterest:".length)}/`,
      author: username ? `@${username}` : firstString(pinner.full_name),
      author_followers: positive(pinner.follower_count),
      title: firstString(raw.grid_title, raw.title),
      caption: firstString(raw.description),
      source_domain: firstString(raw.domain) ?? hostOf(link),
      published_at: isoDate(raw.created_at),
      width: full?.width ?? thumb?.width ?? null,
      height: full?.height ?? thumb?.height ?? null,
      duration_s: null,
      metrics: null,
      thumb_url: thumb?.url ?? fallback,
      media_url: full?.url ?? fallback,
      raw,
    };
  },
};
