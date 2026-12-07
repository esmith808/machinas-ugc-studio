/**
 * The Moodboard dock: the three boards beside every feed, with counts and the latest saves.
 * Each board is a drop target: drag a pin onto Character or Aesthetic, a video onto Structure.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useStudio } from "../../app/studio.tsx";
import { BOARD_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { BOARDS, type Board, type ProjectDetail, type Reference } from "../../lib/contract.ts";
import { BOARD_LABEL } from "../../lib/format.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { coverUrl } from "./video/skins.ts";

/** What a dragged feed item carries. The media kind is part of the type so a board can refuse before the drop. */
export const DRAG_IMAGE = "application/x-studio-pin";
export const DRAG_VIDEO = "application/x-studio-video";

const DOCK_KEY = "studio.dock";
const SHOWN = 6;

/** Which boards take which media: pins on Character and Aesthetic, videos on Structure. */
export function boardAccepts(board: Board, media: "image" | "video"): boolean {
  return media === "video" ? board === "structure" : board !== "structure";
}

/** Fly a copy of a saved thumbnail to its board in the dock (240 ms). Purely decorative. */
export function flyToDock(from: Element | null, board: Board): void {
  const to = document.querySelector(`[data-dock-board="${board}"]`);
  if (!from || !to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (!a.width || !b.width) return;
  const ghost = from.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("id");
  ghost.className = "fly-ghost";
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.appendChild(ghost);
  const scale = Math.max(0.08, 40 / a.width);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + 20 - (a.top + a.height / 2);
  ghost
    .animate([{ transform: "none", opacity: 0.95 }, { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.2 }], { duration: 240, easing: "cubic-bezier(0.2, 0, 0, 1)" })
    .finished.catch(() => {})
    .then(() => ghost.remove());
}

function Thumb({ r }: { r: Reference }) {
  const { file } = useStudio();
  const src = r.kind === "image" ? (file(r.file)?.url ?? coverUrl(r.item_id)) : coverUrl(r.item_id);
  const [broken, setBroken] = useState(false);
  return (
    <span className={`dock-thumb is-${r.kind}`} title={r.note ?? r.id}>
      {src && !broken ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <Icon name={r.kind === "image" ? "image" : "film"} />}
    </span>
  );
}

export function MoodboardDock({ detail }: { detail: ProjectDetail }) {
  const { saveReference } = useStudio();
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(DOCK_KEY) !== "closed";
    } catch {
      return true;
    }
  });
  const [over, setOver] = useState<Board | null>(null);
  const refs = detail.project.references;
  const boards = useMemo(() => BOARDS.map((board) => ({ board, items: refs.filter((r) => r.board === board) })), [refs]);

  useEffect(() => {
    try {
      localStorage.setItem(DOCK_KEY, open ? "open" : "closed");
    } catch {
      // private mode: the dock simply opens again next time
    }
  }, [open]);

  // A count that just went up ticks once.
  const counts = useRef<Record<string, number>>({});
  const [ticked, setTicked] = useState<Board | null>(null);
  useEffect(() => {
    for (const { board, items } of boards) {
      const before = counts.current[board];
      counts.current[board] = items.length;
      if (before !== undefined && items.length > before) {
        setTicked(board);
        const timer = setTimeout(() => setTicked(null), 600);
        return () => clearTimeout(timer);
      }
    }
  }, [boards]);

  const mediaOf = (e: DragEvent): "image" | "video" | null => (e.dataTransfer.types.includes(DRAG_IMAGE) ? "image" : e.dataTransfer.types.includes(DRAG_VIDEO) ? "video" : null);
  const moodboard = hrefFor({ key: detail.summary.key, step: "research", sub: "moodboard" });

  if (!open) {
    return (
      <aside className="dock is-closed" aria-label="Moodboard">
        <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label={`Show the Moodboard (${refs.length} saved)`} title="Show the Moodboard">
          <Icon name="bookmark" />
        </button>
        <span className="dock-total num">{refs.length}</span>
      </aside>
    );
  }

  return (
    <aside className="dock" aria-label="Moodboard">
      <header className="dock-head">
        <a href={moodboard} onClick={linkClick(moodboard)}>
          <Icon name="bookmark" />
          Moodboard
          <span className="sec-count num">{refs.length}</span>
        </a>
        <button type="button" className="btn-ghost icon-only" onClick={() => setOpen(false)} aria-label="Hide the Moodboard">
          <Icon name="chevron" />
        </button>
      </header>
      {boards.map(({ board, items }) => (
        <section
          key={board}
          className={`dock-board${over === board ? " is-over" : ""}${ticked === board ? " is-ticked" : ""}`}
          data-dock-board={board}
          onDragOver={(e) => {
            const media = mediaOf(e);
            if (!media || !boardAccepts(board, media)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setOver(board);
          }}
          onDragLeave={() => setOver((b) => (b === board ? null : b))}
          onDrop={(e) => {
            const media = mediaOf(e);
            setOver(null);
            if (!media || !boardAccepts(board, media)) return;
            e.preventDefault();
            const id = e.dataTransfer.getData(media === "image" ? DRAG_IMAGE : DRAG_VIDEO);
            if (id) void saveReference(id, board);
          }}
        >
          <h3>
            <Icon name={BOARD_ICON[board]} />
            <span>{BOARD_LABEL[board]}</span>
            <span className="num">{items.length}</span>
          </h3>
          {items.length ? (
            <div className="dock-thumbs">
              {items.slice(-SHOWN).map((r) => (
                <Thumb key={r.id} r={r} />
              ))}
            </div>
          ) : (
            <p className="dock-empty">{board === "structure" ? "Videos to study" : "Drop a pin here"}</p>
          )}
        </section>
      ))}
    </aside>
  );
}
