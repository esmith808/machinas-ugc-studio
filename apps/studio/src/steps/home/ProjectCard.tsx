/**
 * One project on the home screen, media first: its cut (or best image) as a poster with the
 * title, format and length on it, then how far it is as six step pills. Resting the pointer on
 * the poster plays the cut, muted.
 */
import { useEffect, useRef, useState } from "react";
import { FormatPill, ModelBadge } from "../../components/bits.tsx";
import { STEP_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { STEPS, type ProjectSummary } from "../../lib/contract.ts";
import { ago, aspectCss, mmss } from "../../lib/format.ts";
import { firstOpenStep, hrefFor, linkClick, STEP_META } from "../../lib/router.ts";

export function ProjectCard({ p }: { p: ProjectSummary }) {
  const count = p.named_export_count ?? 0;
  const href = hrefFor({ key: p.key, step: count > 0 ? "montage" : null });
  const video = useRef<HTMLVideoElement>(null);
  /** Read from the cut itself once its metadata is in: the summary does not carry a length. */
  const [length, setLength] = useState<number | null>(null);
  const done = STEPS.filter((id) => p.steps[id].state === "done").length;
  const stale = STEPS.some((id) => p.steps[id].state === "stale");
  const next = STEP_META.find((s) => s.id === firstOpenStep(p.steps))!;
  const c = p.counts;

  const readLength = (el: HTMLVideoElement) => setLength(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);
  // A cut the browser already holds can have its metadata before the handlers are attached.
  useEffect(() => {
    if (video.current && video.current.readyState >= 1) readLength(video.current);
  }, [p.preview?.url]);

  const play = () => void video.current?.play().catch(() => {});
  const rest = () => {
    const el = video.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0.5;
  };

  return (
    <a className="pcard" href={href} onClick={linkClick(href)} onPointerEnter={play} onPointerLeave={rest} onFocus={play} onBlur={rest}>
      <div className="pcard-thumb" style={{ aspectRatio: aspectCss(p.aspect_ratio) }}>
        {p.preview?.kind === "image" ? (
          <img src={p.preview.url} alt="" loading="lazy" decoding="async" />
        ) : p.preview?.kind === "video" ? (
          <video
            ref={video}
            src={`${p.preview.url}#t=0.5`}
            muted
            loop
            playsInline
            preload="metadata"
            tabIndex={-1}
            aria-hidden="true"
            onLoadedMetadata={(e) => readLength(e.currentTarget)}
            onDurationChange={(e) => readLength(e.currentTarget)}
          />
        ) : (
          <Icon name="film" />
        )}
        <div className="pcard-top">
          {p.has_final ? (
            <span className="pcard-flag is-final">
              <Icon name="checkCircle" />
              {count ? (count === 1 ? "1 finished video" : count + " finished videos") : "Final cut"}
            </span>
          ) : (
            <span className="pcard-flag">
              <Icon name={STEP_ICON[next.id]} />
              {next.label}
            </span>
          )}
          {length ? (
            <span className="pcard-flag num">
              <Icon name="clock" />
              {mmss(length)}
            </span>
          ) : null}
        </div>
        {p.preview?.kind === "video" ? (
          <span className="pcard-play" aria-hidden="true">
            <Icon name="play" />
          </span>
        ) : null}
        <div className="pcard-over">
          <div className="pcard-title">{p.title}</div>
          <div className="pcard-pills">
            <FormatPill format={p.format} />
            <span className="kind num">{p.aspect_ratio}</span>
            {p.locked_video_model ? <ModelBadge model={p.locked_video_model} locked /> : null}
            {stale ? (
              <span className="badge is-wait">
                <Icon name="restart" />
                Out of date
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className="pcard-body">
        <dl className="pcard-counts">
          <div title="Clips with a locked winner">
            <dt>
              <Icon name="clapper" />
              Clips
            </dt>
            <dd className="num">
              {c.sequences_picked}/{c.sequences}
            </dd>
          </div>
          <div title="Takes generated">
            <dt>
              <Icon name="film" />
              Takes
            </dt>
            <dd className="num">{c.takes}</dd>
          </div>
          <div title="Reference images">
            <dt>
              <Icon name="image" />
              Images
            </dt>
            <dd className="num">{c.assets}</dd>
          </div>
          <div title="References saved to the Moodboard">
            <dt>
              <Icon name="bookmark" />
              Refs
            </dt>
            <dd className="num">{c.references}</dd>
          </div>
        </dl>
        <ol className="pcard-steps" aria-label={`${done} of 6 steps done`}>
          {STEP_META.map((s) => (
            <li key={s.id} className={`is-${p.steps[s.id].state}`} title={`${s.label}: ${p.steps[s.id].detail}`}>
              <Icon name={STEP_ICON[s.id]} />
              <span>{s.label}</span>
            </li>
          ))}
        </ol>
        <div className="pcard-foot">
          <span className="pcard-dir">
            <Icon name="folder" />
            <span className="mono">{p.dirName}</span>
          </span>
          <span className="num">{ago(p.updated_at)}</span>
        </div>
      </div>
    </a>
  );
}
