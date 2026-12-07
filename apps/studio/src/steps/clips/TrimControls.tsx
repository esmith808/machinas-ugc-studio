/** In and out points for one take: typed in seconds, or set from the playhead. */
import { useEffect, useRef, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { Sequence, Take } from "../../lib/contract.ts";
import { clock, secs } from "../../lib/format.ts";

function parseSec(raw: string): number | null | "bad" {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : "bad";
}

export function TrimControls({
  seq,
  take,
  getVideo,
  playhead,
  onPlayTrim,
}: {
  seq: Sequence;
  take: Take;
  getVideo: () => HTMLVideoElement | undefined;
  playhead: number;
  onPlayTrim: () => void;
}) {
  const { updateTake, holdEditing, notify } = useStudio();
  const [inDraft, setInDraft] = useState(take.in_s?.toString() ?? "");
  const [outDraft, setOutDraft] = useState(take.out_s?.toString() ?? "");
  const [focused, setFocused] = useState(false);
  const release = useRef<(() => void) | null>(null);

  const reset = () => {
    setInDraft(take.in_s?.toString() ?? "");
    setOutDraft(take.out_s?.toString() ?? "");
  };

  useEffect(() => {
    if (focused) return;
    setInDraft(take.in_s?.toString() ?? "");
    setOutDraft(take.out_s?.toString() ?? "");
  }, [take.in_s, take.out_s, focused]);
  useEffect(() => () => release.current?.(), []);

  const save = async (patch: { in_s?: number | null; out_s?: number | null }) => {
    if (!(await updateTake(seq.id, take.take_id, patch))) reset();
  };

  const commit = () => {
    const i = parseSec(inDraft);
    const o = parseSec(outDraft);
    if (i === "bad" || o === "bad") {
      notify("Trim points are seconds, like 0.5 or 12.25");
      reset();
      return;
    }
    if (i === take.in_s && o === take.out_s) return;
    void save({ in_s: i, out_s: o });
  };

  const fromPlayhead = (which: "in_s" | "out_s") => {
    const v = getVideo();
    if (v) void save({ [which]: Math.round(v.currentTime * 100) / 100 });
  };

  const dur = take.duration_s ?? 0;
  const a = take.in_s ?? 0;
  const b = take.out_s ?? dur;
  const trimmed = take.in_s !== null || take.out_s !== null;
  const pct = (n: number) => (dur > 0 ? `${Math.min(100, Math.max(0, (n / dur) * 100))}%` : "0%");

  const field = (label: string, value: string, set: (s: string) => void, which: "in_s" | "out_s") => (
    <div className="trim-field">
      <label>
        <span>{label}</span>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          placeholder={which === "in_s" ? "0" : dur ? String(dur) : "end"}
          onChange={(e) => set(e.target.value)}
          onFocus={() => {
            setFocused(true);
            release.current?.();
            release.current = holdEditing();
          }}
          onBlur={() => {
            setFocused(false);
            release.current?.();
            release.current = null;
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          aria-label={`${label} point in seconds for ${take.take_id}`}
        />
      </label>
      <button type="button" className="btn-ghost icon-only" onClick={() => fromPlayhead(which)} title={`Set ${label.toLowerCase()} from playhead`} aria-label={`Set ${label.toLowerCase()} from playhead`}>
        <Icon name="scissors" />
      </button>
    </div>
  );

  return (
    <div className="trim">
      <div className="trim-bar" aria-hidden="true">
        <span className="trim-range" style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }} />
        {dur > 0 ? <span className="trim-head" style={{ left: pct(playhead) }} /> : null}
      </div>
      <div className="trim-row">
        {field("In", inDraft, setInDraft, "in_s")}
        {field("Out", outDraft, setOutDraft, "out_s")}
        <div className="trim-actions">
          <button type="button" className="btn-ghost" onClick={onPlayTrim} disabled={!trimmed} title="Play only the trimmed range">
            <Icon name="play" />
            Trim
          </button>
          <button type="button" className="btn-ghost" onClick={() => void save({ in_s: null, out_s: null })} disabled={!trimmed}>
            Clear
          </button>
        </div>
      </div>
      <p className="trim-sum num">{trimmed ? `${clock(a)} → ${clock(b)} · ${secs(b - a)} kept` : `Full take · ${secs(take.duration_s)}`}</p>
    </div>
  );
}
