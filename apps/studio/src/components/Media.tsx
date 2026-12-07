/**
 * Media frames. Video plays the H.264 faststart proxy when there is one (instant scrubbing
 * over 206 ranges) and falls back to the raw file; `prefer="raw"` flips that.
 */
import { useState, type ReactNode, type Ref } from "react";
import type { FileInfo } from "../lib/contract.ts";
import { aspectCss } from "../lib/format.ts";
import { Icon } from "./Icon.tsx";

export type Source = "proxy" | "raw";

export function pickSource(
  proxy: FileInfo | null,
  raw: FileInfo | null,
  prefer: Source,
): { info: FileInfo | null; used: Source | null } {
  const order: Array<[FileInfo | null, Source]> =
    prefer === "raw" ? [[raw, "raw"], [proxy, "proxy"]] : [[proxy, "proxy"], [raw, "raw"]];
  for (const [info, used] of order) if (info?.url) return { info, used };
  return { info: raw ?? proxy, used: null };
}

export function VideoFrame({
  proxy,
  raw,
  prefer = "proxy",
  aspect,
  videoRef,
  overlay,
  muted,
  label,
  onTimeUpdate,
  onEnded,
  controls = true,
}: {
  proxy: FileInfo | null;
  raw: FileInfo | null;
  prefer?: Source;
  aspect: string;
  videoRef?: Ref<HTMLVideoElement>;
  overlay?: ReactNode;
  muted?: boolean;
  label: string;
  onTimeUpdate?: (el: HTMLVideoElement) => void;
  onEnded?: () => void;
  /** False when a shared transport drives the video (the Clips compare stage). */
  controls?: boolean;
}) {
  const { info, used } = pickSource(proxy, raw, prefer);
  return (
    <div className="frame" style={{ aspectRatio: aspectCss(aspect) }}>
      {info?.url ? (
        <video
          key={info.url}
          ref={videoRef}
          src={info.url}
          controls={controls}
          playsInline
          preload="metadata"
          muted={muted}
          aria-label={label}
          onTimeUpdate={onTimeUpdate ? (e) => onTimeUpdate(e.currentTarget) : undefined}
          onEnded={onEnded}
        />
      ) : (
        <div className="frame-empty">
          <Icon name="film" />
          <span>{info && !info.exists ? "File missing on disk" : "No video yet"}</span>
        </div>
      )}
      {used ? (
        <span className={`frame-tag${used === "raw" ? " is-raw" : ""}`}>
          <Icon name={used === "proxy" ? "zap" : "film"} />
          {used === "proxy" ? "Proxy" : "Raw"}
        </span>
      ) : null}
      {overlay}
    </div>
  );
}

export function ImageFrame({
  info,
  alt,
  fallbackAspect,
  onOpen,
  dim,
}: {
  info: FileInfo | null;
  alt: string;
  fallbackAspect: string;
  onOpen?: () => void;
  dim?: boolean;
}) {
  const [natural, setNatural] = useState<string | null>(null);
  /** The URL that failed to decode, so a new file at a new URL gets its own try. */
  const [failed, setFailed] = useState<string | null>(null);
  const style = { aspectRatio: natural ?? aspectCss(fallbackAspect) };
  if (!info?.url || failed === info.url) {
    return (
      <div className="frame" style={style} title={info?.abs}>
        <div className="frame-empty">
          <Icon name="image" />
          <span>{info?.url ? "The browser can't show this file" : info && !info.exists ? "File missing on disk" : "No image yet"}</span>
        </div>
      </div>
    );
  }
  const img = (
    <img
      src={info.url}
      alt={alt}
      loading="lazy"
      decoding="async"
      onLoad={(e) => {
        const el = e.currentTarget;
        if (el.naturalWidth && el.naturalHeight) setNatural(`${el.naturalWidth} / ${el.naturalHeight}`);
      }}
      onError={() => setFailed(info.url)}
    />
  );
  return onOpen ? (
    <button type="button" className={`frame is-button${dim ? " is-dim" : ""}`} style={style} onClick={onOpen} aria-label={`Inspect ${alt}`}>
      {img}
      <span className="frame-zoom" aria-hidden="true">
        <Icon name="expand" />
      </span>
    </button>
  ) : (
    <div className={`frame${dim ? " is-dim" : ""}`} style={style}>
      {img}
    </div>
  );
}

/** One audio file with native controls. Nothing is fetched until the operator presses play. */
export function AudioRow({ info, label, meta }: { info: FileInfo | null; label: string; meta?: ReactNode }) {
  return (
    <div className="audio-row">
      <div className="audio-head">
        <span className="audio-label">{label}</span>
        {meta ? <span className="audio-meta num">{meta}</span> : null}
      </div>
      {info?.url ? (
        <audio src={info.url} controls preload="none" aria-label={label} />
      ) : (
        <p className="audio-missing">
          <Icon name="mute" />
          {info && !info.exists ? "File missing on disk" : "Not made yet"}
        </p>
      )}
    </div>
  );
}
