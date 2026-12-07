/**
 * The cut on one time axis: the clips, the captions, the sound, and one keyframe per clip.
 * It is for reading and seeking: click anywhere to move the player. Trims stay in Clips.
 */
import { useStudio } from "../../app/studio.tsx";
import { Fold } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Waveform } from "../../components/Waveform.tsx";
import type { MontageTimeline, ProjectDetail, Sequence, Take } from "../../lib/contract.ts";
import { clock, modelLabel, secs } from "../../lib/format.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { type Store, useStore } from "../../lib/store.ts";

export interface Segment {
  clip: Sequence;
  winner: Take | null;
  /** Seconds of the winner that go into the cut; 0 with no winner. */
  kept: number;
  /** Where the segment starts in the cut. */
  at: number;
}

/** The winners in clip order, with each one's kept length and start time in the cut. */
export function cutSegments(clips: Sequence[]): Segment[] {
  let at = 0;
  return clips.map((clip) => {
    const winner = clip.takes.find((t) => t.picked) ?? null;
    const full = winner?.duration_s ?? 0;
    const kept = winner ? Math.max(0, (winner.out_s ?? full) - (winner.in_s ?? 0)) : 0;
    const segment = { clip, winner, kept, at };
    at += kept;
    return segment;
  });
}

const pct = (n: number) => `${Math.min(100, Math.max(0, n * 100)).toFixed(3)}%`;

function Playhead({ time, total }: { time: Store<number>; total: number }) {
  const t = useStore(time);
  return <span className="tl-head" style={{ left: pct(total ? t / total : 0) }} />;
}

export function Timeline({
  d,
  timeline,
  time,
  onSeek,
  onFrame,
}: {
  d: ProjectDetail;
  /** The timeline the preview draws; null until the project has been built once. */
  timeline: MontageTimeline | null;
  time: Store<number>;
  onSeek: (t: number) => void;
  /** Open a keyframe full size. */
  onFrame: (file: string) => void;
}) {
  const { file } = useStudio();
  const { project, summary, montage } = d;
  const segments = cutSegments(project.sequences);
  const planned = segments.reduce((n, s) => n + s.kept, 0);
  const blocks = timeline ? timeline.clips : segments.filter((s) => s.kept > 0).map((s) => ({ id: s.clip.id, start: s.at, dur: s.kept }));
  const total = timeline?.duration ?? planned;
  const sound = file(montage.mix ?? montage.voice_converted ?? montage.voice_clean);
  const soundName = montage.mix ? "Mix" : montage.voice_converted ? "Converted voice" : "Clean voice";

  const seekAt = (e: React.PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width) onSeek(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * total);
  };

  return (
    <div className="timeline">
      {total > 0 ? (
        <div className="tl" role="group" aria-label="The cut on a time axis">
          <span className="tl-label">Clips</span>
          <div className="tl-lane tl-clips">
            {blocks.map((b, i) => {
              const winner = segments.find((s) => s.clip.id === b.id)?.winner ?? null;
              return (
                <button key={b.id} type="button" style={{ flexGrow: b.dur }} onClick={() => onSeek(b.start)} title={`${b.id} · ${secs(b.dur)}${winner ? ` · ${winner.take_id}` : ""}`}>
                  <b>C{i + 1}</b>
                  {winner ? <span>{modelLabel(winner.model)}</span> : null}
                </button>
              );
            })}
          </div>

          <span className="tl-label">Captions</span>
          <div className="tl-lane tl-caps" onPointerDown={seekAt}>
            {timeline?.captions.map((c, i) => (
              <span key={i} style={{ left: pct(c.start / total), width: pct((c.end - c.start) / total) }} />
            ))}
            {!timeline ? <em>Timed by the first build</em> : null}
          </div>

          <span className="tl-label">Sound</span>
          <div className="tl-lane tl-sound">{sound?.url ? <Waveform info={sound} label={`${soundName} of the cut`} onSeek={(fraction) => onSeek(fraction * total)} /> : <em>No voice track yet</em>}</div>

          <span className="tl-label">Beats</span>
          <div className="tl-lane tl-beats">
            {blocks.map((b, i) => {
              const frame = montage.verify_frames[i];
              const url = file(frame)?.url;
              return (
                <span key={b.id} style={{ flexGrow: b.dur }}>
                  {frame && url ? (
                    <button type="button" onClick={() => onFrame(frame)} title={`Keyframe of clip ${i + 1}`} aria-label={`Open the keyframe of clip ${i + 1}`}>
                      <img src={url} alt="" loading="lazy" decoding="async" />
                    </button>
                  ) : null}
                </span>
              );
            })}
          </div>

          <div className="tl-over" aria-hidden="true">
            <Playhead time={time} total={total} />
          </div>
        </div>
      ) : null}

      <Fold summary="Cut list" aside={<span className="num">{total > 0 ? `${secs(total)} · ` : ""}{summary.counts.sequences_picked} of {summary.counts.sequences} winners</span>} defaultOpen={total === 0}>
        <div className="table-box">
          <table>
            <thead>
              <tr>
                <th>Clip</th>
                <th>Starts</th>
                <th>Winner</th>
                <th>Kept</th>
                <th>Trim</th>
              </tr>
            </thead>
            <tbody>
              {segments.map(({ clip, winner, kept, at }) => {
                const href = hrefFor({ key: summary.key, step: "clips", sub: clip.id });
                const trimmed = winner && (winner.in_s !== null || winner.out_s !== null);
                return (
                  <tr key={clip.id} className={winner ? undefined : "is-open"}>
                    <td>
                      <a className="ext" href={href} onClick={linkClick(href)}>
                        <span className="mono">{clip.id}</span>
                        {clip.title ? <span className="timeline-title">{clip.title}</span> : null}
                      </a>
                    </td>
                    <td className="num">{winner ? clock(at) : "–"}</td>
                    <td>
                      {winner ? (
                        <span className="mono">{winner.take_id}</span>
                      ) : (
                        <span className="timeline-open">
                          <Icon name="clock" />
                          No winner
                        </span>
                      )}
                    </td>
                    <td className="num">{winner ? secs(kept) : "–"}</td>
                    <td className="num">{trimmed ? `${clock(winner.in_s ?? 0)} → ${clock(winner.out_s ?? winner.duration_s)}` : winner ? "Full take" : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
            {planned > 0 ? (
              <tfoot>
                <tr>
                  <td colSpan={3}>Total</td>
                  <td className="num">{secs(planned)}</td>
                  <td />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </Fold>
    </div>
  );
}
