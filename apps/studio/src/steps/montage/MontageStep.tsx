/**
 * Step 6 — Montage & Export.
 *
 *   the 9:16 preview  |  Captions · Overlay · Export, and the build
 *   the cut on a time axis: clips, captions, sound, beat keyframes
 *
 * The preview plays the winners end to end with the captions drawn live by the real overlay
 * template, so a caption edit shows before anything is built. "Final cut" plays the master.
 */
import { useMemo, useRef, useState } from "react";
import { useStudio, type StepProps } from "../../app/studio.tsx";
import { Empty, Fold, PageHead, Segmented } from "../../components/bits.tsx";
import { STEP_ICON } from "../../components/glyphs.ts";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { DocViewer } from "../../components/DocViewer.tsx";
import { Lightbox } from "../../components/Lightbox.tsx";
import { pickSource } from "../../components/Media.tsx";
import { PhoneFrame } from "../../components/PhoneFrame.tsx";
import type { FileInfo } from "../../lib/contract.ts";
import { previewTimeline } from "../../lib/montage.ts";
import { createStore, type Store } from "../../lib/store.ts";
import { useMontage } from "../../lib/useMontage.ts";
import "../../styles/steps/montage.css";
import { ExportGallery, useProjectExports } from "./NamedExports.tsx";
import { BuildPanel, ExportPanel } from "./BuildPanel.tsx";
import { CaptionEditor, OverlayCards } from "./CaptionEditor.tsx";
import { CutPreview, type PlayerHandle } from "./OverlayPreview.tsx";
import { Timeline } from "./Timeline.tsx";

type Tab = "captions" | "overlay" | "export";
type View = "preview" | "final";
type VoiceTrack = "elevenlabs" | "default";

const TABS: ReadonlyArray<{ value: Tab; label: string; icon: IconName }> = [
  { value: "captions", label: "Captions", icon: "captions" },
  { value: "overlay", label: "Overlay", icon: "layers" },
  { value: "export", label: "Export", icon: "upload" },
];

/** The built master, with seamless A/B switching between ElevenLabs voice and default model voice. */
function FinalPlayer({
  proxy,
  raw,
  defaultVoiceProxy,
  time,
  handle,
  guides,
  label,
}: {
  proxy: FileInfo | null;
  raw: FileInfo | null;
  defaultVoiceProxy: FileInfo | null;
  time: Store<number>;
  handle: React.RefObject<PlayerHandle | null>;
  guides: boolean;
  label: string;
}) {
  const [voiceTrack, setVoiceTrack] = useState<VoiceTrack>("elevenlabs");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeek = useRef<{ t: number; play: boolean } | null>(null);

  const elSource = pickSource(proxy, raw, "proxy").info;
  const hasDefault = Boolean(defaultVoiceProxy?.url);
  const activeTrack: VoiceTrack = voiceTrack === "default" && hasDefault ? "default" : "elevenlabs";
  const activeUrl = activeTrack === "default" ? defaultVoiceProxy?.url : elSource?.url;

  function switchTrack(next: VoiceTrack) {
    if (next === activeTrack) return;
    const el = videoRef.current;
    if (el) {
      pendingSeek.current = { t: el.currentTime || 0, play: !el.paused };
    }
    setVoiceTrack(next);
  }

  return (
    <div className="preview">
      {hasDefault ? (
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}>
          <Segmented
            label="Voice track"
            value={activeTrack}
            onChange={switchTrack}
            options={[
              { value: "elevenlabs", label: "ElevenLabs voice", icon: "mic" },
              { value: "default", label: "Default model voice", icon: "volume" },
            ]}
          />
        </div>
      ) : null}
      <PhoneFrame guides={guides} label={label}>
        {activeUrl ? (
          <video
            key={activeUrl}
            ref={(el) => {
              videoRef.current = el;
              handle.current = el
                ? {
                    seek(t) {
                      el.currentTime = t;
                      time.set(t);
                    },
                  }
                : null;
            }}
            src={activeUrl}
            controls
            playsInline
            preload="metadata"
            aria-label={`${label} (${activeTrack === "elevenlabs" ? "ElevenLabs voice" : "Default model voice"})`}
            onLoadedMetadata={(e) => {
              const p = pendingSeek.current;
              if (!p) return;
              pendingSeek.current = null;
              const v = e.currentTarget;
              if (Number.isFinite(p.t) && p.t > 0 && p.t < (v.duration || Infinity)) {
                v.currentTime = p.t;
              }
              if (p.play) void v.play().catch(() => {});
            }}
            onTimeUpdate={(e) => time.set(e.currentTarget.currentTime)}
            onSeeked={(e) => time.set(e.currentTarget.currentTime)}
          />
        ) : null}
      </PhoneFrame>
    </div>
  );
}

export default function MontageStep({ detail: d }: StepProps) {
  const { file } = useStudio();
  const { project, summary } = d;
  const exports = useProjectExports(summary.key, project.updated_at);
  const { montage, error } = useMontage(summary.key, project.updated_at);
  const time = useRef(createStore(0)).current;
  const handle = useRef<PlayerHandle | null>(null);
  const [tab, setTab] = useState<Tab>("captions");
  const [guides, setGuides] = useState(false);
  const [view, setView] = useState<View>("final");
  const [frame, setFrame] = useState<string | null>(null);
  /** A caption size or height being dragged, shown before it is saved. */
  const [style, setStyle] = useState<{ font_px?: number; y_px?: number } | null>(null);

  const fin = project.final;
  const hasCut = Boolean(fin.raw_file || fin.upscaled_file);
  const raw = file(fin.upscaled_file ?? fin.raw_file);
  // The proxy is made from final.mp4, so it only stands in for that cut.
  const proxy = fin.upscaled_file ? null : file(d.montage.final_proxy);
  const defaultVoiceProxy = file(d.montage.final_raw_proxy);

  const captions = useMemo(() => ({ ...project.edit.captions, ...style }), [project.edit.captions, style]);
  const timeline = useMemo(
    () =>
      montage?.timeline
        ? previewTimeline(montage.timeline, captions, (clipId) => {
            const seq = project.sequences.find((s) => s.id === clipId);
            return seq ? (seq.caption ?? seq.line) : null;
          })
        : null,
    [montage?.timeline, captions, project.sequences],
  );

  // One playable file per cut: the clip's winner as it stands now, proxy first.
  const cuts = montage?.cuts ?? [];
  const sources = cuts.map((cut) => {
    const winner = project.sequences.find((s) => s.id === cut.id)?.takes.find((t) => t.picked);
    return winner ? (pickSource(file(winner.proxy_file), file(winner.file), "proxy").info?.url ?? null) : null;
  });
  const canPreview = Boolean(timeline && cuts.length && montage);
  const shown: View | null = view === "preview" && canPreview ? "preview" : hasCut ? "final" : canPreview ? "preview" : null;
  const seek = (t: number) => handle.current?.seek(t);
  const shownFrame = file(frame);

  return (
    <>
      <PageHead icon={STEP_ICON.montage} title="Montage & Export" lead={summary.steps.montage.detail} />
      {error && !montage ? <p className="cap-note">The build state could not be read: {error}</p> : null}

      <ExportGallery state={exports} />
      <div className="montage-top">
        <div className="montage-stage">
          {canPreview && hasCut ? (
            <Segmented
              label="What the player shows"
              value={shown ?? "preview"}
              onChange={setView}
              options={[
                { value: "preview", label: "Live preview", icon: "eye" },
                { value: "final", label: "Final cut", icon: "checkCircle" },
              ]}
            />
          ) : null}
          {shown === "preview" && timeline && montage ? (
            <CutPreview
              key={`${cuts.map((c) => `${c.id}:${c.t_in}:${c.t_out}`).join("|")}|${montage.overlay.template}`}
              cuts={cuts}
              sources={sources}
              timeline={timeline}
              overlayUrl={montage.overlay.url}
              time={time}
              handle={handle}
              guides={guides}
              label={`${project.title} live preview`}
            />
          ) : shown === "final" ? (
            <FinalPlayer proxy={proxy} raw={raw} defaultVoiceProxy={defaultVoiceProxy} time={time} handle={handle} guides={guides} label={`${project.title} final cut`} />
          ) : (
            <Empty icon="film" title={exports.exports.length ? "Full-project preview" : "Nothing to play yet"}>
              <p>The preview appears once every clip has a winner and the first build has timed the captions.</p>
            </Empty>
          )}
        </div>

        <div className="montage-side box">
          <div className="montage-tabs">
            <Segmented label="Montage panel" value={tab} options={TABS} onChange={setTab} />
          </div>
          <div className="montage-panel">
            {tab === "captions" ? (
              <CaptionEditor project={project} timeline={timeline} time={time} onSeek={seek} guides={guides} onGuides={setGuides} onStyle={setStyle} />
            ) : tab === "overlay" ? (
              <OverlayCards edit={project.edit} template={montage?.overlay.template ?? null} />
            ) : (
              <ExportPanel key={summary.key} d={d} montage={montage} onSaved={exports.refresh} />
            )}
          </div>
          <BuildPanel key={summary.key} d={d} montage={montage} entries={exports.exports} onSaved={exports.refresh} />
        </div>
      </div>

      <section aria-labelledby="timeline-title" className="sec-gap">
        <div className="sec-head">
          <div className="sec-title">
            <span className="tile is-accent" aria-hidden="true">
              <Icon name="scissors" />
            </span>
            <h2 id="timeline-title">The cut</h2>
            <span className="sec-meta num">
              {summary.counts.sequences_picked} of {summary.counts.sequences} winners
            </span>
          </div>
        </div>
        {project.sequences.length ? <Timeline d={d} timeline={timeline} time={time} onSeek={seek} onFrame={setFrame} /> : <p className="empty">No clips yet.</p>}
      </section>

      {d.breakdown ? (
        <Fold summary="breakdown.md" className="sec-gap" aside={<span className="muted">how this ad was made</span>}>
          <DocViewer name="breakdown.md" text={d.breakdown} />
        </Fold>
      ) : null}

      <Lightbox open={Boolean(frame)} title={frame ? `Keyframe of clip ${d.montage.verify_frames.indexOf(frame) + 1}` : ""} onClose={() => setFrame(null)}>
        {shownFrame?.url ? (
          <div className="lb is-single">
            <div className="lb-stage">
              <img src={shownFrame.url} alt="Keyframe full size" />
            </div>
          </div>
        ) : null}
      </Lightbox>
    </>
  );
}
