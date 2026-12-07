/**
 * The Pinterest feed: true masonry in columns of 260 px or a little more that fill the feed
 * (`fitMasonry()`), packed by `packMasonry()`.
 * Every pin's box is known from the scrape, so nothing shifts as images load, and pins that
 * stream in from a running scrape land below the ones already there.
 *
 * Keys: J/K or ←/→ move, S and D save to Character and Aesthetic, Enter opens, / composes.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStudio } from "../../../app/studio.tsx";
import { Empty } from "../../../components/bits.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { Lightbox } from "../../../components/Lightbox.tsx";
import { Pager } from "../../../components/Pager.tsx";
import { api } from "../../../lib/api.ts";
import type { Board, LibraryItem, Reference } from "../../../lib/contract.ts";
import { fitMasonry, packMasonry, PIN_GAP } from "../../../lib/masonry.ts";
import { flyToDock } from "../MoodboardDock.tsx";
import type { Feed } from "../useFeed.ts";
import { PIN_BOARDS, PinCard, SavePill } from "./PinCard.tsx";

/** Shapes for the loading skeleton (heights of a 236 px wide pin): fixed, so the placeholder masonry is the same every time. */
const SKELETON = [354, 236, 420, 300, 354, 260, 472, 330, 236, 390, 300, 354, 420, 280, 354].map((height, i) => ({ id: `skel-${i}`, width: 236, height }));

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
}

function PinLightbox({
  items,
  at,
  saved,
  onMove,
  onClose,
  onSave,
  onMore,
}: {
  items: LibraryItem[];
  at: number;
  saved: Reference | undefined;
  onMove: (index: number) => void;
  onClose: () => void;
  onSave: (item: LibraryItem, board: Board, from: Element | null) => void;
  onMore: (item: LibraryItem) => void;
}) {
  const pin = at >= 0 ? items[at] : undefined;
  const asked = useRef(new Set<string>());
  const id = pin?.id;
  const hasFull = Boolean(pin?.media_url);

  // The feed caches the 474 px image; the full-size one is fetched the first time a pin is opened.
  useEffect(() => {
    if (!id || hasFull || asked.current.has(id)) return;
    asked.current.add(id);
    void api.enqueueJob({ kind: "library.download", input: { item_id: id } }).catch(() => {});
  }, [id, hasFull]);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (!pin) return false;
      const key = e.key.toLowerCase();
      if (key === "arrowright" || key === "j") onMove(Math.min(items.length - 1, at + 1));
      else if (key === "arrowleft" || key === "k") onMove(Math.max(0, at - 1));
      else if (key === "s" || key === "d") onSave(pin, key === "s" ? "character" : "aesthetic", document.querySelector(".lb-stage img"));
      else return false;
      return true;
    },
    [pin, at, items.length, onMove, onSave],
  );

  return (
    <Lightbox open={Boolean(pin)} title={pin?.title ?? "Pin"} onClose={onClose} onKey={onKey}>
      {pin ? (
        <div className="lb">
          <div className="lb-stage">
            {pin.media_url || pin.thumb_url ? <img src={pin.media_url ?? pin.thumb_url ?? undefined} alt={pin.title ?? "Pin, full size"} /> : <span className="muted">This pin's image is not cached</span>}
            {at > 0 ? (
              <button type="button" className="lb-nav is-prev icon-btn" onClick={() => onMove(at - 1)} aria-label="Previous pin">
                <Icon name="left" />
              </button>
            ) : null}
            {at < items.length - 1 ? (
              <button type="button" className="lb-nav is-next icon-btn" onClick={() => onMove(at + 1)} aria-label="Next pin">
                <Icon name="chevron" />
              </button>
            ) : null}
          </div>
          <aside className="lb-side">
            <SavePill className="is-panel" full saved={saved} onSave={(board) => onSave(pin, board, document.querySelector(".lb-stage img"))} />
            {/* Scraped text is a stranger's: shown as text, never as markup. */}
            {pin.caption ? <p className="card-note pin-desc">{pin.caption}</p> : null}
            <div className="card-pills">
              {pin.author ? (
                <span className="kind">
                  <Icon name="user" />
                  {pin.author}
                </span>
              ) : null}
              {pin.source_domain ? (
                <span className="kind">
                  <Icon name="globe" />
                  {pin.source_domain}
                </span>
              ) : null}
              <span className="badge num">
                {at + 1} / {items.length}
              </span>
            </div>
            <a className="ext card-source" href={pin.canonical_url} target="_blank" rel="noopener noreferrer">
              <span>Open on Pinterest</span>
              <Icon name="external" />
            </a>
            {pin.title ? (
              <div className="row-tools">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    onMore(pin);
                    onClose();
                  }}
                >
                  <Icon name="search" />
                  More like this
                </button>
              </div>
            ) : null}
            <p className="keys">
              <kbd>←</kbd>
              <kbd>→</kbd> move
              {PIN_BOARDS.map(({ key, board }) => (
                <span key={board}>
                  <kbd>{key}</kbd> {board}
                </span>
              ))}
              <kbd>Esc</kbd> close
            </p>
          </aside>
        </div>
      ) : null}
    </Lightbox>
  );
}

export function PinterestFeed({ feed, saved, onMoreLike }: { feed: Feed; saved: ReadonlyMap<string, Reference>; onMoreLike: (text: string) => void }) {
  const { saveReference, removeReference } = useStudio();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { items } = feed;

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { columns, columnWidth } = fitMasonry(width);
  const layout = useMemo(() => packMasonry(feed.loading ? SKELETON : items, { columns, columnWidth, gap: PIN_GAP }), [feed.loading, items, columns, columnWidth]);

  const latest = useRef({ items, saved, active });
  latest.current = { items, saved, active };

  const toggle = useCallback(
    (item: LibraryItem, board: Board, from: Element | null) => {
      const ref = latest.current.saved.get(item.id);
      if (ref?.board === board) return void removeReference(ref.id);
      flyToDock(from, board);
      void saveReference(item.id, board);
    },
    [saveReference, removeReference],
  );
  const more = useCallback((item: LibraryItem) => item.title && onMoreLike(item.title), [onMoreLike]);

  // S / D save the pin under the pointer (or the one reached with J/K); J/K and ←/→ move.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || document.querySelector("dialog[open]")) return;
      const { items: list, active: id } = latest.current;
      const key = e.key.toLowerCase();
      const at = id ? list.findIndex((i) => i.id === id) : -1;
      if ((key === "s" || key === "d") && at >= 0) {
        e.preventDefault();
        toggle(list[at]!, key === "s" ? "character" : "aesthetic", document.querySelector(`.pin[data-item="${CSS.escape(id!)}"] img`));
      } else if (key === "j" || key === "k" || key === "arrowright" || key === "arrowleft") {
        if (!list.length) return;
        e.preventDefault();
        const next = list[Math.max(0, Math.min(list.length - 1, at + (key === "j" || key === "arrowright" ? 1 : -1)))]!;
        setActive(next.id);
        const button = document.querySelector<HTMLElement>(`.pin[data-item="${CSS.escape(next.id)}"] .pin-open`);
        button?.focus({ preventScroll: true });
        button?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const openAt = open ? items.findIndex((i) => i.id === open) : -1;

  return (
    <div ref={wrap} className="pins-wrap">
      {feed.error ? <p className="feed-error">{feed.error}</p> : null}
      {!feed.loading && items.length === 0 ? (
        <Empty icon="image" title="No pins here yet">
          <p>Type a query above and press Scrape. Pins land here while the scrape is still running.</p>
        </Empty>
      ) : (
        <div className="pins" style={{ width: layout.width, height: layout.height }} aria-busy={feed.loading || undefined}>
          {feed.loading
            ? layout.boxes.map((box) => <span key={box.id} className="pin is-skeleton skeleton" style={{ translate: `${box.x}px ${box.y}px`, width: box.w, height: box.h }} />)
            : layout.boxes.map((box, i) => (
                <PinCard key={box.id} item={items[i]!} box={box} saved={saved.get(box.id)} active={active === box.id} onActive={setActive} onOpen={setOpen} onSave={toggle} onMore={more} />
              ))}
        </div>
      )}
      <Pager onMore={feed.loadMore} busy={feed.loadingMore || feed.loading} done={feed.done} />
      <PinLightbox items={items} at={openAt} saved={open ? saved.get(open) : undefined} onMove={(i) => setOpen(items[i]?.id ?? null)} onClose={() => setOpen(null)} onSave={toggle} onMore={more} />
    </div>
  );
}
