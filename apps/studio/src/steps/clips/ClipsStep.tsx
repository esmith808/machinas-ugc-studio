/**
 * Step 4 — Clips: generate takes of each clip, compare them side by side, lock the winner.
 *
 *   clips  |  the selected clip's takes on one transport  |  its recipe
 *
 * Clip 1 sets the voice: locking its winner extracts `@Audio1`, which every other clip speaks
 * in. The clip id in the URL is the selected clip.
 */
import { useStudio, type StepProps } from "../../app/studio.tsx";
import { Empty, PageHead } from "../../components/bits.tsx";
import { STEP_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { AudioRow } from "../../components/Media.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import type { ProjectDetail, Sequence } from "../../lib/contract.ts";
import { hrefFor, linkClick, navigate } from "../../lib/router.ts";
import { useActiveJobs } from "../../lib/store.ts";
import { batchBlocker, clipState, isVoiceSource, nextClipToDecide } from "../../lib/wiring.ts";
import "../../styles/steps/clips.css";
import { ClipList } from "./ClipList.tsx";
import { ClipRecipe } from "./ClipRecipe.tsx";
import { CompareStage } from "./CompareStage.tsx";

const VOICE_JOBS = ["voice.extract"] as const;

/** Where the voice stands, said on the clip it matters to. */
function VoiceBanner({ seq, d, first }: { seq: Sequence; d: ProjectDetail; first: boolean }) {
  const { file } = useStudio();
  const { project, summary } = d;
  const extracting = useActiveJobs(summary.key, VOICE_JOBS).length > 0;
  const voice = project.voice;

  if (!first) {
    const blocker = batchBlocker(project);
    const source = project.sequences[0];
    if (!blocker || seq.audio_ref !== "voice" || !source) return null;
    const href = hrefFor({ key: summary.key, step: "clips", sub: source.id });
    return (
      <div className="notice is-quiet">
        <p>
          <Icon name="mic" /> {blocker}.
        </p>
        <a className="btn-ghost" href={href} onClick={linkClick(href)}>
          Open Clip 1
        </a>
      </div>
    );
  }

  const winner = seq.takes.find((t) => t.picked);
  if (!winner) {
    return (
      <div className="notice is-quiet">
        <p>
          <Icon name="mic" /> Clip 1 sets the voice. Lock its winner and every other clip speaks in that voice as <span className="mono">@Audio1</span>.
        </p>
      </div>
    );
  }
  if (voice.ref_file && voice.from_take === winner.take_id) {
    return (
      <div className="voice-ref box">
        <AudioRow info={file(voice.ref_file)} label="Voice reference · @Audio1" meta={`from ${voice.from_take}`} />
      </div>
    );
  }
  return (
    <div className="notice">
      <p>
        <Icon name="mic" /> {extracting ? "Extracting the voice from the winner…" : voice.ref_file ? `The voice reference is from ${voice.from_take ?? "an earlier take"}, not this winner.` : "The winner is locked but its voice has not been extracted yet."}
      </p>
      {extracting ? null : <PriceButton icon="mic" label={voice.ref_file ? "Use this winner's voice" : "Extract voice"} specs={[{ kind: "voice.extract", project: summary.key, input: { take_id: winner.take_id } }]} />}
    </div>
  );
}

export default function ClipsStep({ detail: d, sub }: StepProps) {
  const { project, summary } = d;
  const clips = project.sequences;
  // The clip in the URL, else the first one that still needs a decision.
  const active = clips.find((s) => s.id === sub) ?? clips.find((s) => clipState(s) !== "won") ?? clips[0] ?? null;
  const c = summary.counts;
  const go = (id: string) => navigate(hrefFor({ key: summary.key, step: "clips", sub: id }), true);

  if (!active) {
    const script = hrefFor({ key: summary.key, step: "script" });
    return (
      <>
        <PageHead icon={STEP_ICON.clips} title="Clips" lead="No clips yet." />
        <Empty icon="layers" title="No clips planned">
          <p>
            Clips come from the script: one row there is one clip here.{" "}
            <a href={script} onClick={linkClick(script)}>
              Write the script
            </a>
          </p>
        </Empty>
      </>
    );
  }

  const index = clips.indexOf(active);
  const first = isVoiceSource(project, active.id);
  return (
    <>
      <PageHead icon={STEP_ICON.clips} title="Clips" lead={<>{c.sequences_picked} of {c.sequences} clips have a winner · {c.takes_completed} of {c.takes} takes ready
            {c.takes_in_flight ? ` · ${c.takes_in_flight} in flight` : ""}</>} leadClass="num" />

      <div className="studio-cols">
        <ClipList project={project} projectKey={summary.key} selected={active.id} onSelect={go} />

        <section className="stage" aria-label={`Takes of clip ${index + 1}`}>
          <div className="stage-head">
            <div>
              <h2>
                Clip {index + 1}
                {active.title ? ` · ${active.title}` : ""}
              </h2>
              {active.visual ? <p className="stage-lead">{active.visual}</p> : null}
            </div>
          </div>
          <VoiceBanner seq={active} d={d} first={first} />
          <CompareStage
            key={active.id}
            seq={active}
            d={d}
            onLocked={() => {
              const next = nextClipToDecide(clips, active.id);
              if (next) go(next);
            }}
          />
        </section>

        <ClipRecipe seq={active} d={d} isVoiceSource={first} />
      </div>
    </>
  );
}
