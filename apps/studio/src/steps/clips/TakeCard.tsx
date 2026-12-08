/**
 * One take of a clip, twice: `TakeCard` is its tile on the compare stage (video, model, price,
 * QA badge), and `TakePanel` is everything about the take being listened to (lock winner,
 * trims, note, QA check, prompt).
 */
import { useCallback, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { CopyButton, Fold, ModelBadge } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { type Source, VideoFrame } from "../../components/Media.tsx";
import { NoteField } from "../../components/NoteField.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import type { Provider, Sequence, Take } from "../../lib/contract.ts";
import { modelLabel, secs, STATUS_LABEL, usd } from "../../lib/format.ts";
import { TrimControls } from "./TrimControls.tsx";

export type VideoMap = Map<string, HTMLVideoElement>;

const PROVIDER_LABEL: Record<Provider, string> = { vidlab: "VidLab", kie: "Kie.ai", higgsfield: "Higgsfield" };

export function QaPill({ score }: { score: number | null }) {
  return (
    <span className={`qa${score === null ? " is-none" : ""}`} title="QA score: a suggestion, never a decision">
      <Icon name="spark" />
      {score === null ? (
        "Unscored"
      ) : (
        <>
          QA <b className="num">{Math.round(score)}</b>
        </>
      )}
    </span>
  );
}

export function StatusOverlay({ take }: { take: Take }) {
  if (take.status === "completed") return null;
  const waiting = take.status === "queued" || take.status === "running";
  return (
    <div className={`frame-status${waiting ? " is-wait" : ""}`}>
      {waiting ? <Icon name="clock" className={take.status === "running" ? "spin-slow" : undefined} /> : <Icon name="x" />}
      <span>{STATUS_LABEL[take.status]}</span>
    </div>
  );
}

/** What a take cost: VidLab's exact price, else the credits a v1 take recorded. */
export function takePrice(take: Pick<Take, "price_usd" | "credits"> & Partial<Pick<Take, "provider">>): string | null {
  return take.price_usd !== null ? (take.provider === "kie" ? "≈" : "") + usd(take.price_usd) : take.credits ? `${take.credits} cr` : null;
}

function takeStats(take: Take): string {
  return [secs(take.duration_s), take.fps ? `${Number(take.fps.toFixed(2))}fps` : null, take.has_audio === false ? "no audio" : take.has_audio ? "audio" : null, takePrice(take)].filter(Boolean).join(" · ");
}

export function TakeCard({
  take,
  index,
  aspect,
  prefer,
  focused,
  dimmed,
  muted,
  videos,
  onFocus,
  onTime,
  onEnded,
}: {
  take: Take;
  /** Its place in the row: the key (1–4) that puts the sound on it. */
  index: number;
  aspect: string;
  prefer: Source;
  /** The take being listened to. */
  focused: boolean;
  /** Another take of this clip is the winner. */
  dimmed: boolean;
  muted: boolean;
  videos: VideoMap;
  onFocus: () => void;
  onTime: (takeId: string, el: HTMLVideoElement) => void;
  onEnded: (takeId: string) => void;
}) {
  const { file } = useStudio();
  const setRef = useCallback(
    (el: HTMLVideoElement | null) => {
      if (el) videos.set(take.take_id, el);
      else videos.delete(take.take_id);
    },
    [videos, take.take_id],
  );
  const price = takePrice(take);

  return (
    <li className={`take-tile${focused ? " is-focus" : ""}${take.picked ? " is-winner" : ""}${dimmed ? " is-rest" : ""}`}>
      <div className="take-frame" onClick={onFocus}>
        <VideoFrame
          proxy={file(take.proxy_file)}
          raw={file(take.file)}
          prefer={prefer}
          aspect={aspect}
          videoRef={setRef}
          controls={false}
          muted={muted}
          label={`Take ${take.take_id}, ${modelLabel(take.model)}`}
          onTimeUpdate={(el) => onTime(take.take_id, el)}
          onEnded={() => onEnded(take.take_id)}
          overlay={
            <>
              <StatusOverlay take={take} />
              {take.picked ? (
                <span className="frame-win">
                  <Icon name="trophy" />
                  Winner
                </span>
              ) : null}
            </>
          }
        />
      </div>
      <button type="button" className="take-pick" aria-pressed={focused} aria-keyshortcuts={index < 4 ? String(index + 1) : undefined} onClick={onFocus} title="Listen to this take">
        {index < 4 ? <kbd>{index + 1}</kbd> : null}
        <ModelBadge model={take.model} />
        {price ? <span className="take-price num">{price}</span> : null}
        <QaPill score={take.qa_score} />
      </button>
    </li>
  );
}

export function TakePanel({
  seq,
  take,
  projectKey,
  playhead,
  getVideo,
  onPlayTrim,
  onLock,
}: {
  seq: Sequence;
  take: Take;
  projectKey: string;
  playhead: number;
  getVideo: () => HTMLVideoElement | undefined;
  onPlayTrim: () => void;
  onLock: () => Promise<void>;
}) {
  const { file, updateTake } = useStudio();
  const [busy, setBusy] = useState(false);
  const raw = file(take.file);
  const proxy = file(take.proxy_file);
  const done = take.status === "completed";

  const lock = async () => {
    setBusy(true);
    await onLock();
    setBusy(false);
  };

  return (
    <div className="take-panel">
      <div className="take-panel-head">
        <button type="button" className={`pick${take.picked ? " is-on" : ""}`} aria-pressed={take.picked} aria-keyshortcuts="W" disabled={busy || (!done && !take.picked)} onClick={lock} title={done ? undefined : `This take is ${STATUS_LABEL[take.status].toLowerCase()}`}>
          <Icon name={take.picked ? "check" : "lock"} />
          {take.picked ? "Winner locked · unlock" : "Lock winner"}
          <kbd>W</kbd>
        </button>
        <div className="take-id">
          <span className="mono">{take.take_id}</span>
          <span className="take-stats num">{takeStats(take)}</span>
        </div>
      </div>

      {done ? <TrimControls seq={seq} take={take} getVideo={getVideo} playhead={playhead} onPlayTrim={onPlayTrim} /> : null}

      <NoteField value={take.note} onSave={(note) => updateTake(seq.id, take.take_id, { note })} label={`Note for ${take.take_id}`} />

      <Fold summary="QA" aside={<QaPill score={take.qa_score} />} className="fold-inline" defaultOpen={Boolean(take.qa_notes)}>
        {take.qa_notes ? <p className="card-note qa-notes">{take.qa_notes}</p> : <p className="prompt-note">A text model watches frames of the take and reads what it says against the script. It suggests; only you lock.</p>}
        {done ? <PriceButton icon="spark" label={take.qa_score === null ? "Check this take" : "Check again"} specs={[{ kind: "assist.qa", project: projectKey, input: { seq_id: seq.id, take_id: take.take_id } }]} /> : null}
      </Fold>

      <Fold summary="Prompt & params" className="fold-inline">
        <div className="code-box">
          <div className="code-head">
            <span>Prompt</span>
            <CopyButton text={take.prompt} label="Copy" />
          </div>
          <pre className="code-body">{take.prompt || "—"}</pre>
        </div>
        {take.params && Object.keys(take.params).length ? (
          <div className="code-box">
            <div className="code-head">
              <span>Params</span>
              <CopyButton text={JSON.stringify(take.params, null, 2)} label="Copy" />
            </div>
            <pre className="code-body">{JSON.stringify(take.params, null, 2)}</pre>
          </div>
        ) : null}
        <dl className="kv">
          <div>
            <dt>Provider</dt>
            <dd>{PROVIDER_LABEL[take.provider]}</dd>
          </div>
          <div>
            <dt>Job</dt>
            <dd className="mono">{take.job_id ?? "–"}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{STATUS_LABEL[take.status]}</dd>
          </div>
        </dl>
        <div className="row-tools">
          <CopyButton text={take.take_id} label="Copy ID" />
          <CopyButton text={proxy?.abs ?? raw?.abs} label="Copy path" icon="file" />
          {raw?.url ? (
            <a className="btn-ghost" href={raw.url} target="_blank" rel="noopener" title={raw.abs}>
              <Icon name="external" />
              Raw file
            </a>
          ) : null}
        </div>
      </Fold>
    </div>
  );
}
