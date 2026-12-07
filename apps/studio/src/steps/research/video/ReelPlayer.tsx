/**
 * Vertical scroll mode: one 9:16 player per screen with scroll-snap, the way TikTok and Reels
 * are watched, and the analysis panel beside it.
 *
 *   wheel / swipe / J K / ↑ ↓   next and previous        Space   play or pause
 *   M   sound                   S   save to the Moodboard      G or Esc   back to the grid
 *
 * Only the previous, current and next slides mount a <video>; the rest are covers or empty.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { METRIC_ICON, PLATFORM_ICON } from "../../../components/glyphs.ts";
import { Icon } from "../../../components/Icon.tsx";
import { Pager } from "../../../components/Pager.tsx";
import type { LibraryItem, Reference } from "../../../lib/contract.ts";
import { compact } from "../../../lib/format.ts";
import type { Feed } from "../useFeed.ts";
import { ItemPanel } from "./ItemPanel.tsx";
import { LiftBadge } from "./LiftBadge.tsx";
import { METRIC_LABEL, shownMetrics, type Skin } from "./skins.ts";

/** Slides this close to the current one mount a <video>: previous, current, next. */
export const MOUNT_WINDOW = 1;

const Slide = memo(function Slide({
  item,
  index,
  distance,
  skin,
  saved,
  fetching,
  muted,
  paused,
  register,
  onTime,
  onToggle,
  onMute,
  onSave,
}: {
  item: LibraryItem;
  index: number;
  /** Slides from the current one. */
  distance: number;
  skin: Skin;
  saved: boolean;
  fetching: boolean;
  muted: boolean;
  paused: boolean;
  register: (id: string, el: HTMLVideoElement | null) => void;
  onTime: (t: number) => void;
  onToggle: () => void;
  onMute: () => void;
  onSave: (item: LibraryItem, from: Element | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const current = distance === 0;
  // Far from view: an empty slide keeps the scroll height and costs nothing.
  if (distance > MOUNT_WINDOW + 1) return <section className="reel-slide" data-index={index} />;

  const rail = (
    <div className="reel-rail">
      <button type="button" aria-pressed={saved} onClick={(e) => onSave(item, e.currentTarget.closest(".reel-slide")?.querySelector("img, video") ?? null)} title={saved ? "Saved. Press S to remove." : "Save to the Moodboard · S"}>
        <Icon name={saved ? "check" : "bookmark"} />
        <span>{saved ? "Saved" : "Save"}</span>
      </button>
      <button type="button" aria-pressed={!muted} onClick={onMute} title={muted ? "Turn sound on · M" : "Mute · M"}>
        <Icon name={muted ? "mute" : "volume"} />
        <span>{muted ? "Sound off" : "Sound on"}</span>
      </button>
      <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" title="Open the original">
        <Icon name="external" />
        <span>Open</span>
      </a>
    </div>
  );

  return (
    <section className={`reel-slide${current ? " is-current" : ""}`} data-index={index} data-item={item.id} aria-label={`${item.author ?? "Video"}, ${index + 1}`}>
      <div className="reel-stage">
        {item.proxy_url && distance <= MOUNT_WINDOW ? (
          <video
            ref={(el) => register(item.id, el)}
            src={item.proxy_url}
            poster={item.thumb_url ?? undefined}
            loop
            playsInline
            preload={current ? "auto" : "metadata"}
            disablePictureInPicture
            onClick={onToggle}
            onTimeUpdate={current ? (e) => onTime(e.currentTarget.currentTime) : undefined}
          />
        ) : item.thumb_url ? (
          <img src={item.thumb_url} alt="" decoding="async" />
        ) : null}
        {!item.proxy_url ? (
          <span className="reel-wait" role="status">
            <Icon name="clock" className="spin-slow" />
            {fetching ? "Fetching the video" : current ? "Queued for download" : "Not downloaded"}
          </span>
        ) : current && paused ? (
          <span className="reel-paused" aria-hidden="true">
            <Icon name="play" />
          </span>
        ) : null}
        <div className="reel-over">
          <div className="reel-id">
            <span className="reel-author">{item.author ?? "Unknown creator"}</span>
            {item.author_followers ? (
              <span className="reel-followers num">
                <Icon name="users" />
                {compact(item.author_followers)}
              </span>
            ) : null}
            <LiftBadge item={item} />
          </div>
          {/* A stranger's caption: text only. */}
          {item.caption ? (
            <button type="button" className={`reel-cap${expanded ? " is-open" : ""}`} onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
              {item.caption}
            </button>
          ) : null}
          <div className="reel-stats num">
            {shownMetrics(skin, item).map(({ key, value }) => (
              <span key={key} title={METRIC_LABEL[key]}>
                <Icon name={METRIC_ICON[key]} />
                {compact(value)}
              </span>
            ))}
          </div>
        </div>
        {skin.railInside ? rail : null}
      </div>
      {skin.railInside ? null : rail}
    </section>
  );
});

export function ReelPlayer({
  items,
  startId,
  skin,
  project,
  saved,
  feed,
  fetching,
  onNeed,
  onSave,
  onClose,
}: {
  items: LibraryItem[];
  startId: string;
  skin: Skin;
  project: string;
  saved: ReadonlyMap<string, Reference>;
  feed: Pick<Feed, "loadMore" | "loadingMore" | "done">;
  /** Items whose video is downloading now. */
  fetching: ReadonlySet<string>;
  /** Ask for an item's video to be downloaded. */
  onNeed: (id: string) => void;
  onSave: (item: LibraryItem, from: Element | null) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const [current, setCurrent] = useState(() => Math.max(0, items.findIndex((i) => i.id === startId)));
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [time, setTime] = useState(0);
  const [root, setRoot] = useState<Element | null>(null);
  const item = items[Math.min(current, items.length - 1)];
  const latest = useRef({ items, current, item, onSave, onClose });
  latest.current = { items, current, item, onSave, onClose };

  const slideAt = (index: number) => scroller.current?.querySelector<HTMLElement>(`.reel-slide[data-index="${index}"]`) ?? null;

  // Open as a modal (focus stays inside, Esc closes) and start on the clicked video.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    const start = slideAt(current);
    if (scroller.current && start) scroller.current.scrollTop = start.offsetTop;
    setRoot(scroller.current);
    scroller.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The slide that fills the view is the current one.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) setCurrent(Number((entry.target as HTMLElement).dataset.index));
        }
      },
      { root: el, threshold: 0.6 },
    );
    for (const slide of el.querySelectorAll(".reel-slide")) io.observe(slide);
    return () => io.disconnect();
  }, [items.length]);

  const register = useCallback((id: string, el: HTMLVideoElement | null) => {
    if (el) videos.current.set(id, el);
    else videos.current.delete(id);
  }, []);

  // Exactly one video plays: the current one. Its neighbours wait at their first frame.
  const currentId = item?.id ?? null;
  const playable = item?.proxy_url ?? null;
  useEffect(() => {
    for (const [id, video] of videos.current) {
      if (id !== currentId) {
        video.pause();
        if (video.currentTime > 0) video.currentTime = 0;
        continue;
      }
      video.muted = muted;
      if (paused) video.pause();
      else {
        void video.play().catch(() => {
          // The browser refused sound without a gesture: play silently and say so.
          if (video.muted) return;
          video.muted = true;
          setMuted(true);
          void video.play().catch(() => {});
        });
      }
    }
  }, [currentId, playable, muted, paused]);

  useEffect(() => {
    setTime(0);
    setPaused(false);
    if (currentId && !playable) onNeed(currentId);
  }, [currentId, playable, onNeed]);

  // Near the end of what is loaded: ask for the next page.
  useEffect(() => {
    if (current >= items.length - 3 && !feed.done && !feed.loadingMore) feed.loadMore();
  }, [current, items.length, feed]);

  const go = useCallback((dir: number) => {
    const { items: list, current: at } = latest.current;
    const next = Math.max(0, Math.min(list.length - 1, at + dir));
    slideAt(next)?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);

  const seek = useCallback((t: number) => {
    const video = latest.current.item ? videos.current.get(latest.current.item.id) : undefined;
    if (!video) return;
    video.currentTime = t;
    setPaused(false);
    void video.play().catch(() => {});
  }, []);

  const saveCurrent = useCallback(() => {
    const { item: now, onSave: save } = latest.current;
    if (now) save(now, scroller.current?.querySelector(".reel-slide.is-current video, .reel-slide.is-current img") ?? null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      // Space and Enter belong to a focused button; everything else is the player's.
      const onControl = Boolean(target?.closest("button, a, select, input")) && (e.key === " " || e.key === "Enter");
      if (onControl) return;
      const key = e.key.toLowerCase();
      if (key === "j" || key === "arrowdown") go(1);
      else if (key === "k" || key === "arrowup") go(-1);
      else if (key === " ") setPaused((v) => !v);
      else if (key === "m") setMuted((v) => !v);
      else if (key === "s") saveCurrent();
      else if (key === "g") latest.current.onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, saveCurrent]);

  const toggle = useCallback(() => setPaused((v) => !v), []);
  const mute = useCallback(() => setMuted((v) => !v), []);

  return (
    <dialog ref={dialog} className="reel" data-skin={skin.platform} aria-label={`${skin.plural}, vertical feed`} onClose={onClose}>
      <div className="reel-main">
        <header className="reel-bar">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back to the grid" title="Back to the grid · G">
            <Icon name="grid" />
          </button>
          <span className="reel-where">
            <Icon name={PLATFORM_ICON[skin.platform]} />
            <b>{skin.plural}</b>
            <span className="num">
              {Math.min(current + 1, items.length)} / {items.length}
            </span>
          </span>
          <p className="keys">
            <kbd>J</kbd>
            <kbd>K</kbd> move <kbd>Space</kbd> pause <kbd>M</kbd> sound <kbd>S</kbd> save <kbd>G</kbd> grid
          </p>
        </header>
        <div ref={scroller} className="reel-scroll" tabIndex={-1}>
          {items.map((it, i) => (
            <Slide
              key={it.id}
              item={it}
              index={i}
              distance={Math.abs(i - current)}
              skin={skin}
              saved={saved.has(it.id)}
              fetching={fetching.has(it.id)}
              muted={muted}
              paused={paused && i === current}
              register={register}
              onTime={setTime}
              onToggle={toggle}
              onMute={mute}
              onSave={onSave}
            />
          ))}
          <Pager onMore={feed.loadMore} busy={feed.loadingMore} done={feed.done} root={root} />
        </div>
        <div className="reel-nav">
          <button type="button" className="icon-btn" onClick={() => go(-1)} disabled={current <= 0} aria-label="Previous video" title="Previous · K">
            <Icon name="chevron" className="up" />
          </button>
          <button type="button" className="icon-btn" onClick={() => go(1)} disabled={current >= items.length - 1} aria-label="Next video" title="Next · J">
            <Icon name="down" />
          </button>
        </div>
      </div>
      {item ? <ItemPanel item={item} skin={skin} project={project} saved={saved.has(item.id)} time={time} onSeek={seek} onSave={saveCurrent} /> : null}
    </dialog>
  );
}
