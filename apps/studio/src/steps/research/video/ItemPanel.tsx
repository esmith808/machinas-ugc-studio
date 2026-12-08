/**
 * The analysis panel beside the vertical player. Top to bottom:
 *
 *   1. Transcript               the spoken words with timestamps; click one to seek.
 *                               One click transcribes on this machine (free) when there is none.
 *   2. Script & Visual Analysis "what's happening", beat by beat: hook, visual action,
 *                               pacing, product integration. One priced click when there is none.
 *   3. Strengths                why it worked, with the lift and engagement behind it.
 *   4. Save to the project Moodboard.
 *
 * Captions, transcripts and model output are other people's words: rendered as text only.
 */
import { useEffect, useMemo, useState } from "react";
import { METRIC_ICON, PLATFORM_ICON } from "../../../components/glyphs.ts";
import { Icon, type IconName } from "../../../components/Icon.tsx";
import { PriceButton } from "../../../components/PriceButton.tsx";
import { api } from "../../../lib/api.ts";
import type { ItemAnalysis, JobSpecBody, LibraryItem, LibraryItemDetail, Transcript } from "../../../lib/contract.ts";
import { compact, liftText, mmss } from "../../../lib/format.ts";
import { LiftBadge, liftBreakdown } from "./LiftBadge.tsx";
import { METRIC_LABEL, shownMetrics, type Skin } from "./skins.ts";

/** The segment (or beat) being spoken at `time`, by index; -1 before the first. */
export function activeAt(spans: ReadonlyArray<{ start: number; end: number }>, time: number): number {
  for (let i = spans.length - 1; i >= 0; i--) if (time >= spans[i]!.start) return time <= spans[i]!.end + 0.25 || i === spans.length - 1 ? i : -1;
  return -1;
}

/** A panel section's heading: its icon tile, its name, and what made it. */
function SecHead({ id, icon, title, meta }: { id?: string; icon: IconName; title: string; meta?: string | null }) {
  return (
    <div className="ip-sec-head">
      <span className="tile is-sm is-accent" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <h3 id={id}>{title}</h3>
      {meta ? <span className="ip-meta">{meta}</span> : null}
    </div>
  );
}

function Note({ icon, title, children }: { icon: IconName; title: string; children: string }) {
  return (
    <div className="ip-note">
      <h4>
        <Icon name={icon} />
        {title}
      </h4>
      <p>{children}</p>
    </div>
  );
}

function TranscriptBlock({ transcript, time, onSeek }: { transcript: Transcript; time: number; onSeek: (t: number) => void }) {
  const at = activeAt(transcript.segments, time);
  if (!transcript.segments.length) return <p className="ip-text">{transcript.text || "No speech was detected in this video."}</p>;
  return (
    <ol className="ip-lines">
      {transcript.segments.map((seg, i) => (
        <li key={`${seg.start}-${i}`} className={i === at ? "is-now" : undefined}>
          <button type="button" className="ip-time num" onClick={() => onSeek(seg.start)} title="Play from here">
            {mmss(seg.start)}
          </button>
          <span>{seg.text}</span>
        </li>
      ))}
    </ol>
  );
}

export function AnalysisBlock({ analysis, time, onSeek }: { analysis: ItemAnalysis; time: number; onSeek: (t: number) => void }) {
  const at = activeAt(
    analysis.beats.map((b) => ({ start: b.start_s, end: b.end_s })),
    time,
  );
  return (
    <>
      {analysis.summary ? <p className="ip-text">{analysis.summary}</p> : null}
      {analysis.hook ? <Note icon="bulb" title="Hook">{analysis.hook}</Note> : null}
      <h4 className="ip-sub">
        <Icon name="film" />
        What's happening
      </h4>
      <ol className="ip-beats">
        {analysis.beats.map((beat, i) => (
          <li key={`${beat.start_s}-${i}`} className={i === at ? "is-now" : undefined}>
            <div className="ip-beat-head">
              <button type="button" className="ip-time num" onClick={() => onSeek(beat.start_s)} title="Play from here">
                {mmss(beat.start_s)}–{mmss(beat.end_s)}
              </button>
              <span className="kind">{beat.label}</span>
            </div>
            {beat.visual ? (
              <p>
                <span className="ip-tag">
                  <Icon name="eye" />
                  Shown
                </span>
                {beat.visual}
              </p>
            ) : null}
            {beat.spoken ? (
              <p>
                <span className="ip-tag">
                  <Icon name="mic" />
                  Said
                </span>
                {beat.spoken}
              </p>
            ) : null}
            {beat.purpose ? (
              <p className="ip-why">
                <span className="ip-tag">
                  <Icon name="target" />
                  Why
                </span>
                {beat.purpose}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
      {analysis.pacing ? <Note icon="gauge" title="Pacing">{analysis.pacing}</Note> : null}
      {analysis.product_integration ? <Note icon="box" title="Product integration">{analysis.product_integration}</Note> : null}
    </>
  );
}

export function ItemPanel({
  item,
  skin,
  project,
  saved,
  time,
  onSeek,
  onSave,
}: {
  item: LibraryItem;
  skin: Skin;
  project: string;
  saved: boolean;
  /** Where the player is, in seconds: the line being spoken is marked. */
  time: number;
  onSeek: (t: number) => void;
  onSave: () => void;
}) {
  const [detail, setDetail] = useState<LibraryItemDetail | null>(null);

  // Refetch when the item changes, and when its transcript or analysis lands.
  useEffect(() => {
    let live = true;
    setDetail((prev) => (prev?.item.id === item.id ? prev : null));
    void api
      .libraryItem(item.id)
      .then((next) => {
        if (live) setDetail(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [item.id, item.has_transcript, item.has_analysis]);

  const transcript = detail?.item.id === item.id ? detail.transcript : null;
  const analysis = detail?.item.id === item.id ? detail.analysis : null;
  const loaded = detail?.item.id === item.id;
  const input = useMemo(() => ({ item_id: item.id }), [item.id]);
  const transcribe = useMemo<JobSpecBody[]>(() => [{ kind: "library.transcribe", project, input }], [project, input]);
  const analyse = useMemo<JobSpecBody[]>(() => [{ kind: "assist.teardown", project, input }], [project, input]);
  const metrics = shownMetrics(skin, item);
  const lift = liftText(item.creator_lift, item.lift_estimated);

  return (
    <aside className="ip" aria-label="Analysis">
      <header className="ip-head">
        <span className="tile is-lg" aria-hidden="true">
          <Icon name={PLATFORM_ICON[item.platform]} />
        </span>
        <div className="ip-who">
          <span className="ip-author">{item.author ?? "Unknown creator"}</span>
          <span className="ip-followers num">
            <Icon name="users" />
            {item.author_followers ? `${compact(item.author_followers)} followers` : "followers unknown"}
          </span>
        </div>
        <button type="button" className={`btn-plain ip-save${saved ? " is-on" : ""}`} aria-pressed={saved} onClick={onSave} title={saved ? "Saved to the Structure board. Press S to remove." : "Save to the project Moodboard (Structure board) · S"}>
          <Icon name={saved ? "check" : "bookmark"} />
          {saved ? "Saved" : "Save"}
          <kbd>S</kbd>
        </button>
      </header>

      <dl className="ip-metrics">
        {metrics.map(({ key, value }) => (
          <div key={key}>
            <dt>
              <Icon name={METRIC_ICON[key]} />
              {METRIC_LABEL[key]}
            </dt>
            <dd className="num">{compact(value)}</dd>
          </div>
        ))}
        {item.duration_s ? (
          <div>
            <dt>
              <Icon name={METRIC_ICON.length} />
              Length
            </dt>
            <dd className="num">{mmss(item.duration_s)}</dd>
          </div>
        ) : null}
      </dl>

      <section className="ip-sec" aria-labelledby="ip-transcript">
        <SecHead id="ip-transcript" icon="lines" title="Transcript" meta={transcript?.language} />
        {transcript ? (
          <TranscriptBlock transcript={transcript} time={time} onSeek={onSeek} />
        ) : loaded ? (
          <div className="ip-ask">
            <p>Not transcribed yet. Runs on this machine with Whisper.</p>
            <PriceButton specs={transcribe} label="Transcribe" icon="mic" />
          </div>
        ) : (
          <span className="skeleton ip-skel" />
        )}
      </section>

      <section className="ip-sec" aria-labelledby="ip-analysis">
        <SecHead id="ip-analysis" icon="spark" title="Script & Visual Analysis" meta={analysis?.model} />
        {analysis ? (
          <AnalysisBlock analysis={analysis} time={time} onSeek={onSeek} />
        ) : loaded ? (
          <div className="ip-ask">
            <p>What's happening, beat by beat: hook, visual action, pacing and product integration. A model reads the transcript and eight frames.</p>
            <PriceButton specs={analyse} label="Analyze" icon="spark" />
          </div>
        ) : (
          <span className="skeleton ip-skel" />
        )}
      </section>

      <section className="ip-sec" aria-labelledby="ip-strengths">
        <SecHead id="ip-strengths" icon="zap" title="Strengths" />
        <div className="ip-signals">
          <LiftBadge item={item} />
          {item.outlier_score !== null ? (
            <span className="badge num" title="Outlier score, 0 to 100: lift, engagement and reach, eased by age">
              <Icon name="target" />
              Outlier {item.outlier_score}
            </span>
          ) : null}
          {item.engagement_rate !== null ? (
            <span className="badge num" title="Weighted likes, comments, shares and saves per view">
              <Icon name="heart" />
              {(item.engagement_rate * 100).toFixed(1)}% engaged
            </span>
          ) : null}
        </div>
        {lift ? <p className="ip-lift num">{liftBreakdown(item)}</p> : null}
        {analysis ? (
          <ul className="ip-strengths">
            {analysis.strengths.map((s, i) => (
              <li key={i}>
                <Icon name="checkCircle" />
                <span>{s}</span>
              </li>
            ))}
          </ul>
        ) : loaded ? (
          <p className="ip-hint">Analyze the video to see why it worked.</p>
        ) : null}
      </section>

      {/* A stranger's caption: text only. */}
      {item.caption ? (
        <section className="ip-sec">
          <SecHead icon="comment" title="Caption" />
          <p className="ip-text ip-caption">{item.caption}</p>
        </section>
      ) : null}

      <a className="ext card-source" href={item.canonical_url} target="_blank" rel="noopener noreferrer">
        <span>Open the original on {skin.platform === "ig" ? "Instagram" : "TikTok"}</span>
        <Icon name="external" />
      </a>
    </aside>
  );
}
