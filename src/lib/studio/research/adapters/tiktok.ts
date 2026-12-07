/** TikTok: `apidojo/tiktok-scraper`, one keyword search per run, charged per post. */
import { asNumber, asRecord, firstString, positive, unwrapRow } from "../rows.ts";
import { itemId, type ItemMetrics, type PlatformAdapter, type ScoutVideoFields } from "../types.ts";

const POST_EVENT = "apify-default-dataset-item";

export function normalizeTikTokItem(inputRaw: Record<string, unknown>): ScoutVideoFields | null {
  const raw = unwrapRow(inputRaw);
  const video = (raw.video ?? {}) as Record<string, unknown>;
  const channel = (raw.channel ?? raw.authorMeta ?? raw.author ?? {}) as Record<string, unknown>;
  const canonical = firstString(raw.postPage, raw.webVideoUrl, raw.url);
  if (!canonical) return null;

  const cdn = firstString(video.url, video.downloadAddr, video.playAddr, raw.videoUrl);
  const author = firstString(channel.username, channel.name, raw.authorName) ?? "unknown";
  const followers = asNumber(channel.followers ?? channel.fans ?? raw.authorFollowers) || null;
  const caption = firstString(raw.title, raw.text, raw.desc, raw.caption) ?? "";
  const durationRaw = asNumber(video.duration ?? raw.duration);
  const duration_s = durationRaw > 0 ? Math.round(durationRaw * 10) / 10 : null;
  const published_at = firstString(raw.uploadedAtFormatted, raw.createTimeISO, raw.publishedAt) ?? null;

  const metrics: ItemMetrics = {
    views: asNumber(raw.views ?? raw.playCount ?? video.playCount),
    likes: asNumber(raw.likes ?? raw.diggCount),
    comments: asNumber(raw.comments ?? raw.commentCount),
    shares: asNumber(raw.shares ?? raw.shareCount),
    saves: asNumber(raw.bookmarks ?? raw.collectCount ?? raw.saves),
  };

  return {
    platform: "tiktok",
    canonical_url: canonical,
    cdn_video_url: cdn,
    author: author.startsWith("@") ? author : `@${author}`,
    author_followers: followers,
    caption,
    duration_s,
    published_at,
    metrics,
  };
}

export function tiktokNativeId(canonicalUrl: string, rawId?: unknown): string | null {
  return /\/video\/(\d+)/.exec(canonicalUrl)?.[1] ?? firstString(rawId);
}

export const tiktok: PlatformAdapter = {
  platform: "tiktok",
  actor: "apidojo/tiktok-scraper",
  media: "video",
  fallbackPrices: { [POST_EVENT]: 0.0003 },

  buildInput(query, limit) {
    return { keywords: [query], maxItems: limit, includeSearchKeywords: true };
  },

  estimateUsd(limit, prices) {
    return limit * (prices[POST_EVENT] ?? this.fallbackPrices[POST_EVENT]!);
  },

  normalize(row) {
    const fields = normalizeTikTokItem(row);
    if (!fields) return null;
    const raw = unwrapRow(row);
    const id = itemId("tiktok", tiktokNativeId(fields.canonical_url, raw.id));
    if (!id) return null;
    const video = asRecord(raw.video);
    return {
      id,
      platform: "tiktok",
      media: "video",
      canonical_url: fields.canonical_url,
      author: fields.author,
      author_followers: fields.author_followers,
      title: null,
      caption: fields.caption || null,
      source_domain: null,
      published_at: fields.published_at,
      width: positive(video.width),
      height: positive(video.height),
      duration_s: fields.duration_s,
      metrics: fields.metrics,
      thumb_url: firstString(video.cover, video.thumbnail, video.originCover, raw.cover),
      media_url: fields.cdn_video_url,
      raw,
    };
  },
};
