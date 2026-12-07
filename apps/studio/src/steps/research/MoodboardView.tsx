/**
 * The project Moodboard: every saved reference on its board. Character and Aesthetic hold
 * pins; Structure holds the videos studied for hook, beats and pacing.
 */
import { useCallback, useMemo, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Command, CopyButton, Empty, Segmented } from "../../components/bits.tsx";
import { BOARD_ICON, PLATFORM_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { Lightbox } from "../../components/Lightbox.tsx";
import type { Source } from "../../components/Media.tsx";
import { BOARDS, PLATFORMS, type Board, type ProjectDetail, type Reference } from "../../lib/contract.ts";
import { BOARD_HINT, BOARD_LABEL, PLATFORM_LABEL } from "../../lib/format.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { RefCard } from "./RefCard.tsx";

function PinLightbox({ pins, at, onClose, onMove }: { pins: Reference[]; at: number; onClose: () => void; onMove: (i: number) => void }) {
  const { file } = useStudio();
  const pin = at >= 0 ? pins[at] : undefined;
  const step = useCallback(
    (dir: number) => {
      if (pins.length) onMove((at + dir + pins.length) % pins.length);
    },
    [at, pins.length, onMove],
  );
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else return false;
      return true;
    },
    [step],
  );
  const info = file(pin?.file);
  const url = pin?.source_url ?? null;
  return (
    <Lightbox open={Boolean(pin)} title={pin ? `${BOARD_LABEL[pin.board]} · ${pin.id}` : ""} onClose={onClose} onKey={onKey}>
      {pin ? (
        <div className="lb">
          <div className="lb-stage">
            {info?.url ? <img src={info.url} alt={`Reference ${pin.id} full size`} /> : <span className="muted">File missing on disk</span>}
            {pins.length > 1 ? (
              <>
                <button type="button" className="lb-nav is-prev icon-btn" onClick={() => step(-1)} aria-label="Previous reference">
                  <Icon name="left" />
                </button>
                <button type="button" className="lb-nav is-next icon-btn" onClick={() => step(1)} aria-label="Next reference">
                  <Icon name="chevron" />
                </button>
              </>
            ) : null}
          </div>
          <aside className="lb-side">
            <div className="card-pills">
              <span className="kind">{BOARD_LABEL[pin.board]}</span>
              {pin.platform ? (
                <span className="kind">
                  <Icon name={PLATFORM_ICON[pin.platform]} />
                  {PLATFORM_LABEL[pin.platform]}
                </span>
              ) : null}
              <span className="badge num">
                {at + 1} / {pins.length}
              </span>
            </div>
            {pin.note ? <p className="card-note">{pin.note}</p> : null}
            {url ? (
              <a className="ext card-source" href={url} target="_blank" rel="noopener noreferrer">
                <span>{url.replace(/^https?:\/\/(www\.)?/i, "")}</span>
                <Icon name="external" />
              </a>
            ) : null}
            <div className="row-tools">
              <CopyButton text={info?.abs} label="Copy path" icon="file" />
            </div>
            <p className="keys">
              <kbd>←</kbd>
              <kbd>→</kbd> move <kbd>Esc</kbd> close
            </p>
          </aside>
        </div>
      ) : null}
    </Lightbox>
  );
}

export function MoodboardView({ detail: d }: { detail: ProjectDetail }) {
  const refs = d.project.references;
  const [prefer, setPrefer] = useState<Source>("proxy");
  const [open, setOpen] = useState<string | null>(null);

  const boards = useMemo(() => BOARDS.map((board) => ({ board, items: refs.filter((r) => r.board === board) })), [refs]);
  const pins = useMemo(() => refs.filter((r) => r.kind === "image"), [refs]);
  const hasVideo = refs.some((r) => r.kind === "video");
  const jump = (board: Board) => document.getElementById(`board-${board}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  if (refs.length === 0) {
    return (
      <Empty icon="image" title="Nothing saved yet">
        <p>References are the pins and videos this ad is built from. Open a feed, search, and save what fits:</p>
        <p className="empty-links">
          {PLATFORMS.map((p) => {
            const href = hrefFor({ key: d.summary.key, step: "research", sub: p });
            return (
              <a key={p} className="btn-plain" href={href} onClick={linkClick(href)}>
                <Icon name={PLATFORM_ICON[p]} />
                {PLATFORM_LABEL[p]}
              </a>
            );
          })}
        </p>
        <p>Or add a video you already have:</p>
        <Command cmd={`os studio ref ${d.project.slug} add <url-or-file>`} />
      </Empty>
    );
  }

  return (
    <>
      <div className="board-bar">
        <div className="board-jump" role="group" aria-label="Boards">
          {boards.map(({ board, items }) => (
            <button key={board} type="button" className="btn-plain" onClick={() => jump(board)} disabled={items.length === 0}>
              <Icon name={BOARD_ICON[board]} />
              {BOARD_LABEL[board]}
              <span className="num muted">{items.length}</span>
            </button>
          ))}
        </div>
        {hasVideo ? (
          <Segmented
            label="Video source"
            value={prefer}
            onChange={setPrefer}
            options={[
              { value: "proxy", label: "Proxy", icon: "zap" },
              { value: "raw", label: "Raw", icon: "film" },
            ]}
          />
        ) : null}
      </div>

      {boards.map(({ board, items }) => (
        <section key={board} id={`board-${board}`} className="board" aria-labelledby={`board-${board}-title`}>
          <div className="sec-head">
            <div className="sec-title">
              <span className="tile" aria-hidden="true">
                <Icon name={BOARD_ICON[board]} />
              </span>
              <h2 id={`board-${board}-title`}>{BOARD_LABEL[board]}</h2>
              <span className="sec-count num">{items.length}</span>
            </div>
            <p className="board-hint">{BOARD_HINT[board]}</p>
          </div>
          {items.length ? (
            <div className={`grid refs${items.every((r) => r.kind === "image") ? " is-pins" : ""}`} data-aspect={d.project.aspect_ratio}>
              {items.map((r) => (
                <RefCard key={r.id} r={r} d={d} prefer={prefer} onOpen={r.kind === "image" ? () => setOpen(r.id) : undefined} />
              ))}
            </div>
          ) : (
            <p className="empty">Nothing on this board.</p>
          )}
        </section>
      ))}

      <PinLightbox pins={pins} at={open ? pins.findIndex((r) => r.id === open) : -1} onClose={() => setOpen(null)} onMove={(i) => setOpen(pins[i]?.id ?? null)} />
    </>
  );
}
