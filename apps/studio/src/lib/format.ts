import type { AssetKind, Board, Format, Platform, TakeStatus } from "./contract.ts";

export const FORMAT_LABEL: Record<Format, string> = {
  "ugc-ads": "UGC / Ads",
  "fiction-showcase": "Fiction",
};

export const KIND_LABEL: Record<AssetKind, string> = {
  character: "Characters",
  product: "Products",
  environment: "Worlds",
  prop: "Props",
  keyframe: "Keyframes",
};

export const KIND_ORDER: readonly AssetKind[] = ["character", "product", "environment", "prop", "keyframe"];

export const STATUS_LABEL: Record<TakeStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  nsfw: "Blocked (NSFW)",
  canceled: "Canceled",
};

const MODEL_LABEL: Record<string, string> = {
  magi_2: "Magi 2",
  seedance_2_5: "Seedance 2.5",
  kling4_0: "Kling 4.0",
  topaz_video: "Topaz Video",
};

/** Known video models get a fixed icon-colour tag; everything else stays neutral. */
export type ModelTone = "magi" | "seedance" | "kling" | "other";

export function modelTone(model: string | null | undefined): ModelTone {
  const m = (model ?? "").toLowerCase();
  if (m.startsWith("magi") || m.startsWith("vidra")) return "magi";
  if (m.startsWith("seedance")) return "seedance";
  if (m.startsWith("kling") || m.startsWith("veo")) return "kling";
  return "other";
}

export const BOARD_LABEL: Record<Board, string> = {
  character: "Character",
  aesthetic: "Aesthetic",
  structure: "Structure",
};

export const PLATFORM_LABEL: Record<Platform, string> = {
  pinterest: "Pinterest",
  tiktok: "TikTok",
  ig: "Instagram",
  gethookd: "GetHookd",
};

export const BOARD_HINT: Record<Board, string> = {
  character: "Faces and people the creator is modelled on",
  aesthetic: "Product, setting and vibe",
  structure: "Videos to study for hook, beats and pacing",
};

export function modelLabel(model: string | null | undefined): string {
  if (!model) return "Unknown model";
  if (MODEL_LABEL[model]) return MODEL_LABEL[model];
  return model.replace(/_/g, " ");
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "unknown";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function secs(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return `${Number(n.toFixed(digits))}s`;
}

export function clock(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const m = Math.floor(n / 60);
  const s = n - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/** Dollars to the cent; sub-cent amounts keep three decimals so a $0.005 scrape is not "$0.00". */
export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return `$${n.toFixed(n > 0 && n < 0.01 ? 3 : 2)}`;
}

const COMPACT: ReadonlyArray<[number, string]> = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

/** A count the way the platforms print it: 3 700 000 → "3.7M", 57 300 → "57K", 940 → "940". */
export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  for (let i = 0; i < COMPACT.length; i++) {
    const [size, suffix] = COMPACT[i]!;
    if (n < size) continue;
    const v = n / size;
    const text = v.toFixed(v >= 10 ? 0 : 1);
    // 999 950 would print "1000K": step up a unit instead.
    if (Number(text) >= 1000 && i > 0) return `1${COMPACT[i - 1]![1]}`;
    return `${text.replace(/\.0$/, "")}${suffix}`;
  }
  return String(Math.round(n));
}

/** 0 below 5×, then the three lift tiers: 5×–19×, 20×–99×, 100× and up. */
export function liftTier(lift: number | null | undefined): 0 | 1 | 2 | 3 {
  if (lift === null || lift === undefined || !Number.isFinite(lift)) return 0;
  return lift >= 100 ? 3 : lift >= 20 ? 2 : lift >= 5 ? 1 : 0;
}

/** "128×", "4.2×", and "~12×" when the follower count behind it is an estimate. */
export function liftText(lift: number | null | undefined, estimated = false): string | null {
  if (lift === null || lift === undefined || !Number.isFinite(lift)) return null;
  const shown = lift >= 10 ? Math.round(lift) : Math.round(lift * 10) / 10;
  return `${estimated ? "~" : ""}${shown}×`;
}

/** Whole seconds as m:ss, for a tile's duration corner. */
export function mmss(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  const total = Math.max(0, Math.round(n));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function bytes(n: number | null | undefined): string {
  if (!n) return "–";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function stamp(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** CSS aspect-ratio value for a project aspect string ("9:16" → "9 / 16"). */
export function aspectCss(ratio: string): string {
  const [w, h] = ratio.split(":");
  return w && h ? `${w} / ${h}` : "16 / 9";
}
