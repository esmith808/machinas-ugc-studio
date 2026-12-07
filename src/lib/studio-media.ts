import { existsSync, mkdirSync, realpathSync, renameSync, statSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

export interface MediaProbeResult {
  duration_s: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  video_codec: string | null;
  audio_codec: string | null;
  size_bytes: number;
}

export interface ProxyProfile {
  maxHeight: number;
  crf: number;
  maxrate: string;
  bufsize: string;
  audioBitrate: string;
}

export interface BuildProxyResult {
  outputPath: string;
  inputProbe: MediaProbeResult;
  probe: MediaProbeResult;
  profile: ProxyProfile;
}

/**
 * Resolve `targetPath` relative to `baseDir` and assert that it stays strictly inside `baseDir`.
 * Prevents directory traversal (`..`, absolute escapes, and symlink escapes when targets exist).
 */
export function assertInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = existsSync(baseDir) ? realpathSync(baseDir) : resolve(baseDir);
  const candidate = isAbsolute(targetPath)
    ? resolve(targetPath)
    : resolve(resolvedBase, targetPath);

  const checkLexical = (base: string, target: string): boolean => {
    const rel = relative(base, target);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  };

  if (!checkLexical(resolvedBase, candidate)) {
    throw new Error(`Path traversal blocked: "${targetPath}" escapes "${resolvedBase}"`);
  }

  // If the target or its existing parent is a symlink, verify its real path stays inside baseDir too.
  if (existsSync(candidate)) {
    const realTarget = realpathSync(candidate);
    if (!checkLexical(resolvedBase, realTarget)) {
      throw new Error(`Path traversal blocked (symlink): "${targetPath}" escapes "${resolvedBase}"`);
    }
    return realTarget;
  }

  let parent = dirname(candidate);
  while (parent && parent !== dirname(parent) && !existsSync(parent)) {
    parent = dirname(parent);
  }
  if (existsSync(parent)) {
    const realParent = realpathSync(parent);
    if (!checkLexical(resolvedBase, realParent)) {
      throw new Error(`Path traversal blocked (parent symlink): "${targetPath}" escapes "${resolvedBase}"`);
    }
  }

  return candidate;
}

function parseFrameRate(raw: unknown): number {
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const trimmed = raw.trim();
  if (trimmed.includes("/")) {
    const [numStr, denStr] = trimmed.split("/");
    const num = Number(numStr);
    const den = Number(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(3));
    }
    return 0;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(3)) : 0;
}

export function resolveMediaBinary(name: "ffmpeg" | "ffprobe"): string | null {
  const fullPath = `/opt/homebrew/opt/ffmpeg-full/bin/${name}`;
  if (existsSync(fullPath)) {
    return fullPath;
  }
  return Bun.which(name);
}

export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  const resolvedPath = resolve(filePath);
  if (!existsSync(resolvedPath)) {
    throw new Error(`Media file not found: ${resolvedPath}`);
  }

  const ffprobeBin = resolveMediaBinary("ffprobe");
  if (!ffprobeBin) {
    throw new Error("ffprobe binary not found in PATH");
  }

  const proc = Bun.spawn(
    [
      ffprobeBin,
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      resolvedPath,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(`ffprobe failed (exit ${exitCode}) for ${resolvedPath}: ${stderr.trim()}`);
  }

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  const audioStream = streams.find((s) => s.codec_type === "audio");

  const durationRaw =
    Number(parsed.format?.duration) ||
    Number(videoStream?.duration) ||
    Number(audioStream?.duration) ||
    0;
  const durationS = Number.isFinite(durationRaw) && durationRaw > 0 ? Number(durationRaw.toFixed(3)) : 0;

  const sizeFromFormat = Number(parsed.format?.size);
  const sizeBytes =
    Number.isFinite(sizeFromFormat) && sizeFromFormat > 0
      ? sizeFromFormat
      : statSync(resolvedPath).size;

  const fps =
    parseFrameRate(videoStream?.avg_frame_rate) || parseFrameRate(videoStream?.r_frame_rate) || 0;

  return {
    duration_s: durationS,
    width: Number(videoStream?.width ?? 0),
    height: Number(videoStream?.height ?? 0),
    fps,
    has_audio: Boolean(audioStream),
    video_codec: videoStream?.codec_name ?? null,
    audio_codec: audioStream?.codec_name ?? null,
    size_bytes: sizeBytes,
  };
}

/**
 * Duration-aware proxy encoding profile so 30s takes stay crisp for Gemini Vision QA
 * and browser playback, while longer 2-5 min references stay compact without turning to mush.
 */
export function selectProxyProfile(durationS: number): ProxyProfile {
  if (durationS <= 35) {
    return {
      maxHeight: 720,
      crf: 24,
      maxrate: "1800k",
      bufsize: "3600k",
      audioBitrate: "128k",
    };
  }
  if (durationS <= 120) {
    return {
      maxHeight: 720,
      crf: 26,
      maxrate: "1100k",
      bufsize: "2200k",
      audioBitrate: "96k",
    };
  }
  if (durationS <= 180) {
    return {
      maxHeight: 720,
      crf: 28,
      maxrate: "750k",
      bufsize: "1500k",
      audioBitrate: "64k",
    };
  }
  return {
    maxHeight: 480,
    crf: 28,
    maxrate: "750k",
    bufsize: "1500k",
    audioBitrate: "64k",
  };
}

/**
 * Build a clean H.264 (yuv420p, faststart) + AAC (48kHz stereo) proxy scaled to <=720p
 * (or <=480p for >180s references) with even dimensions and duration-aware CRF/bitrate.
 */
export async function buildProxy(
  inputPath: string,
  outputPath: string,
): Promise<BuildProxyResult> {
  const resolvedInput = resolve(inputPath);
  const resolvedOutput = resolve(outputPath);

  const ffmpegBin = resolveMediaBinary("ffmpeg");
  if (!ffmpegBin) {
    throw new Error("ffmpeg binary not found in PATH");
  }

  const inputProbe = await probeMedia(resolvedInput);
  const profile = selectProxyProfile(inputProbe.duration_s);

  mkdirSync(dirname(resolvedOutput), { recursive: true });

  const tmpOutput = `${resolvedOutput}.tmp.${process.pid}.${Date.now()}.mp4`;
  const maxDim = profile.maxHeight;
  // Scale down only (never upscale), bounding the short dimension to maxDim, and guaranteeing even width & height.
  const scaleFilter =
    `scale='if(gte(iw,ih),trunc(iw*min(1,${maxDim}/ih)/2)*2,trunc(min(iw,${maxDim})/2)*2)'` +
    `:'if(gte(iw,ih),trunc(min(ih,${maxDim})/2)*2,trunc(ih*min(1,${maxDim}/iw)/2)*2)'`;

  const args: string[] = [
    ffmpegBin,
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    resolvedInput,
    "-vf",
    scaleFilter,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "veryfast",
    "-crf",
    String(profile.crf),
    "-maxrate",
    profile.maxrate,
    "-bufsize",
    profile.bufsize,
    "-movflags",
    "+faststart",
  ];

  if (inputProbe.has_audio) {
    args.push("-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", profile.audioBitrate);
  } else {
    args.push("-an");
  }

  args.push(tmpOutput);

  const proc = Bun.spawn(args, {
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    if (existsSync(tmpOutput)) {
      try {
        unlinkSync(tmpOutput);
      } catch {
        // ignore cleanup failure
      }
    }
    throw new Error(`ffmpeg proxy build failed (exit ${exitCode}): ${stderr.trim()}`);
  }

  renameSync(tmpOutput, resolvedOutput);
  const probe = await probeMedia(resolvedOutput);

  return {
    outputPath: resolvedOutput,
    inputProbe,
    probe,
    profile,
  };
}
