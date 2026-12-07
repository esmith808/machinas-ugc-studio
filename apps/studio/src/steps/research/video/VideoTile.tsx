/**
 * One video in the grid: a 9:16 cover with the lift badge and the length on top, and over a
 * scrim at the bottom the creator, views and likes. After 150 ms of hover it plays the local
 * proxy in place, muted and looping, and says so. The feed allows one playing tile at a time,
 * so `playing` is true for at most one tile. A video with no cover on disk yet is a drawn
 * placeholder with its platform's glyph, never a blank grey box.
 */
import { memo, useEffect, useRef } from "react";
import { PLATFORM_ICON } from "../../../components/glyphs.ts";
import { Icon } from "../../../components/Icon.tsx";
import type { LibraryItem } from "../../../lib/contract.ts";
import { compact, mmss } from "../../../lib/format.ts";
import { DRAG_VIDEO } from "../MoodboardDock.tsx";
import { LiftBadge } from "./LiftBadge.tsx";

/** How long the pointer must rest on a tile before it plays. */
export const HOVER_INTENT_MS = 150;

export const VideoTile = memo(function VideoTile({
  item,
  playing,
  fetching,
  saved,
  onIntent,
  onOpen,
  onSave,
}: {
  item: LibraryItem;
  /** This is the one tile the grid is playing. */
  playing: boolean;
  /** Its video is being downloaded right now. */
  fetching: boolean;
  saved: boolean;
  /** The pointer settled on this tile (its id) or left it (null). */
  onIntent: (id: string | null) => void;
  onOpen: (id: string) => void;
  onSave: (item: LibraryItem, from: Element | null) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leave = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    onIntent(null);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const who = item.author ?? "video";

  return (
    <article
      className={`vtile${saved ? " is-saved" : ""}${playing ? " is-playing" : ""}`}
      data-item={item.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_VIDEO, item.id);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onPointerEnter={(e) => {
        if (e.pointerType === "touch") return;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => onIntent(item.id), HOVER_INTENT_MS);
      }}
      onPointerLeave={leave}
    >
      <button type="button" className="vtile-open" onClick={() => onOpen(item.id)} onFocus={() => onIntent(item.id)} onBlur={leave} aria-label={`Open ${who}'s video${item.views !== null ? `, ${compact(item.views)} views` : ""}`}>
        {item.thumb_url ? (
          <img src={item.thumb_url} alt="" loading="lazy" decoding="async" draggable={false} />
        ) : (
          <span className="vtile-blank">
            <Icon name={PLATFORM_ICON[item.platform]} />
            <span>{fetching ? "Fetching" : "Hover to fetch"}</span>
          </span>
        )}
        {playing && item.proxy_url ? <video src={item.proxy_url} muted loop autoPlay playsInline preload="auto" disablePictureInPicture aria-hidden="true" /> : null}
        <span className="vtile-top">
          <LiftBadge item={item} />
          {item.duration_s ? (
            <span className="vtile-dur num">
              <Icon name="clock" />
              {mmss(item.duration_s)}
            </span>
          ) : null}
        </span>
        {item.proxy_url ? (
          <span className="vtile-now">
            <Icon name={playing ? "mute" : "play"} />
            {playing ? "Playing muted" : null}
          </span>
        ) : null}
        <span className="vtile-foot">
          {item.author ? <span className="vtile-author">{item.author}</span> : null}
          {/* A stranger's caption: text only. */}
          {item.caption ? <span className="vtile-cap">{item.caption}</span> : null}
          <span className="vtile-stats num">
            <span title="Views">
              <Icon name="eye" />
              {compact(item.views)}
            </span>
            {item.likes !== null ? (
              <span title="Likes">
                <Icon name="heart" />
                {compact(item.likes)}
              </span>
            ) : null}
            {item.has_analysis ? (
              <span className="vtile-read" title="Analysed">
                <Icon name="spark" />
              </span>
            ) : item.has_transcript ? (
              <span className="vtile-read" title="Transcribed">
                <Icon name="lines" />
              </span>
            ) : null}
          </span>
        </span>
        {playing && !item.proxy_url ? (
          <span className="vtile-wait" role="status">
            <Icon name="clock" className="spin-slow" />
            {fetching ? "Fetching the video" : "Not downloaded"}
          </span>
        ) : null}
      </button>
      <div className="vtile-rail">
        <button
          type="button"
          aria-pressed={saved}
          aria-label={saved ? "Remove from the Moodboard" : "Save to the Moodboard"}
          title={saved ? "Saved to Structure. Press S to remove." : "Save to the Moodboard · S"}
          onClick={(e) => onSave(item, e.currentTarget.closest(".vtile")?.querySelector("img") ?? null)}
        >
          <Icon name={saved ? "check" : "bookmark"} />
        </button>
        <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" aria-label="Open the original" title="Open the original">
          <Icon name="external" />
        </a>
      </div>
    </article>
  );
});
