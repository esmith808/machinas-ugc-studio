/** Instagram Reels: `apidojo/instagram-scraper` with `getReels`, charged per post. Stored as `ig`. */
import { asNumber, asRecord, firstString, positive, unwrapRow } from "../rows.ts";
import { itemId, type ItemMetrics, type PlatformAdapter, type ScoutVideoFields } from "../types.ts";

const POST_EVENT = "apify-default-dataset-item";

export function normalizeIgItem(inputRaw: Record<string, unknown>): ScoutVideoFields | null {
  const raw = unwrapRow(inputRaw);
  const video = (raw.video ?? {}) as Record<string, unknown>;
  const isVideo =
    raw.isVideo === true ||
    String(raw.type ?? "").toLowerCase() === "video" ||
    Boolean(video.url || raw.videoUrl || raw.originalVideoUrl);
  if (!isVideo) return null;

  const owner = (raw.owner ?? {}) as Record<string, unknown>;
  const code = firstString(raw.code, raw.shortCode);
  const canonical =
    firstString(raw.url, raw.postUrl) ??
    (code ? `https://www.instagram.com/reel/${code}/` : null);
  if (!canonical) return null;

  const cdn = firstString(video.url, raw.videoUrl, raw.originalVideoUrl);
  const author = firstString(owner.username, raw.ownerUsername, raw.username) ?? "unknown";
  const followers = asNumber(owner.followersCount ?? raw.ownerFollowers) || null;
  const caption = firstString(raw.caption, raw.title, raw.text) ?? "";
  const durationRaw = asNumber(video.duration ?? raw.videoDuration ?? raw.duration);
  const duration_s = durationRaw > 0 ? Math.round(durationRaw * 10) / 10 : null;
  const published_at = firstString(raw.createdAt, raw.timestamp, raw.takenAt) ?? null;

  const metrics: ItemMetrics = {
    views: asNumber(video.playCount ?? video.igPlayCount ?? raw.videoPlayCount ?? raw.videoViewCount ?? raw.playCount ?? raw.views),
    likes: asNumber(raw.likeCount ?? raw.likesCount ?? raw.likes),
    comments: asNumber(raw.commentCount ?? raw.commentsCount ?? raw.comments),
    shares: asNumber(raw.shareCount ?? raw.sharesCount ?? raw.shares),
    saves: asNumber(raw.saveCount ?? raw.savesCount ?? raw.saves),
  };

  return {
    platform: "ig",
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

/** The shortcode names a reel on the site, so it is the id (`/reel/<code>/`, `/p/<code>/`). */
export function igNativeId(canonicalUrl: string, rawCode?: unknown): string | null {
  return firstString(rawCode) ?? /\/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/.exec(canonicalUrl)?.[1] ?? null;
}

export const instagram: PlatformAdapter = {
  platform: "ig",
  actor: "apidojo/instagram-scraper",
  media: "video",
  fallbackPrices: { [POST_EVENT]: 0.0005 },

  buildInput(query, limit) {
    return { keywords: [query], maxItems: limit, getReels: true };
  },

  estimateUsd(limit, prices) {
    return limit * (prices[POST_EVENT] ?? this.fallbackPrices[POST_EVENT]!);
  },

  normalize(row) {
    const fields = normalizeIgItem(row);
    if (!fields) return null;
    const raw = unwrapRow(row);
    const id = itemId("ig", igNativeId(fields.canonical_url, raw.code ?? raw.shortCode));
    if (!id) return null;
    const video = asRecord(raw.video);
    const image = asRecord(raw.image);
    return {
      id,
      platform: "ig",
      media: "video",
      canonical_url: fields.canonical_url,
      author: fields.author,
      author_followers: fields.author_followers,
      title: null,
      caption: fields.caption || null,
      source_domain: null,
      published_at: fields.published_at,
      width: positive(video.width ?? image.width),
      height: positive(video.height ?? image.height),
      duration_s: fields.duration_s,
      metrics: fields.metrics,
      thumb_url: firstString(image.url, raw.displayUrl, raw.thumbnailUrl, raw.thumbnail),
      media_url: fields.cdn_video_url,
      raw,
    };
  },
};
