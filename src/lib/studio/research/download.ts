/**
 * Getting media onto disk: videos (CDN first, then yt-dlp), images, and the still frames
 * the feeds use as covers. Platform CDN links expire within hours and the app's CSP forbids
 * remote media, so everything the browser shows is fetched here first.
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { resolveMediaBinary } from "../../studio-media.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export async function downloadVideoWithFallback(
  canonicalUrl: string,
  cdnUrl: string | null,
  destPath: string,
): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });

  // 1. Direct CDN fetch first (fastest & avoids TikTok/IG page scraping)
  if (cdnUrl && /^https?:\/\//i.test(cdnUrl)) {
    try {
      const resp = await fetch(cdnUrl, {
        headers: {
          "User-Agent": BROWSER_UA,
          Referer: canonicalUrl.includes("instagram")
            ? "https://www.instagram.com/"
            : "https://www.tiktok.com/",
        },
        redirect: "follow",
      });
      if (resp.ok) {
        const ct = resp.headers.get("content-type") ?? "";
        const buf = await resp.arrayBuffer();
        if (buf.byteLength > 50_000 && !ct.includes("text/html")) {
          writeFileSync(destPath, new Uint8Array(buf));
          return;
        }
      }
    } catch {
      // Fall through to yt-dlp
    }
  }

  const ytDlp = Bun.which("yt-dlp");
  if (!ytDlp) {
    throw new Error("yt-dlp binary not found in PATH");
  }

  const runYtDlp = async (extraArgs: string[]): Promise<{ code: number; stderr: string }> => {
    const proc = Bun.spawn(
      [
        ytDlp,
        "--no-playlist",
        "-f",
        "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
        "--merge-output-format",
        "mp4",
        ...extraArgs,
        "-o",
        destPath,
        canonicalUrl,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    return { code, stderr };
  };

  // 2. Standard yt-dlp
  const first = await runYtDlp([]);
  if (first.code === 0 && existsSync(destPath)) return;

  // 3. Cookie fallback only on auth/rate-limit errors
  if (/401|403|429|login|cookies/i.test(first.stderr)) {
    const second = await runYtDlp(["--cookies-from-browser", "chrome"]);
    if (second.code === 0 && existsSync(destPath)) return;
    throw new Error(`yt-dlp (with chrome cookies) failed: ${second.stderr.trim()}`);
  }

  throw new Error(`yt-dlp failed: ${first.stderr.trim()}`);
}

const IMAGE_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/**
 * Fetch one remote image to `<destBase><ext>`, the extension taken from what the server
 * says it is. Returns the path written. Written to a temp name first, so a reader never
 * sees half a file.
 */
export async function downloadImage(url: string, destBase: string, options: { signal?: AbortSignal; referer?: string } = {}): Promise<string> {
  if (!/^https:\/\//i.test(url)) throw new Error("Image URL must be https");
  const resp = await fetch(url, {
    headers: { "User-Agent": BROWSER_UA, ...(options.referer ? { Referer: options.referer } : {}) },
    redirect: "follow",
    signal: options.signal,
  });
  if (!resp.ok) throw new Error(`Image fetch failed (HTTP ${resp.status})`);
  const type = (resp.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const ext = IMAGE_EXT[type];
  if (!ext) throw new Error(`Not an image (${type || "no content type"})`);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) throw new Error(`Image size out of range (${bytes.byteLength} bytes)`);
  const dest = `${destBase}${ext}`;
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp.${process.pid}`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, dest);
  return dest;
}

async function ffmpeg(args: string[]): Promise<void> {
  const bin = resolveMediaBinary("ffmpeg");
  if (!bin) throw new Error("ffmpeg binary not found in PATH");
  const proc = Bun.spawn([bin, "-y", "-hide_banner", "-loglevel", "error", ...args], { stdout: "ignore", stderr: "pipe" });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${stderr.trim().slice(-300)}`);
}

/** One JPEG frame of a video, `width` pixels wide, for a feed cover. */
export async function grabFrame(videoPath: string, destJpg: string, options: { atS?: number; width?: number } = {}): Promise<void> {
  mkdirSync(dirname(destJpg), { recursive: true });
  const tmp = `${destJpg}.tmp.${process.pid}.jpg`;
  try {
    await ffmpeg(["-ss", String(options.atS ?? 0.5), "-i", videoPath, "-frames:v", "1", "-vf", `scale=${options.width ?? 480}:-2`, "-q:v", "4", tmp]);
    renameSync(tmp, destJpg);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** A JPEG copy of an image no wider than `width`: what a feed tile loads. */
export async function scaleImage(srcPath: string, destJpg: string, width = 474): Promise<void> {
  mkdirSync(dirname(destJpg), { recursive: true });
  const tmp = `${destJpg}.tmp.${process.pid}.jpg`;
  try {
    await ffmpeg(["-i", srcPath, "-frames:v", "1", "-vf", `scale='min(${width},iw)':-2`, "-q:v", "4", tmp]);
    renameSync(tmp, destJpg);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** `count` evenly spaced JPEG frames, as base64, for a model that reads images. */
export async function sampleFrames(videoPath: string, durationS: number, count: number, width = 384): Promise<Array<{ at_s: number; jpeg_base64: string }>> {
  const bin = resolveMediaBinary("ffmpeg");
  if (!bin) throw new Error("ffmpeg binary not found in PATH");
  const span = Math.max(durationS, 0.5);
  const frames: Array<{ at_s: number; jpeg_base64: string }> = [];
  for (let i = 0; i < count; i++) {
    const at = Math.round(((i + 0.5) / count) * span * 10) / 10;
    const proc = Bun.spawn(
      [bin, "-hide_banner", "-loglevel", "error", "-ss", String(at), "-i", videoPath, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "6", "-f", "image2pipe", "-c:v", "mjpeg", "-"],
      { stdout: "pipe", stderr: "ignore" },
    );
    const [bytes, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), proc.exited]);
    if (code === 0 && bytes.byteLength > 0) frames.push({ at_s: at, jpeg_base64: Buffer.from(bytes).toString("base64") });
  }
  return frames;
}
