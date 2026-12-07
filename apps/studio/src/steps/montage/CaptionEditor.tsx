/**
 * What is drawn over the cut: caption settings, the caption chunks of every clip (reword,
 * split, join), and the overlay cards.
 *
 * A chunk edit is saved as that clip's hand-set chunks and shows in the preview at once; the
 * next build renders exactly those lines. Size and height follow the slider live.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Segmented } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Slider } from "../../components/Slider.tsx";
import type { CaptionPreset, Edit, MontageState, MontageTimeline, OverlayAnchor, Project } from "../../lib/contract.ts";
import { clock } from "../../lib/format.ts";
import { captionAt, caretWord, liveChunks, mergeChunk, retextChunk, splitChunk } from "../../lib/montage.ts";
import type { Store } from "../../lib/store.ts";

const PRESETS: ReadonlyArray<{ value: CaptionPreset; label: string }> = [
  { value: "tiktok-native", label: "TikTok native" },
  { value: "tiktok-highlight", label: "TikTok highlight" },
];

const px = (n: number) => `${n} px`;

function offset(s: number): string {
  if (!s) return "";
  return ` ${s > 0 ? "+" : "−"}${Math.abs(s)}s`;
}

/** An anchor in plain words: a time in the cut, a clip edge, or a spoken word. */
export function describeAnchor(a: OverlayAnchor): string {
  switch (a.at) {
    case "abs":
      return clock(a.offset_s);
    case "clip_start":
      return `start of ${a.clip ?? "clip"}${offset(a.offset_s)}`;
    case "clip_end":
      return `end of ${a.clip ?? "clip"}${offset(a.offset_s)}`;
    case "word_start":
    case "word_end": {
      const nth = a.nth > 0 ? ` (${a.nth + 1})` : "";
      const edge = a.at === "word_start" ? "" : " ends";
      return `“${a.word ?? "?"}”${nth}${edge}${a.clip ? ` in ${a.clip}` : ""}${offset(a.offset_s)}`;
    }
  }
}

/** A whole number typed into a small box: saved on blur or Enter, put back when out of range. */
function Count({ label, value, min, max, onSave }: { label: string; value: number; min: number; max: number; onSave: (n: number) => void }) {
  const { holdEditing } = useStudio();
  const [draft, setDraft] = useState(String(value));
  const release = useRef<(() => void) | null>(null);
  useEffect(() => setDraft(String(value)), [value]);
  useEffect(() => () => release.current?.(), []);
  return (
    <label className="field count">
      <span className="field-label">{label}</span>
      <input
        className="input num"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => {
          release.current?.();
          release.current = holdEditing();
        }}
        onBlur={() => {
          release.current?.();
          release.current = null;
          const n = Number(draft);
          if (Number.isInteger(n) && n >= min && n <= max) {
            if (n !== value) onSave(n);
          } else setDraft(String(value));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}

function Chunk({ line, start, active, last, onSeek, onText, onSplit, onJoin, onJoinPrevious }: { line: string; start: number; active: boolean; last: boolean; onSeek: () => void; onText: (text: string) => void; onSplit: (word: number) => void; onJoin: () => void; onJoinPrevious: (() => void) | null }) {
  const { holdEditing } = useStudio();
  const [draft, setDraft] = useState(line);
  const input = useRef<HTMLInputElement>(null);
  const release = useRef<(() => void) | null>(null);
  useEffect(() => setDraft(line), [line]);
  useEffect(() => () => release.current?.(), []);
  const words = line.split(/\s+/).filter(Boolean).length;

  const commit = () => {
    if (draft.trim().replace(/\s+/g, " ") !== line) onText(draft);
  };
  /** Break at the caret when it is inside the line, else in the middle. */
  const splitAt = () => {
    const el = input.current;
    const caret = el && document.activeElement === el ? caretWord(draft, el.selectionStart ?? 0) : 0;
    onSplit(caret > 0 && caret < words ? caret : Math.ceil(words / 2));
  };

  return (
    <li className={`chunk${active ? " is-active" : ""}`}>
      <button type="button" className="chunk-time num" onClick={onSeek} title="Go to this caption">
        {clock(start)}
      </button>
      <input
        ref={input}
        className="chunk-text"
        value={draft}
        aria-label={`Caption at ${clock(start)}`}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => {
          release.current?.();
          release.current = holdEditing();
        }}
        onBlur={() => {
          release.current?.();
          release.current = null;
          commit();
        }}
        onKeyDown={(e) => {
          const el = e.currentTarget;
          if (e.key === "Enter") {
            e.preventDefault();
            const word = caretWord(draft, el.selectionStart ?? 0);
            if (draft === line && word > 0 && word < words) onSplit(word);
            else el.blur();
          } else if (e.key === "Backspace" && onJoinPrevious && draft === line && el.selectionStart === 0 && el.selectionEnd === 0) {
            e.preventDefault();
            onJoinPrevious();
          } else if (e.key === "Escape") {
            setDraft(line);
          }
        }}
      />
      <span className="chunk-tools">
        <button type="button" className="btn-ghost icon-only" disabled={words < 2} onMouseDown={(e) => e.preventDefault()} onClick={splitAt} title="Split into two captions (Enter at the caret)" aria-label="Split this caption">
          <Icon name="scissors" />
        </button>
        <button type="button" className="btn-ghost icon-only" disabled={last} onClick={onJoin} title="Join with the next caption" aria-label="Join with the next caption">
          <Icon name="down" />
        </button>
      </span>
    </li>
  );
}

export function CaptionEditor({
  project,
  timeline,
  time,
  onSeek,
  guides,
  onGuides,
  onStyle,
}: {
  project: Project;
  /** The timeline the preview draws; null until the project has been built once. */
  timeline: MontageTimeline | null;
  time: Store<number>;
  onSeek: (t: number) => void;
  guides: boolean;
  onGuides: (on: boolean) => void;
  /** A size or height being dragged, before it is saved. */
  onStyle: (style: { font_px?: number; y_px?: number } | null) => void;
}) {
  const { updateEdit } = useStudio();
  const cap = project.edit.captions;
  const active = useSyncExternalStore(
    time.subscribe,
    () => (timeline ? captionAt(timeline, time.get()) : -1),
    () => -1,
  );
  const built = timeline?.style.preset ?? cap.preset;
  const root = useRef<HTMLDivElement>(null);

  // Keep the caption being spoken in view, inside the panel only: the page itself never
  // scrolls, and nothing moves while a caption is being typed.
  useEffect(() => {
    const el = root.current;
    const row = el?.querySelector<HTMLElement>(".chunk.is-active");
    const panel = el?.parentElement;
    if (!el || !row || !panel || el.contains(document.activeElement)) return;
    const box = panel.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    if (at.top < box.top || at.bottom > box.bottom) panel.scrollTop += at.top - box.top - box.height / 3;
  }, [active]);
  const saveStyle = async (patch: { font_px?: number; y_px?: number }) => {
    await updateEdit({ captions: patch });
    onStyle(null);
  };

  return (
    <div className="cap" ref={root}>
      <div className="cap-row">
        <Segmented label="Caption style" value={cap.preset} options={PRESETS} onChange={(preset) => void updateEdit({ captions: { preset } })} />
        <Count label="Words per caption" value={cap.max_words} min={1} max={8} onSave={(max_words) => void updateEdit({ captions: { max_words } })} />
        <Count label="Characters" value={cap.max_chars} min={8} max={40} onSave={(max_chars) => void updateEdit({ captions: { max_chars } })} />
      </div>
      {built !== cap.preset ? <p className="cap-note">The style changes with the next build.</p> : null}

      <div className="cap-row is-sliders">
        <Slider label="Height" value={cap.y_px} min={200} max={1700} step={2} format={px} hint="Where the caption sits, in pixels from the top of the 1920 frame" onPreview={(y_px) => onStyle({ y_px })} onCommit={(y_px) => saveStyle({ y_px })} />
        <Slider label="Size" value={cap.font_px} min={36} max={96} step={1} format={px} onPreview={(font_px) => onStyle({ font_px })} onCommit={(font_px) => saveStyle({ font_px })} />
        <label className="check">
          <input type="checkbox" checked={guides} onChange={(e) => onGuides(e.target.checked)} />
          <span>Show safe zones</span>
        </label>
      </div>

      {cap.emphasis.length ? (
        <div className="chips" aria-label="Highlighted words">
          {cap.emphasis.map((word) => (
            <span key={word} className="kind is-emphasis">
              {word}
            </span>
          ))}
        </div>
      ) : null}

      {timeline ? (
        <div className="chunks">
          {timeline.clips.map((clip, n) => {
            const seq = project.sequences.find((s) => s.id === clip.id);
            const text = seq ? (seq.caption ?? seq.line) : "";
            const own = timeline.captions.map((c, i) => ({ c, i })).filter(({ c }) => c.clip === clip.id);
            const lines = own.map(({ c }) => c.words.map((w) => w.text).join(" "));
            const byHand = liveChunks(cap.chunks, clip.id, text) !== null;
            const save = (next: string[]) => void updateEdit({ captions: { chunks: { [clip.id]: next } } });
            return (
              <section key={clip.id} aria-label={`Captions of clip ${n + 1}`}>
                <div className="chunks-head">
                  <span className="mono">{clip.id}</span>
                  <span className="muted">{byHand ? "set by hand" : "chunked automatically"}</span>
                  {byHand ? (
                    <button type="button" className="btn-ghost" onClick={() => void updateEdit({ captions: { chunks: { [clip.id]: null } } }, `${clip.id} is chunked automatically again`)} title="Drop the hand-set chunks; the next build chunks this clip itself">
                      <Icon name="restart" />
                      Reset
                    </button>
                  ) : null}
                </div>
                <ol>
                  {own.map(({ c, i }, at) => (
                    <Chunk
                      key={`${at}:${lines[at]}`}
                      line={lines[at]!}
                      start={c.start}
                      active={i === active}
                      last={at === own.length - 1}
                      onSeek={() => onSeek(c.start)}
                      onText={(next) => save(retextChunk(lines, at, next))}
                      onSplit={(word) => save(splitChunk(lines, at, word))}
                      onJoin={() => save(mergeChunk(lines, at))}
                      onJoinPrevious={at > 0 ? () => save(mergeChunk(lines, at - 1)) : null}
                    />
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      ) : (
        <p className="empty">Captions are timed from the spoken words. Build once to see and edit them here.</p>
      )}
    </div>
  );
}

const TEMPLATE: Record<MontageState["overlay"]["template"], string> = {
  project: "the project's own template",
  "captions-cards": "Studio's cards template",
  "captions-native": "Studio's captions-only template",
};

export function OverlayCards({ edit, template }: { edit: Edit; template: MontageState["overlay"]["template"] | null }) {
  const { updateEdit } = useStudio();
  const { overlay } = edit;
  return (
    <div className="cap">
      <label className="check">
        <input type="checkbox" checked={overlay.enabled} onChange={(e) => void updateEdit({ overlay: { enabled: e.target.checked } }, e.target.checked ? "Overlay cards on" : "Overlay cards off")} />
        <span>Draw cards over the cut</span>
      </label>
      {!overlay.enabled ? (
        <p className="empty">Off: the cut carries captions only.</p>
      ) : overlay.events.length === 0 ? (
        <p className="empty">On, with no cards yet. Cards are anchored to spoken words in project.json.</p>
      ) : (
        <div className="table-box">
          <table>
            <thead>
              <tr>
                <th>Card</th>
                <th>Appears</th>
                <th>Leaves</th>
              </tr>
            </thead>
            <tbody>
              {overlay.events.map((e, i) => (
                <tr key={`${e.kind}-${i}`}>
                  <td>
                    <span className="kind">{e.kind}</span>
                  </td>
                  <td>{describeAnchor(e.start)}</td>
                  <td>{describeAnchor(e.end)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {template ? (
        <p className="cap-note">
          Drawn by {TEMPLATE[template]}
          {template === "project" ? (
            <>
              {" "}
              (<span className="mono">{overlay.file}</span>)
            </>
          ) : null}
          .
        </p>
      ) : null}
    </div>
  );
}
