/** One clip of the script, edited in place: the spoken line, what is on screen, and whether it fits. */
import { Icon } from "../../components/Icon.tsx";
import { countSpokenWords, estimateSeconds } from "../../lib/pace.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { CLIP_S, clampNumber, type ClipDraft } from "./draft.ts";
import { PaceMeter } from "./PaceMeter.tsx";

export function ClipRow({
  clip,
  n,
  total,
  pace,
  projectKey,
  onChange,
  onMove,
  onRemove,
  onAddAfter,
}: {
  clip: ClipDraft;
  n: number;
  total: number;
  pace: number;
  projectKey: string;
  onChange: (patch: Partial<ClipDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onAddAfter: () => void;
}) {
  const words = countSpokenWords(clip.line);
  const estimate = estimateSeconds(words, pace);
  const name = clip.title.trim() || `Clip ${n}`;
  const takesHref = clip.id ? hrefFor({ key: projectKey, step: "clips", sub: clip.id }) : null;
  // ⌘↵ in any field of a row adds a clip under it.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onAddAfter();
    }
  };

  return (
    <li className="script-row" onKeyDown={onKeyDown}>
      <div className="script-n">
        <span className="num">{n}</span>
        <span className="mono">{clip.id ?? "new"}</span>
      </div>
      <div className="script-main">
        <div className="script-top">
          <input className="input script-title" type="text" value={clip.title} placeholder={`Clip ${n} title`} maxLength={120} aria-label={`Title of clip ${n}`} onChange={(e) => onChange({ title: e.target.value })} />
          <label className="field-unit script-len" title="Length of the generated clip">
            <input
              className="input num"
              type="number"
              inputMode="numeric"
              min={CLIP_S.min}
              max={CLIP_S.max}
              step={1}
              defaultValue={clip.duration_s}
              key={clip.duration_s}
              aria-label={`Length of ${name} in seconds`}
              onBlur={(e) => onChange({ duration_s: clampNumber(e.target.value, CLIP_S, clip.duration_s) })}
            />
            <span>s</span>
          </label>
        </div>
        <textarea
          className="textarea script-line"
          rows={2}
          value={clip.line}
          placeholder="The spoken line, word for word"
          maxLength={4000}
          aria-label={`Spoken line of ${name}`}
          onChange={(e) => onChange({ line: e.target.value })}
        />
        <div className="script-extra">
          <label htmlFor={`cap-${clip.key}`} className="script-tag">
            On screen
          </label>
          <input id={`cap-${clip.key}`} className="input" type="text" value={clip.caption} placeholder="Caption, only when it differs from the line ($8.50)" maxLength={400} onChange={(e) => onChange({ caption: e.target.value })} />
        </div>
        <div className="script-extra">
          <label htmlFor={`vis-${clip.key}`} className="script-tag">
            Visual
          </label>
          <textarea id={`vis-${clip.key}`} className="textarea" rows={2} value={clip.visual} placeholder="Action and camera: what happens on screen" maxLength={4000} onChange={(e) => onChange({ visual: e.target.value })} />
        </div>
      </div>
      <div className="script-side">
        <PaceMeter words={words} estimate={estimate} clipS={clip.duration_s} />
        <div className="row-tools">
          <button type="button" className="btn-ghost icon-only" disabled={n === 1} onClick={() => onMove(-1)} aria-label={`Move ${name} up`} title="Move up">
            <Icon name="down" className="flip" />
          </button>
          <button type="button" className="btn-ghost icon-only" disabled={n === total} onClick={() => onMove(1)} aria-label={`Move ${name} down`} title="Move down">
            <Icon name="down" />
          </button>
          <button
            type="button"
            className="btn-ghost icon-only"
            disabled={clip.takes > 0}
            onClick={onRemove}
            aria-label={`Remove ${name}`}
            title={clip.takes > 0 ? `${clip.takes} ${clip.takes === 1 ? "take was" : "takes were"} made for this clip, so it stays` : "Remove this clip"}
          >
            <Icon name="trash" />
          </button>
          {takesHref ? (
            <a className="btn-ghost" href={takesHref} onClick={linkClick(takesHref)}>
              <Icon name="film" />
              {clip.takes ? `${clip.takes} ${clip.takes === 1 ? "take" : "takes"}` : "Takes"}
            </a>
          ) : null}
        </div>
      </div>
    </li>
  );
}
