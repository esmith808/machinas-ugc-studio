import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { getHookdMediaUrl } from "../providers/gethookd.ts";

async function getMedia(url: string, signal: AbortSignal): Promise<Response> {
  let target = getHookdMediaUrl(url);
  for (let i = 0; target && i <= 4; i++) {
    const response = await fetch(target, { redirect: "manual", signal });
    if (response.ok) return response;
    await response.body?.cancel();
    const next = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !next) throw new Error("GetHookd media returned HTTP " + response.status + ". Refresh the ad if its signed link expired.");
    target = getHookdMediaUrl(new URL(next, target).href);
  }
  throw new Error("Unsupported GetHookd media redirect");
}

const IMAGE_EXTS: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/avif": ".avif", "image/gif": ".gif" };

async function saveMedia(url: string, base: string, video: boolean, signal?: AbortSignal): Promise<string> {
  const timeout = AbortSignal.timeout(60_000);
  const response = await getMedia(url, signal ? AbortSignal.any([signal, timeout]) : timeout);
  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.toLowerCase().trim();
  const max = (video ? 200 : 25) * 1024 * 1024;
  const ext = video ? "" : IMAGE_EXTS[type];
  if (!response.body || (video ? !type.startsWith("video/") : !ext) || Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    throw new Error("Unexpected GetHookd media format or size");
  }
  const dest = base + ext;
  await mkdir(dirname(dest), { recursive: true });
  const tmp = dest + ".tmp." + randomUUID();
  const reader = response.body.getReader();
  const file = await open(tmp, "wx");
  try {
    let bytes = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > max) throw new Error("GetHookd media exceeds the size limit");
      await file.writeFile(chunk.value);
    }
    if (!bytes) throw new Error("Empty GetHookd media");
    await file.close();
    await rename(tmp, dest);
    return dest;
  } finally {
    await reader.cancel().catch(() => {});
    await file.close();
    await rm(tmp, { force: true });
  }
}

export const downloadGetHookdImage = (url: string, base: string, options: { signal?: AbortSignal; referer?: string } = {}) => saveMedia(url, base, false, options.signal);
export async function downloadGetHookdVideo(_canonical: string, url: string | null, dest: string): Promise<void> {
  if (!url) throw new Error("This GetHookd ad has no playable video");
  await saveMedia(url, dest, true);
}
