/**
 * A sound drawn as its peaks, decoded in the browser with the Web Audio API (no library).
 *
 * `Waveform` is the picture: one bar per 3 px, the played part solid and the rest faint, in
 * the text colour it inherits. With `onSeek` it is also the scrubber. `WavePlayer` puts a
 * play button and a clock beside it and owns the `<audio>` element.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FileInfo } from "../lib/contract.ts";
import { mmss } from "../lib/format.ts";
import { peaksOf } from "../lib/montage.ts";
import { Icon } from "./Icon.tsx";

/** Peaks kept per file: enough for the widest waveform on a 2× screen. */
const RESOLUTION = 1600;
const BAR = 3;

const decoded = new Map<string, Promise<number[]>>();

/** The file's peaks, decoded once per version of the file. */
function loadPeaks(url: string, version: string): Promise<number[]> {
  const key = `${url}|${version}`;
  let hit = decoded.get(key);
  if (!hit) {
    hit = (async () => {
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`The audio could not be read (${res.status})`);
      // An offline context decodes with no sound device and no click needed first.
      const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await res.arrayBuffer());
      return peaksOf(audio.getChannelData(0), RESOLUTION);
    })();
    decoded.set(key, hit);
    hit.catch(() => decoded.delete(key));
  }
  return hit;
}

type Peaks = { state: "loading" } | { state: "ready"; peaks: number[] } | { state: "failed" };

export function usePeaks(info: FileInfo | null): Peaks {
  const url = info?.url ?? null;
  const version = String(info?.size ?? "");
  const [peaks, setPeaks] = useState<Peaks>({ state: "loading" });
  useEffect(() => {
    if (!url) return;
    let live = true;
    setPeaks({ state: "loading" });
    loadPeaks(url, version).then(
      (list) => live && setPeaks({ state: "ready", peaks: list }),
      () => live && setPeaks({ state: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [url, version]);
  return peaks;
}

export function Waveform({
  info,
  progress = 0,
  onSeek,
  label,
}: {
  info: FileInfo | null;
  /** How much has played, 0..1. */
  progress?: number;
  /** Click, drag or arrow keys: where to go, 0..1. */
  onSeek?: (fraction: number) => void;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const peaks = usePeaks(info);
  const list = peaks.state === "ready" ? peaks.peaks : null;
  const [size, setSize] = useState(0);

  // Redraw when the box changes size and when the theme flips (the bars take the text colour).
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const bump = () => setSize((n) => n + 1);
    const box = new ResizeObserver(bump);
    box.observe(el);
    const theme = new MutationObserver(bump);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      box.disconnect();
      theme.disconnect();
    };
  }, []);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) {
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = getComputedStyle(el).color;
    const bars = Math.max(1, Math.floor(width / BAR));
    const levels = list ? peaksOf(list, bars) : null;
    const mid = height / 2;
    for (let i = 0; i < bars; i++) {
      // Not decoded yet: a flat line, so the row keeps its shape.
      const half = levels ? Math.max(1, levels[i]! * (mid - 1)) : 1;
      ctx.globalAlpha = (i + 0.5) / bars <= progress ? 1 : 0.34;
      ctx.fillRect(i * BAR, mid - half, BAR - 1, half * 2);
    }
  }, [list, progress, size]);

  const seekAt = (clientX: number) => {
    const box = canvas.current?.getBoundingClientRect();
    if (box?.width) onSeek?.(Math.min(1, Math.max(0, (clientX - box.left) / box.width)));
  };

  if (!onSeek) return <canvas ref={canvas} className="wave" role="img" aria-label={label} />;
  return (
    <canvas
      ref={canvas}
      className="wave is-seek"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seekAt(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.buttons & 1) seekAt(e.clientX);
      }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 0.02 : e.key === "ArrowLeft" ? -0.02 : 0;
        if (!step) return;
        e.preventDefault();
        onSeek(Math.min(1, Math.max(0, progress + step)));
      }}
    />
  );
}

/** Where a player was when it was last heard from: lets an A/B switch pick up at the same moment. */
export interface PlayerState {
  time: number;
  playing: boolean;
}

export function WavePlayer({
  info,
  label,
  meta,
  resume,
  onState,
  volume = 1,
}: {
  info: FileInfo | null;
  label: string;
  meta?: ReactNode;
  /** Start here (and playing, if it was): the state another player of the same timeline left. */
  resume?: PlayerState;
  onState?: (state: PlayerState) => void;
  volume?: number;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(resume?.time ?? 0);
  const [length, setLength] = useState(0);
  const [playing, setPlaying] = useState(false);
  const report = useRef(onState);
  report.current = onState;

  useEffect(() => {
    if (audio.current) audio.current.volume = Math.min(1, Math.max(0, volume));
  }, [volume]);

  // While it plays, follow the element every frame: `timeupdate` alone moves in 250 ms steps.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function follow() {
      const el = audio.current;
      if (el) {
        setTime(el.currentTime);
        report.current?.({ time: el.currentTime, playing: !el.paused });
      }
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  if (!info?.url) {
    return (
      <div className="wave-player is-empty">
        <span className="audio-label">{label}</span>
        <p className="audio-missing">
          <Icon name="mute" />
          {info && !info.exists ? "File missing on disk" : "Not made yet"}
        </p>
      </div>
    );
  }

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setPlaying(false));
    else el.pause();
  };

  return (
    <div className="wave-player">
      <audio
        ref={audio}
        src={info.url}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          setLength(Number.isFinite(el.duration) ? el.duration : 0);
          if (resume && resume.time < el.duration) {
            el.currentTime = resume.time;
            if (resume.playing) void el.play().catch(() => setPlaying(false));
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={(e) => {
          setPlaying(false);
          report.current?.({ time: e.currentTarget.currentTime, playing: false });
        }}
        onEnded={() => setPlaying(false)}
      />
      <button type="button" className="wave-play" onClick={toggle} aria-label={`${playing ? "Pause" : "Play"} ${label}`}>
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <div className="wave-body">
        <div className="audio-head">
          <span className="audio-label">{label}</span>
          <span className="audio-meta num">
            {meta}
            <span>
              {mmss(time)} / {mmss(length)}
            </span>
          </span>
        </div>
        <Waveform
          info={info}
          label={`${label} waveform`}
          progress={length ? time / length : 0}
          onSeek={(fraction) => {
            const el = audio.current;
            if (!el || !length) return;
            el.currentTime = fraction * length;
            setTime(el.currentTime);
            report.current?.({ time: el.currentTime, playing: !el.paused });
          }}
        />
      </div>
    </div>
  );
}
