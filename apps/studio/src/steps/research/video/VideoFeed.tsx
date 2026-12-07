/**
 * The TikTok and Instagram feeds: one module, two skins.
 *
 *   Grid    9:16 tiles with the lift badge, views, likes and duration. Hovering a tile plays
 *           its local proxy muted, in place; at most one tile plays at a time.
 *   Scroll  Click a tile (or press F) for the vertical player with the analysis panel.
 *
 * Playback is always local: the CSP forbids remote media and platform links expire within
 * hours. A tile that is not downloaded yet is fetched on its first hover or click.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStudio } from "../../../app/studio.tsx";
import { Empty } from "../../../components/bits.tsx";
import { Pager } from "../../../components/Pager.tsx";
import { api } from "../../../lib/api.ts";
import type { LibraryItem, Reference } from "../../../lib/contract.ts";
import { isActive, jobsStore, useStore } from "../../../lib/store.ts";
import { flyToDock } from "../MoodboardDock.tsx";
import type { Feed } from "../useFeed.ts";
import { ReelPlayer } from "./ReelPlayer.tsx";
import { SKINS, type VideoPlatform } from "./skins.ts";
import { VideoTile } from "./VideoTile.tsx";

const SKELETON_TILES = Array.from({ length: 12 }, (_, i) => i);

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
}

export function VideoFeed({ platform, project, feed, saved }: { platform: VideoPlatform; project: string; feed: Feed; saved: ReadonlyMap<string, Reference> }) {
  const { saveReference, removeReference } = useStudio();
  const skin = SKINS[platform];
  const { items } = feed;
  /** The one tile playing in the grid. */
  const [playingId, setPlayingId] = useState<string | null>(null);
  /** The video the vertical player opened on; null in grid mode. */
  const [openId, setOpenId] = useState<string | null>(null);
  const asked = useRef(new Set<string>());
  const latest = useRef({ items, saved, playingId, openId });
  latest.current = { items, saved, playingId, openId };

  // Which items are being downloaded right now, as a set that only changes when its members do.
  const jobs = useStore(jobsStore);
  const fetchingKey = jobs
    .filter((j) => j.kind === "library.download" && isActive(j))
    .map((j) => String((j.input as { item_id?: unknown }).item_id ?? ""))
    .sort()
    .join("|");
  const fetching = useMemo(() => new Set(fetchingKey ? fetchingKey.split("|") : []), [fetchingKey]);

  /** Download an item's video once per visit, when it is first wanted. */
  const need = useCallback(
    (id: string) => {
      const item = latest.current.items.find((i) => i.id === id);
      if (!item || item.proxy_url || asked.current.has(id)) return;
      asked.current.add(id);
      void api.enqueueJob({ kind: "library.download", project, input: { item_id: id } }).catch(() => asked.current.delete(id));
    },
    [project],
  );

  const intent = useCallback(
    (id: string | null) => {
      setPlayingId(id);
      if (id) need(id);
    },
    [need],
  );

  const toggleSave = useCallback(
    (item: LibraryItem, from: Element | null) => {
      const ref = latest.current.saved.get(item.id);
      if (ref) return void removeReference(ref.id);
      flyToDock(from, "structure");
      void saveReference(item.id, "structure");
    },
    [saveReference, removeReference],
  );

  const open = useCallback(
    (id: string) => {
      setPlayingId(null);
      need(id);
      setOpenId(id);
    },
    [need],
  );

  // Grid keys: S saves the tile under the pointer, F opens the vertical player on it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { items: list, playingId: id, openId: reel } = latest.current;
      if (reel || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      const item = id ? list.find((i) => i.id === id) : undefined;
      if (key === "s" && item) {
        e.preventDefault();
        toggleSave(item, document.querySelector(`.vtile[data-item="${CSS.escape(item.id)}"] img`));
      } else if (key === "f" && list.length) {
        e.preventDefault();
        open((item ?? list[0]!).id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSave, open]);

  return (
    <div className="vfeed">
      {feed.error ? <p className="feed-error">{feed.error}</p> : null}
      {feed.loading ? (
        <div className="vgrid" data-skin={platform} aria-busy="true">
          {SKELETON_TILES.map((i) => (
            <span key={i} className="vtile is-skeleton skeleton" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty icon="film" title={`No ${skin.plural} here yet`}>
          <p>Type a query above and press Scrape. Videos land here while the scrape is still running, ranked by how far each outran its creator's audience.</p>
        </Empty>
      ) : (
        <div className="vgrid" data-skin={platform} data-playing={playingId ?? undefined}>
          {items.map((item) => (
            <VideoTile key={item.id} item={item} playing={playingId === item.id} fetching={fetching.has(item.id)} saved={saved.has(item.id)} onIntent={intent} onOpen={open} onSave={toggleSave} />
          ))}
        </div>
      )}
      <Pager onMore={feed.loadMore} busy={feed.loadingMore || feed.loading} done={feed.done} />
      {openId && items.length ? (
        <ReelPlayer items={items} startId={openId} skin={skin} project={project} saved={saved} feed={feed} fetching={fetching} onNeed={need} onSave={toggleSave} onClose={() => setOpenId(null)} />
      ) : null}
    </div>
  );
}
