/**
 * Bringing one library item's media onto disk: the cover at scrape time, the video (and its
 * playback proxy) or the full-size image on demand. Every function is safe to call twice.
 */
import { existsSync, renameSync } from "node:fs";
import { extname } from "node:path";
import { buildProxy, probeMedia } from "../../studio-media.ts";
import { downloadImage, downloadVideoWithFallback, grabFrame } from "./download.ts";
import { downloadGetHookdImage, downloadGetHookdVideo } from "./gethookd-media.ts";
import type { ItemRow, Library } from "./library.ts";

const REFERER: Record<string, string> = {
  pinterest: "https://www.pinterest.com/",
  tiktok: "https://www.tiktok.com/",
  ig: "https://www.instagram.com/",
};

/** Cache one item's cover. Returns true when the item has a cover on disk afterwards. */
export async function cacheThumb(library: Library, id: string, signal?: AbortSignal, fetchImage?: typeof downloadImage): Promise<boolean> {
  const row = library.get(id);
  if (!row) return false;
  if (library.mediaPath(id, "thumb")) return true;
  if (!row.remote_thumb) return false;
  const target = library.fileFor(id, "thumb");
  try {
    const readImage = fetchImage ?? (row.platform === "gethookd" ? downloadGetHookdImage : downloadImage);
    const written = await readImage(row.remote_thumb, target.abs.slice(0, -".jpg".length), { signal, referer: REFERER[row.platform] });
    // Covers are served by name, so whatever the CDN sent is stored under the one `.jpg` name.
    if (written !== target.abs) renameSync(written, target.abs);
    library.setFiles(id, { thumb_file: target.rel });
    return true;
  } catch {
    return false;
  }
}

/** Cache covers for many items, a few at a time. Failures leave a placeholder tile, nothing more. */
export async function cacheThumbs(
  library: Library,
  ids: readonly string[],
  options: { signal?: AbortSignal; concurrency?: number; fetchers?: Partial<MediaFetchers> } = {},
): Promise<number> {
  let next = 0;
  let cached = 0;
  const worker = async () => {
    while (next < ids.length && !options.signal?.aborted) {
      const id = ids[next++]!;
      if (await cacheThumb(library, id, options.signal, options.fetchers?.image)) cached++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 8, ids.length) }, worker));
  return cached;
}

export type MediaFetchers = {
  video: typeof downloadVideoWithFallback;
  image: typeof downloadImage;
};

const DEFAULT_FETCHERS: MediaFetchers = { video: downloadVideoWithFallback, image: downloadImage };

/**
 * Make sure the item's own media is local: a video is downloaded, probed and given a proxy
 * and a cover; a pin gets its full-size image. Returns the refreshed row.
 */
export async function ensureMedia(
  library: Library,
  id: string,
  options: { progress?: (fraction: number, label: string) => void; fetchers?: Partial<MediaFetchers> } = {},
): Promise<ItemRow> {
  const row = library.get(id);
  if (!row) throw new Error(`Item not found: ${id}`);
  const defaults = row.platform === "gethookd" ? { image: downloadGetHookdImage, video: downloadGetHookdVideo } : DEFAULT_FETCHERS;
  const fetchers: MediaFetchers = { ...defaults, ...options.fetchers };
  const progress = options.progress ?? (() => {});

  if (row.media === "image") {
    if (library.mediaPath(id, "media")) return row;
    const remote = row.remote_media ?? row.remote_thumb;
    if (!remote) throw new Error("This pin has no image address to fetch");
    progress(0.2, "Fetching the full-size image");
    const base = library.fileFor(id, "media", ".x").abs.slice(0, -".x".length);
    const written = await fetchers.image(remote, base, { referer: REFERER[row.platform] });
    library.setFiles(id, { media_file: library.fileFor(id, "media", extname(written)).rel });
    return library.get(id)!;
  }

  const media = library.fileFor(id, "media");
  const proxy = library.fileFor(id, "proxy");
  if (!library.mediaPath(id, "media") && !existsSync(media.abs)) {
    progress(0.1, "Downloading the video");
    await fetchers.video(row.canonical_url, row.remote_media, media.abs);
  }
  const probe = await probeMedia(media.abs);
  if (!existsSync(proxy.abs)) {
    progress(0.6, "Building the playback proxy");
    await buildProxy(media.abs, proxy.abs);
  }
  const thumb = library.fileFor(id, "thumb");
  if (!existsSync(thumb.abs)) {
    try {
      await grabFrame(proxy.abs, thumb.abs);
    } catch {
      // a video without a cover still plays
    }
  }
  library.setFiles(id, {
    media_file: media.rel,
    proxy_file: proxy.rel,
    ...(existsSync(thumb.abs) ? { thumb_file: thumb.rel } : {}),
    ...(probe.width && probe.height ? { width: probe.width, height: probe.height } : {}),
    ...(probe.duration_s ? { duration_s: Math.round(probe.duration_s * 10) / 10 } : {}),
  });
  progress(1, "Ready");
  return library.get(id)!;
}
