/**
 * Step 5 — Voice & Music.
 *
 *   Voice  the clean voice of the cut against its Speech-to-Speech conversion, on one timeline
 *   Music  generate, pick, level
 *   Mix    the real audio stages, measured against the targets
 *
 * The voice track is the winners end to end, before music: exactly what is sent to ElevenLabs.
 * Speech-to-Speech keeps timing, so Original and Converted are a true A/B.
 */
import { useRef, useState } from "react";
import { useStudio, type StepProps } from "../../app/studio.tsx";
import { Fold, PageHead, Segmented } from "../../components/bits.tsx";
import { STEP_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { AudioRow } from "../../components/Media.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { WavePlayer, type PlayerState } from "../../components/Waveform.tsx";
import { loadVoices, useVoices } from "../../lib/catalog.ts";
import type { MontageState, ProjectDetail, VoiceStatus } from "../../lib/contract.ts";
import { secs } from "../../lib/format.ts";
import { cutSeconds, stsCredits } from "../../lib/montage.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { useMontage } from "../../lib/useMontage.ts";
import "../../styles/steps/audio.css";
import { MixMeter } from "./MixMeter.tsx";
import { MusicPanel } from "./MusicPanel.tsx";
import { VoicePicker } from "./VoicePicker.tsx";

type Side = "clean" | "converted";

const VOICE_BADGE: Record<VoiceStatus["state"], { text: string; tone: "ok" | "wait" | "" }> = {
  off: { text: "Off", tone: "" },
  missing: { text: "Not converted", tone: "wait" },
  stale: { text: "Out of date", tone: "wait" },
  fresh: { text: "Converted", tone: "ok" },
};

const count = new Intl.NumberFormat("en-US");

function VoiceSection({ d, montage }: { d: ProjectDetail; montage: MontageState | null }) {
  const { file, updateVoice } = useStudio();
  const { project, summary } = d;
  const { voice } = project;
  const sts = voice.sts;
  const credits = useVoices()?.credits ?? null;
  const clean = file(d.montage.voice_clean);
  const converted = file(d.montage.voice_converted);
  const [side, setSide] = useState<Side>(converted?.url && sts.enabled ? "converted" : "clean");
  const shown: Side = side === "converted" && converted?.url ? "converted" : "clean";
  const at = useRef<PlayerState>({ time: 0, playing: false });

  const seconds = cutSeconds(project.sequences);
  const need = stsCredits(seconds);
  const status = montage?.voice ?? null;
  const badge = status ? VOICE_BADGE[status.state] : null;
  const fresh = status?.state === "fresh";
  const blocked = montage?.problem ?? (!sts.voice_id ? "Choose a voice first" : null);
  const fromClip = project.sequences.find((s) => s.takes.some((t) => t.take_id === voice.from_take))?.id ?? null;
  const fromHref = fromClip ? hrefFor({ key: summary.key, step: "clips", sub: fromClip }) : null;

  return (
    <section className="box audio-box" aria-labelledby="voice-title">
      <div className="sec-head">
        <div className="sec-title">
          <span className="tile is-accent" aria-hidden="true">
            <Icon name="mic" />
          </span>
          <h2 id="voice-title">Voice</h2>
          {badge ? (
            <span className={`badge${badge.tone ? ` is-${badge.tone}` : ""}`} title={status?.reason ?? undefined}>
              {badge.tone ? <Icon name={badge.tone === "ok" ? "check" : "clock"} /> : null}
              {badge.text}
            </span>
          ) : null}
        </div>
        <Segmented
          label="Which voice to hear"
          value={shown}
          onChange={setSide}
          options={[
            { value: "clean", label: "Original", icon: "mic" },
            { value: "converted", label: "Converted", icon: "wand", disabled: !converted?.url },
          ]}
        />
      </div>

      <WavePlayer
        key={shown}
        info={shown === "converted" ? converted : clean}
        label={shown === "converted" ? "Converted voice" : "Clean voice"}
        meta={seconds ? secs(seconds) : undefined}
        resume={at.current}
        onState={(state) => {
          at.current = state;
        }}
      />
      {!clean?.url ? <p className="audio-hint">The clean voice is the winners end to end, before music. It is cut the first time the voice is converted or the mix is previewed.</p> : null}
      {status?.state === "stale" && status.reason ? <p className="audio-hint">{status.reason}. Convert it again before building.</p> : null}

      <h3 className="audio-sub">Speech-to-Speech</h3>
      <label className="check">
        <input type="checkbox" checked={sts.enabled} onChange={(e) => void updateVoice({ sts: { enabled: e.target.checked } }, e.target.checked ? "The cut uses the converted voice" : "The cut uses the clips' own voice")} />
        <span>Give the whole cut one ElevenLabs voice</span>
      </label>

      {sts.enabled ? (
        <>
          <VoicePicker sts={sts} />
          <div className="convert">
            <PriceButton
              accent={!fresh}
              icon="mic"
              label={fresh ? "Convert again" : seconds ? `Convert ${secs(seconds)}` : "Convert"}
              disabled={blocked !== null}
              title={blocked ?? undefined}
              specs={blocked ? [] : [{ kind: "voice.convert", project: summary.key, input: fresh ? { force: true } : {} }]}
              onDone={loadVoices}
            />
            <p className="audio-hint num">
              {blocked ? `${blocked}.` : `About ${count.format(need)} credits for ${secs(seconds)} of speech.`}
              {credits ? ` ${count.format(credits.left)} left this period.` : ""}
            </p>
          </div>
        </>
      ) : (
        <p className="audio-hint">Off. The cut keeps the voice the clips were generated with.</p>
      )}

      {voice.ref_file ? (
        <Fold summary="Voice reference" aside={voice.from_take ? <span className="mono">{voice.from_take}</span> : undefined} className="fold-inline">
          <AudioRow
            info={file(voice.ref_file)}
            label="@Audio1"
            meta={
              fromHref ? (
                <a className="ext" href={fromHref} onClick={linkClick(fromHref)}>
                  from <span className="mono">{voice.from_take}</span>
                </a>
              ) : undefined
            }
          />
          <p className="audio-hint">Every clip is generated with this recording as its voice, so the creator sounds the same from clip to clip.</p>
        </Fold>
      ) : null}
    </section>
  );
}

export default function AudioStep({ detail: d }: StepProps) {
  const { file } = useStudio();
  const { project, summary } = d;
  const { montage, error } = useMontage(summary.key, project.updated_at);
  const clipsHref = hrefFor({ key: summary.key, step: "clips" });
  // What the music is previewed against: the voice the cut will carry.
  const heard = file(project.voice.sts.enabled && d.montage.voice_converted ? d.montage.voice_converted : d.montage.voice_clean);

  return (
    <>
      <PageHead icon={STEP_ICON.audio} title="Voice & Music" lead={summary.steps.audio.detail} />

      {montage?.problem ? (
        <div className="notice is-quiet">
          <p>
            <Icon name="clock" /> {montage.problem}.
          </p>
          <a className="btn-ghost" href={clipsHref} onClick={linkClick(clipsHref)}>
            Open Clips
          </a>
        </div>
      ) : null}
      {error && !montage ? <p className="audio-hint">The build state could not be read: {error}</p> : null}

      <div className="audio-stack">
        <VoiceSection d={d} montage={montage} />
        <MusicPanel project={project} projectKey={summary.key} measured={montage?.measured ?? {}} voice={heard} />
        <MixMeter project={project} projectKey={summary.key} montage={montage} mixFile={d.montage.mix} />
      </div>
    </>
  );
}
