/**
 * The mix, measured: "Preview mix" runs the real audio stages (seconds, free) and reports the
 * integrated loudness and true peak against the project's targets, with a tick or the miss.
 */
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { WavePlayer } from "../../components/Waveform.tsx";
import type { MontageState, Project } from "../../lib/contract.ts";
import { levelVerdict, lufsText, meterPosition, MIX_STAGES } from "../../lib/montage.ts";

const db = (n: number) => `${n.toFixed(1).replace("-", "−")} dBTP`;

function Meter({ label, value, target, ok, text, targetText }: { label: string; value: number; target: number; ok: boolean; text: string; targetText: string }) {
  return (
    <div className={`meter${ok ? " is-ok" : " is-miss"}`}>
      <div className="meter-head">
        <span>{label}</span>
        <span className="meter-value num">
          {text}
          <Icon name={ok ? "check" : "clock"} />
          <span className="sr-only">{ok ? "on target" : "off target"}</span>
        </span>
      </div>
      <div className="meter-track" aria-hidden="true">
        <span className="meter-fill" style={{ width: `${meterPosition(value) * 100}%` }} />
        <span className="meter-target" style={{ left: `${meterPosition(target) * 100}%` }} />
      </div>
      <p className="meter-note num">target {targetText}</p>
    </div>
  );
}

export function MixMeter({ project, projectKey, montage, mixFile }: { project: Project; projectKey: string; montage: MontageState | null; mixFile: string | null }) {
  const { file } = useStudio();
  const { edit, music, voice } = project;
  const audio = montage?.stages.find((s) => s.id === "audio");
  // A cut built before Studio measured its mix still has a measured master, made from that mix.
  const onMaster = !montage?.measured.mix && audio?.state === "cached" ? (montage?.measured.final ?? null) : null;
  const mix = montage?.measured.mix ?? onMaster;
  const verdict = mix ? levelVerdict(mix, edit) : null;
  const waitsForVoice = voice.sts.enabled && montage !== null && montage.voice.state !== "fresh";
  const blocked = montage?.problem ?? (waitsForVoice ? "Convert the voice first: the mix is made from it" : null);
  const bed = music.tracks.some((t) => t.picked);

  return (
    <section className="box audio-box" aria-labelledby="mix-title">
      <div className="sec-head">
        <div className="sec-title">
          <Icon name="volume" />
          <h2 id="mix-title">Mix</h2>
          <span className="sec-meta">{!mix ? "Not measured yet" : onMaster ? "Measured on the built master" : audio?.state === "cached" ? "Measured, up to date" : "Measured before the last change"}</span>
        </div>
        <PriceButton icon="volume" label="Preview mix" disabled={!montage || blocked !== null} title={blocked ?? "Runs the real audio stages on this machine and measures the result"} specs={montage && !blocked ? [{ kind: "montage.build", project: projectKey, input: { stages: [...MIX_STAGES] } }] : []} />
      </div>

      {blocked ? <p className="audio-hint">{blocked}.</p> : null}

      {mix && verdict ? (
        <div className="meters">
          <Meter label="Integrated" value={mix.lufs} target={edit.final_lufs} ok={verdict.lufs} text={lufsText(mix.lufs)} targetText={lufsText(edit.final_lufs)} />
          <Meter label="True peak" value={mix.tp} target={edit.final_tp} ok={verdict.tp} text={db(mix.tp)} targetText={`at most ${db(edit.final_tp)}`} />
        </div>
      ) : null}

      {mixFile ? <WavePlayer info={file(mixFile)} label="Mix" meta={audio?.state === "stale" ? "before the last change" : undefined} /> : null}

      <dl className="facts is-tight">
        <div>
          <dt>Voice</dt>
          <dd className="num">{lufsText(edit.voice_lufs)}</dd>
        </div>
        <div>
          <dt>Music bed</dt>
          <dd className="num">{bed ? lufsText(music.bgm_lufs) : "None"}</dd>
        </div>
        <div>
          <dt>Final</dt>
          <dd className="num">{lufsText(edit.final_lufs)}</dd>
        </div>
        <div>
          <dt>Peak limit</dt>
          <dd className="num">{db(edit.final_tp)}</dd>
        </div>
      </dl>
    </section>
  );
}
