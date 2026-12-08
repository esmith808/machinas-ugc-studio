import { getEnv } from "../../env.ts";
import type { GetHookdAdSignals } from "../../../../apps/studio/src/lib/contract.ts";
import { asRecord, firstString, hostOf, isoDate, positive } from "../research/rows.ts";
import type { NormalizedItem } from "../research/types.ts";

function httpsUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

/** The API returns signed media links. Only these public media origins may be fetched, including after redirects. */
export function getHookdMediaUrl(value: unknown): string | null {
  const url = httpsUrl(value);
  if (!url) return null;
  const host = url.hostname;
  if (host === "app.gethookd.ai" && url.pathname.startsWith("/api/v1/media/")) return url.href;
  if (host === "cdn.gethookd.ai" || host.endsWith(".fbcdn.net") || host.endsWith(".cdninstagram.com")) return url.href;
  return null;
}

export function adRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (record.structuredContent) return adRows(record.structuredContent);
  if (record.errors === true) throw new Error("GetHookd reported an error. Import a successful ad response.");
  if (record.data) return adRows(record.data);
  if (Array.isArray(record.content)) {
    const text = record.content.map(asRecord).find(block => block.type === "text" && typeof block.text === "string");
    if (text) return adRows(JSON.parse(String(text.text)));
  }
  if (record.id) return [record];
  throw new Error("Expected GetHookd ad rows or a search_ads / get_ad response.");
}

function count(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function normalizeGetHookdAd(value: unknown): NormalizedItem | null {
  const row = asRecord(value);
  const id = String(row.id ?? "");
  if (!/^[1-9][0-9]{0,19}$/.test(id)) return null;
  const media = Array.isArray(row.media) ? [...row.media] : [];
  for (const card of Array.isArray(row.ad_cards) ? row.ad_cards : []) {
    const nested = asRecord(card).media;
    if (Array.isArray(nested)) media.push(...nested);
  }
  if (!media.length && row.primary_image_url) media.push({ type: "image", url: row.primary_image_url });
  const asset = media.map(asRecord).find(m => (m.type === "video" || m.type === "image") &&
    [m.url, m.resized_url, m.download_url].some(getHookdMediaUrl));
  if (!asset) return null;
  const mediaUrl = getHookdMediaUrl(asset.url) ?? getHookdMediaUrl(asset.resized_url) ?? getHookdMediaUrl(asset.download_url);
  const type = asset.type === "video" ? "video" : "image";
  const share = httpsUrl(row.share_url);
  const canonical = share?.hostname === "app.gethookd.ai" && share.pathname.startsWith("/share/ad/")
    ? share.href : "https://app.gethookd.ai/share/ad/" + id;
  const transcripts = Array.isArray(row.transcripts) ? row.transcripts.map(asRecord) : [];
  const matches = transcripts.find(t => asset.ad_media_id != null && t.ad_media_id === asset.ad_media_id) ?? transcripts[0];
  const signals: GetHookdAdSignals = {
    platforms: Array.isArray(row.platform) ? row.platform.filter(v => typeof v === "string").join(", ") : firstString(row.platform),
    days_active: count(row.days_active), used_count: count(row.used_count),
    performance_tier: firstString(row.performance_score_title), cta: firstString(row.cta_text, row.cta_type),
    landing_page: httpsUrl(row.landing_page)?.href ?? null, hook: firstString(row.hook),
    transcript: firstString(matches?.transcript, matches?.text, matches?.transcription, row.transcript),
  };
  return {
    id: "gethookd:" + id, platform: "gethookd", media: type, canonical_url: canonical,
    author: firstString(asRecord(row.brand).name), author_followers: null, title: firstString(row.title),
    caption: firstString(row.body), source_domain: hostOf(signals.landing_page), published_at: isoDate(row.start_date),
    width: positive(asset.width), height: positive(asset.height), duration_s: type === "video" ? positive(asset.video_length_seconds ?? asset.video_length) : null,
    metrics: null, thumb_url: getHookdMediaUrl(asset.thumbnail_url) ?? (type === "image" ? mediaUrl : null), media_url: mediaUrl, raw: { ...signals },
  };
}

export interface GetHookdSearch {
  query: string;
  limit: number;
  platform?: "facebook" | "instagram";
  format?: "image" | "video";
}

export async function searchGetHookd(input: GetHookdSearch, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ rows: unknown[]; credits: number | null }> {
  const key = getEnv("GETHOOKD_API_KEY");
  if (!key) throw new Error("Set GETHOOKD_API_KEY for direct search, or import results from the GetHookd connector.");
  const url = new URL("https://app.gethookd.ai/api/v1/explore");
  url.searchParams.set("query", input.query);
  url.searchParams.set("per_page", String(input.limit));
  url.searchParams.set("status", "active");
  if (input.platform) url.searchParams.set("platform", input.platform);
  if (input.format) url.searchParams.set("ad-format", input.format);
  const response = await fetcher(url, {
    headers: { Authorization: "Bearer " + key, Accept: "application/json" }, redirect: "error",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error("GetHookd search returned HTTP " + response.status + (
    response.status === 401 || response.status === 403 ? ". Check the token and explore:read scope." :
    response.status === 402 ? ". The workspace has insufficient credits." : "."));
  const result = asRecord(await response.json());
  if (result.errors || !Array.isArray(result.data)) throw new Error("GetHookd returned an unexpected search response.");
  return { rows: result.data, credits: count(result.used_credits) };
}
