/**
 * One pin in the masonry. At rest it is the image and nothing else, which is what makes the
 * feed read as Pinterest. Hover (or keyboard focus) brings the scrim: the two save targets,
 * the source domain, the original, and "More like this". A saved pin keeps a ring and a
 * corner badge naming its board.
 */
import { memo } from "react";
import { BOARD_ICON } from "../../../components/glyphs.ts";
import { Icon } from "../../../components/Icon.tsx";
import type { Board, LibraryItem, Reference } from "../../../lib/contract.ts";
import { BOARD_LABEL } from "../../../lib/format.ts";
import type { MasonryBox } from "../../../lib/masonry.ts";
import { DRAG_IMAGE } from "../MoodboardDock.tsx";

/** The two boards a pin can go to, as the operator thinks of them, with their keys. `short` is the pill on a pin. */
export const PIN_BOARDS: ReadonlyArray<{ board: Board; label: string; short: string; key: string }> = [
  { board: "character", label: "Character Inspo", short: "Character", key: "S" },
  { board: "aesthetic", label: "Product / Aesthetic Inspo", short: "Product", key: "D" },
];

export function SavePill({ saved, onSave, className, full }: { saved: Reference | undefined; onSave: (board: Board, from: HTMLElement) => void; className?: string; /** Spell the boards out (the lightbox has the room). */ full?: boolean }) {
  return (
    <div className={`pin-save${className ? ` ${className}` : ""}`} role="group" aria-label="Save to the Moodboard">
      {PIN_BOARDS.map(({ board, label, short, key }) => (
        <button
          key={board}
          type="button"
          aria-pressed={saved?.board === board}
          title={saved?.board === board ? `Saved to ${BOARD_LABEL[board]}. Press again to remove.` : `Save to ${BOARD_LABEL[board]}`}
          onClick={(e) => {
            e.stopPropagation();
            onSave(board, e.currentTarget);
          }}
        >
          <Icon name={saved?.board === board ? "check" : BOARD_ICON[board]} />
          <span>{full ? label : short}</span>
          <kbd>{key}</kbd>
        </button>
      ))}
    </div>
  );
}

export const PinCard = memo(function PinCard({
  item,
  box,
  saved,
  active,
  onActive,
  onOpen,
  onSave,
  onMore,
}: {
  item: LibraryItem;
  box: MasonryBox;
  saved: Reference | undefined;
  /** Hovered, or reached with J/K: the pin S and D act on. */
  active: boolean;
  onActive: (id: string | null) => void;
  onOpen: (id: string) => void;
  onSave: (item: LibraryItem, board: Board, from: Element | null) => void;
  onMore: (item: LibraryItem) => void;
}) {
  const name = item.title ?? "Pin";
  return (
    <article
      className={`pin${saved ? " is-saved" : ""}${active ? " is-active" : ""}`}
      style={{ translate: `${box.x}px ${box.y}px`, width: box.w, height: box.h }}
      data-item={item.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_IMAGE, item.id);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onPointerEnter={() => onActive(item.id)}
      onPointerLeave={() => onActive(null)}
    >
      <button type="button" className="pin-open" onClick={() => onOpen(item.id)} onFocus={() => onActive(item.id)} aria-label={`Open ${name}`}>
        {item.thumb_url ? <img src={item.thumb_url} alt="" loading="lazy" decoding="async" draggable={false} /> : <Icon name="image" />}
      </button>
      {saved ? (
        <span className="pin-badge" title={`Saved to ${BOARD_LABEL[saved.board]}`}>
          <Icon name={BOARD_ICON[saved.board]} />
          {BOARD_LABEL[saved.board]}
        </span>
      ) : null}
      <div className="pin-actions">
        <SavePill saved={saved} onSave={(board, from) => onSave(item, board, from.closest(".pin")?.querySelector("img") ?? null)} />
        <div className="pin-foot">
          {item.source_domain ? (
            <span className="pin-domain">
              <Icon name="globe" />
              <span>{item.source_domain}</span>
            </span>
          ) : (
            <span />
          )}
          <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" aria-label="Open the original on Pinterest" title="Open the original">
            <Icon name="external" />
          </a>
          {item.title ? (
            <button type="button" aria-label="More like this" title="More like this: add this pin's title as a query" onClick={() => onMore(item)}>
              <Icon name="search" />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
});
