/**
 * Every take of one clip side by side, on one transport: they play in lockstep, the sound is
 * the focused take's, and the spoken line sits under the scrubber so a lip-sync fault shows.
 *
 *   1–4    listen to that take        Space  play / pause every take        W  lock the winner
 */
import { useEffect, useRef, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Empty, Segmented } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { Source } from "../../components/Media.tsx";
import { DEFAULT_MODELS, type Job, type ProjectDetail, type Sequence, type Take } from "../../lib/contract.ts";
import { clock, modelLabel } from "../../lib/format.ts";
import { useActiveJobs } from "../../lib/store.ts";
import { CLIP_JOBS } from "./ClipList.tsx";
import { TakeCard, TakePanel, type VideoMap } from "./TakeCard.tsx";

/** How far a take may drift from the one being listened to before it is pulled back, in seconds. */
const DRIFT_S = 0.3;

const inFlight = (take: Take) => take.status === "queued" || take.status === "running";

/** Models a queued job will make takes on that have no take row yet (VidLab has not accepted them). */
function awaited(jobs: readonly Job[], seq: Sequence): Array<{ key: string; model: string; label: string }> {
  return jobs.flatMap((job) => {
    const models = Array.isArray(job.input.models) ? (job.input.models as string[]) : seq.models?.length ? seq.models : [DEFAULT_MODELS.video];
    return models.filter((m) => !seq.takes.some((t) => t.model === m && inFlight(t))).map((m) => ({ key: `${job.id}:${m}`, model: m, label: job.progress_label ?? (job.state === "queued" ? "Queued" : "Submitting") }));
  });
}

export function CompareStage({ seq, d, onLocked }: { seq: Sequence; d: ProjectDetail; onLocked: () => void }) {
  const { updateTake } = useStudio();
  const { project, summary } = d;
  const takes = seq.takes;
  const winner = takes.find((t) => t.picked) ?? null;
  const [focusId, setFocusId] = useState<string | null>(null);
  // The take being listened to: the chosen one, else the winner, else the first that plays.
  const focus = takes.find((t) => t.take_id === focusId) ?? winner ?? takes.find((t) => t.status === "completed") ?? takes[0] ?? null;
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [sound, setSound] = useState(true);
  const [prefer, setPrefer] = useState<Source>("proxy");
  const videos = useRef<VideoMap>(new Map()).current;
  const trimStop = useRef<number | null>(null);
  const pending = awaited(useActiveJobs(summary.key, CLIP_JOBS, "seq_id", seq.id), seq);
  const playable = takes.filter((t) => t.status === "completed");
  const length = Math.max(0, ...playable.map((t) => t.duration_s ?? 0)) || seq.duration_s;

  const each = (fn: (v: HTMLVideoElement) => void) => videos.forEach(fn);
  const pause = () => {
    each((v) => v.pause());
    setPlaying(false);
  };
  const playFrom = (from: number) => {
    each((v) => {
      if (Math.abs(v.currentTime - from) > 0.05) v.currentTime = from;
      void v.play().catch(() => {});
    });
    setAt(from);
    setPlaying(true);
  };
  const toggle = () => {
    if (playing) return pause();
    trimStop.current = null;
    playFrom(at >= length - 0.05 ? 0 : at);
  };
  const seek = (to: number) => {
    trimStop.current = null;
    each((v) => {
      v.currentTime = to;
    });
    setAt(to);
  };

  const onTime = (takeId: string, el: HTMLVideoElement) => {
    if (takeId !== focus?.take_id) return;
    setAt(el.currentTime);
    if (trimStop.current !== null && el.currentTime >= trimStop.current) {
      trimStop.current = null;
      pause();
      return;
    }
    // Lockstep: the others follow the take being listened to.
    each((v) => {
      if (v !== el && !v.ended && el.currentTime < (v.duration || Infinity) && Math.abs(v.currentTime - el.currentTime) > DRIFT_S) v.currentTime = el.currentTime;
    });
  };
  const onEnded = (takeId: string) => {
    if (takeId === focus?.take_id) setPlaying(false);
  };

  const lock = async (take: Take) => {
    if (take.status !== "completed" && !take.picked) return;
    const locking = !take.picked;
    if ((await updateTake(seq.id, take.take_id, { picked: locking })) && locking) onLocked();
  };

  // Keys belong to the stage while it is on screen: 1–4 would otherwise open a step.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    const take = /^[1-4]$/.test(e.key) ? takes[Number(e.key) - 1] : undefined;
    if (take) setFocusId(take.take_id);
    else if (e.key === " " && playable.length && !(el && /^(BUTTON|A|SUMMARY)$/.test(el.tagName))) toggle();
    else if ((e.key === "w" || e.key === "W") && focus) void lock(focus);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!takes.length && !pending.length) {
    return (
      <Empty icon="film" title="No takes yet">
        <p>Check the wiring in the Recipe, then generate a take. Tick a second model to compare two side by side.</p>
      </Empty>
    );
  }

  return (
    <>
      <ul className="take-row" data-aspect={project.aspect_ratio}>
        {takes.map((t, i) => (
          <TakeCard
            key={t.take_id}
            take={t}
            index={i}
            aspect={project.aspect_ratio}
            prefer={prefer}
            focused={t.take_id === focus?.take_id}
            dimmed={winner !== null && !t.picked}
            muted={!sound || t.take_id !== focus?.take_id}
            videos={videos}
            onFocus={() => setFocusId(t.take_id)}
            onTime={onTime}
            onEnded={onEnded}
          />
        ))}
        {pending.map((p) => (
          <li key={p.key} className="take-tile is-pending" aria-label={`A take on ${modelLabel(p.model)} is being made`}>
            <div className="frame skeleton" style={{ aspectRatio: project.aspect_ratio.replace(":", " / ") }}>
              <div className="frame-status is-wait">
                <Icon name="clock" className="spin-slow" />
                <span>{p.label}</span>
              </div>
            </div>
            <span className="take-pick is-static">{modelLabel(p.model)}</span>
          </li>
        ))}
      </ul>

      <div className="transport-bar" role="group" aria-label="Play every take together">
        <button type="button" className="icon-btn" onClick={toggle} disabled={!playable.length} aria-label={playing ? "Pause every take" : "Play every take"} aria-keyshortcuts="Space">
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <button type="button" className="btn-ghost icon-only" onClick={() => (playing ? playFrom(0) : seek(0))} disabled={!playable.length} aria-label="Back to the start">
          <Icon name="restart" />
        </button>
        <input className="scrub" type="range" min={0} max={length || 1} step={0.01} value={Math.min(at, length || 1)} disabled={!playable.length} onChange={(e) => seek(Number(e.target.value))} aria-label="Position in the takes" />
        <span className="transport-time num">
          {clock(at)} / {clock(length)}
        </span>
        <button type="button" className="btn-ghost" aria-pressed={sound} onClick={() => setSound((on) => !on)} title="The sound is the focused take's">
          <Icon name={sound ? "volume" : "mute"} />
          {sound ? "Sound" : "Muted"}
        </button>
        <Segmented
          label="Take source"
          value={prefer}
          onChange={setPrefer}
          options={[
            { value: "proxy", label: "Proxy" },
            { value: "raw", label: "Raw" },
          ]}
        />
      </div>
      {seq.line ? <p className="transport-line">{seq.line}</p> : null}

      {focus ? (
        <TakePanel
          key={focus.take_id}
          seq={seq}
          take={focus}
          projectKey={summary.key}
          playhead={at}
          getVideo={() => videos.get(focus.take_id)}
          onPlayTrim={() => {
            trimStop.current = focus.out_s;
            playFrom(focus.in_s ?? 0);
          }}
          onLock={() => lock(focus)}
        />
      ) : null}
      <p className="keys">
        <kbd>1</kbd>–<kbd>4</kbd> listen to a take <kbd>Space</kbd> play all <kbd>W</kbd> lock winner
      </p>
    </>
  );
}
