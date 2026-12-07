/**
 * The live preview: the winners played end to end as the cut will run, with the captions and
 * cards drawn over them by the same template headless Chrome renders the master with.
 *
 * The template is a page Studio did not write, so it runs in a sandboxed frame with no origin
 * (`sandbox="allow-scripts"`) under its own CSP. Studio talks to it with two messages: `{setup}`
 * with the timeline, and `{t}` with the time on every frame of playback. Nothing else crosses.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Icon } from "../../components/Icon.tsx";
import { PhoneFrame, PhoneLayer } from "../../components/PhoneFrame.tsx";
import type { MontageCut, MontageTimeline } from "../../lib/contract.ts";
import { clock as timecode } from "../../lib/format.ts";
import { type Store, useStore } from "../../lib/store.ts";

/** How the rest of the step moves the player. */
export interface PlayerHandle {
  seek(t: number): void;
}

/** What the frame says back: it loaded, a timeline is in, or the template threw. */
interface FrameNote {
  overlay?: "ready" | "setup" | "error";
  message?: string | null;
}

export function OverlayFrame({ url, timeline, time }: { url: string; timeline: MontageTimeline; time: Store<number> }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const latest = useRef(timeline);
  const [problem, setProblem] = useState<string | null>(null);

  // The frame has no origin, so `*` is the only target that reaches it; what is sent is the
  // caption timeline, and only this frame's own window is ever listened to.
  const post = useCallback((data: { setup: MontageTimeline } | { t: number }) => frame.current?.contentWindow?.postMessage(data, "*"), []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const note = (event.data ?? {}) as FrameNote;
      if (note.overlay === "ready") {
        ready.current = true;
        post({ setup: latest.current });
      } else if (note.overlay === "setup") {
        setProblem(null);
        post({ t: time.get() });
      } else if (note.overlay === "error") {
        setProblem(note.message || "The overlay template failed");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [post, time]);

  useEffect(() => {
    latest.current = timeline;
    if (ready.current) post({ setup: timeline });
  }, [timeline, post]);

  useEffect(
    () =>
      time.subscribe(() => {
        if (ready.current) post({ t: time.get() });
      }),
    [time, post],
  );

  return (
    <>
      <PhoneLayer>
        <iframe ref={frame} className="overlay-frame" src={url} sandbox="allow-scripts" title="Captions and overlay preview" tabIndex={-1} />
      </PhoneLayer>
      {problem ? (
        <p className="overlay-problem" role="status">
          The overlay could not be drawn: {problem}
        </p>
      ) : null}
    </>
  );
}

function TimeReadout({ time, total }: { time: Store<number>; total: number }) {
  const t = useStore(time);
  return (
    <span className="transport-time num">
      {timecode(Math.min(t, total))} / {timecode(total)}
    </span>
  );
}

export function CutPreview({
  cuts,
  sources,
  timeline,
  overlayUrl,
  time,
  handle,
  guides,
  label,
}: {
  cuts: MontageCut[];
  /** One playable URL per cut, in order; null when a winner's file is missing. */
  sources: Array<string | null>;
  timeline: MontageTimeline;
  overlayUrl: string;
  time: Store<number>;
  handle: RefObject<PlayerHandle | null>;
  guides: boolean;
  label: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  /** Which cut is loaded, and the seek that waits for its source to be ready. */
  const at = useRef<{ index: number; pending: { offset: number; play: boolean } | null }>({ index: 0, pending: { offset: 0, play: false } });
  const wants = useRef(false);
  const total = timeline.duration;

  const start = useCallback((el: HTMLVideoElement) => {
    void el.play().catch(() => {
      wants.current = false;
      setPlaying(false);
    });
  }, []);

  /** Show cut `i` from `offset` seconds into it. */
  const go = useCallback(
    (i: number, offset: number, play: boolean) => {
      const el = video.current;
      const cut = cuts[i];
      if (!el || !cut) return;
      time.set(cut.start + offset);
      const same = sources[i] === sources[at.current.index] && !at.current.pending && el.readyState >= 1;
      if (same) {
        at.current = { index: i, pending: null };
        el.currentTime = cut.t_in + offset;
        if (play) start(el);
      } else {
        // A different file: the seek lands once its metadata is in.
        at.current = { index: i, pending: { offset, play } };
      }
      setIndex(i);
    },
    [cuts, sources, time, start],
  );

  useEffect(() => {
    handle.current = {
      seek(t) {
        const clamped = Math.min(Math.max(0, t), Math.max(0, total - 0.001));
        const found = cuts.findIndex((c) => clamped >= c.start && clamped < c.start + c.dur);
        const i = found < 0 ? cuts.length - 1 : found;
        go(i, Math.max(0, clamped - cuts[i]!.start), wants.current);
      },
    };
    return () => {
      handle.current = null;
    };
  }, [cuts, go, handle, total]);

  // While it plays: move the clock every frame, and step to the next winner at each out point.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function follow() {
      const el = video.current;
      const cut = cuts[at.current.index];
      if (el && cut && !at.current.pending) {
        if (el.currentTime >= cut.t_out - 0.005 || el.ended) {
          if (at.current.index + 1 < cuts.length) go(at.current.index + 1, 0, true);
          else {
            el.pause();
            wants.current = false;
            setPlaying(false);
            time.set(total);
          }
        } else {
          time.set(cut.start + Math.max(0, el.currentTime - cut.t_in));
        }
      }
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, cuts, go, time, total]);

  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (wants.current) {
      el.pause();
      wants.current = false;
      setPlaying(false);
      return;
    }
    wants.current = true;
    setPlaying(true);
    if (time.get() >= total - 0.05) go(0, 0, true);
    else if (!at.current.pending) start(el);
    else at.current.pending.play = true;
  };

  const src = sources[index] ?? null;
  return (
    <div className="preview">
      <PhoneFrame width={timeline.width} height={timeline.height} guides={guides} label={label}>
        {src ? (
          <video
            ref={video}
            src={src}
            muted={muted}
            playsInline
            preload="auto"
            aria-label={label}
            onClick={toggle}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              const cut = cuts[at.current.index];
              const pending = at.current.pending;
              if (!cut || !pending) return;
              at.current.pending = null;
              el.currentTime = cut.t_in + pending.offset;
              if (pending.play) start(el);
            }}
          />
        ) : (
          <div className="frame-empty">
            <Icon name="film" />
            <span>This winner's file is missing on disk</span>
          </div>
        )}
        <OverlayFrame url={overlayUrl} timeline={timeline} time={time} />
      </PhoneFrame>
      <div className="transport">
        <button type="button" className="wave-play" onClick={toggle} disabled={!src} aria-label={playing ? "Pause the preview" : "Play the preview"}>
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <TimeReadout time={time} total={total} />
        <button type="button" className="btn-ghost icon-only" onClick={() => setMuted((m) => !m)} aria-pressed={muted} aria-label={muted ? "Unmute" : "Mute"} title="The preview plays the clips' own sound. The mix is in the built cut.">
          <Icon name={muted ? "mute" : "volume"} />
        </button>
      </div>
    </div>
  );
}
