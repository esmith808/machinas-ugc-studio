/**
 * Which icon stands for which thing in Studio: the pipeline steps, the research platforms, the
 * Moodboard boards and the numbers a video carries. One table each, so a step or a metric looks
 * the same in the stepper, on a card and in a panel.
 */
import type { AssetKind, Board, Platform, StepId } from "../lib/contract.ts";
import type { IconName } from "./Icon.tsx";

export const STEP_ICON: Record<StepId, IconName> = {
  research: "compass",
  script: "script",
  images: "image",
  clips: "clapper",
  audio: "wave",
  montage: "playSquare",
};

/** In-house glyphs, not the platforms' marks: a pin, a music note, a camera. */
export const PLATFORM_ICON: Record<Platform, IconName> = {
  pinterest: "pin",
  tiktok: "note",
  ig: "camera",
  gethookd: "target",
};

export const BOARD_ICON: Record<Board, IconName> = {
  character: "user",
  aesthetic: "box",
  structure: "film",
};

export const KIND_ICON: Record<AssetKind, IconName> = { character: "user", product: "box", environment: "globe", prop: "layers", keyframe: "film" };

export type MetricName = "views" | "likes" | "comments" | "shares" | "saves" | "length" | "followers";

export const METRIC_ICON: Record<MetricName, IconName> = {
  views: "eye",
  likes: "heart",
  comments: "comment",
  shares: "share",
  saves: "bookmark",
  length: "clock",
  followers: "users",
};
