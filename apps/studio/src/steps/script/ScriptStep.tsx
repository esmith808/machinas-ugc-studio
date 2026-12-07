/**
 * Step 2 — Brief & Script: what the ad says, clip by clip, and whether each line fits its
 * clip at the project's speaking pace.
 *
 * Edits live in a local draft and are saved as one document shortly after typing stops,
 * guarded by a version check: if the project changed elsewhere (an agent, another tab) while
 * a draft was open, nothing is overwritten until the operator chooses.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStudio, type StepProps } from "../../app/studio.tsx";
import { Empty, Fold, PageHead } from "../../components/bits.tsx";
import { STEP_ICON } from "../../components/glyphs.ts";
import { DocViewer } from "../../components/DocViewer.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { Brief } from "../../lib/contract.ts";
import { secs } from "../../lib/format.ts";
import { scriptPace } from "../../lib/pace.ts";
import "../../styles/steps/script.css";
import { BriefForm } from "./BriefForm.tsx";
import { ClipRow } from "./ClipRow.tsx";
import { addClip, adoptIds, draftKey, isDirty, moveClip, removeClip, toDraft, toPatch, type ClipDraft, type ScriptDraft } from "./draft.ts";
import { ScriptPaceBar } from "./PaceMeter.tsx";

export const SAVE_AFTER_MS = 800;

type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";

const SAVE_TEXT: Record<SaveState, string> = { saved: "Saved", dirty: "Unsaved", saving: "Saving", conflict: "Changed elsewhere", error: "Not saved" };

export default function ScriptStep({ detail: d }: StepProps) {
  const { saveScript } = useStudio();
  const { project } = d;
  const [base, setBase] = useState<ScriptDraft>(() => toDraft(project));
  const [draft, setDraft] = useState<ScriptDraft>(base);
  const [state, setState] = useState<SaveState>("saved");
  const [problem, setProblem] = useState<string | null>(null);
  /** The newest values, for the timer and the unmount flush. */
  const now = useRef({ base, draft, state, updatedAt: project.updated_at });
  now.current = { base, draft, state, updatedAt: project.updated_at };

  // The project arrived again (a job finished, an agent wrote, another tab saved).
  const theirs = useMemo(() => toDraft(project), [project]);
  useEffect(() => {
    const { base: b, draft: mine, state: s } = now.current;
    if (s === "saving") return;
    if (draftKey(theirs) === draftKey(b)) {
      // Same script; take counts may have moved.
      if (!isDirty(b, mine)) setDraft((cur) => ({ ...cur, clips: cur.clips.map((c) => ({ ...c, takes: theirs.clips.find((t) => t.id === c.id)?.takes ?? c.takes })) }));
      return;
    }
    if (!isDirty(b, mine)) {
      setBase(theirs);
      setDraft(theirs);
    } else {
      setState("conflict");
      setProblem("The script changed elsewhere while you were editing.");
    }
  }, [theirs]);

  const save = useCallback(
    async (overwrite = false) => {
      const { base: b, draft: sent, updatedAt } = now.current;
      const patch = toPatch(b, sent, overwrite ? undefined : updatedAt);
      if (!patch) {
        setState("saved");
        return;
      }
      setState("saving");
      const res = await saveScript(patch);
      if (res.ok) {
        const saved = toDraft(res.detail.project);
        setBase(saved);
        // Typing that happened during the request stays; the next timer saves it.
        setDraft((cur) => (cur === sent ? saved : adoptIds(cur, sent, saved)));
        setProblem(null);
        setState(now.current.draft === sent ? "saved" : "dirty");
      } else {
        setState(res.conflict ? "conflict" : "error");
        setProblem(res.message);
      }
    },
    [saveScript],
  );

  // Whole-document save, a moment after typing stops.
  useEffect(() => {
    if (state !== "dirty") return;
    const timer = setTimeout(() => void save(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [draft, state, save]);

  // Leaving the step with unsaved edits sends them.
  useEffect(
    () => () => {
      const { base: b, draft: mine, state: s, updatedAt } = now.current;
      const patch = s === "dirty" || s === "error" ? toPatch(b, mine, updatedAt) : null;
      if (patch) void saveScript(patch);
    },
    [saveScript],
  );

  const edit = (next: ScriptDraft) => {
    setDraft(next);
    if (now.current.state !== "conflict") setState(isDirty(now.current.base, next) ? "dirty" : "saved");
  };
  const editBrief = (patch: Partial<Brief>) => edit({ ...draft, brief: { ...draft.brief, ...patch } });
  const editClips = (clips: ClipDraft[]) => edit({ ...draft, clips });

  const loadTheirs = () => {
    setBase(theirs);
    setDraft(theirs);
    setProblem(null);
    setState("saved");
  };

  const pace = draft.brief.pace_wps;
  const totals = scriptPace(draft.clips, pace);
  const target = draft.brief.duration_target_s;

  return (
    <>
      <PageHead icon={STEP_ICON.script} title="Brief & Script" lead={<>{draft.clips.length
              ? `${draft.clips.length} ${draft.clips.length === 1 ? "clip" : "clips"} · ${totals.words} spoken words · est. ${secs(totals.estimate_s)} of speech · ${secs(totals.planned_s, 0)} of clips against a ${secs(target, 0)} target`
              : "No clips written yet"}</>} leadClass="num">
        <span className={`save-state is-${state}`} role="status">
          <Icon name={state === "saved" ? "check" : state === "saving" ? "clock" : state === "dirty" ? "text" : "x"} className={state === "saving" ? "spin-slow" : undefined} />
          {SAVE_TEXT[state]}
        </span>
      </PageHead>

      {state === "conflict" || state === "error" ? (
        <div className="notice" role="alert">
          <p>{problem}</p>
          <div className="row-tools">
            {state === "conflict" ? (
              <>
                <button type="button" className="btn-plain" onClick={loadTheirs}>
                  Load the latest
                </button>
                <button type="button" className="btn-ghost" onClick={() => void save(true)}>
                  Keep mine and overwrite
                </button>
              </>
            ) : (
              <button type="button" className="btn-plain" onClick={() => void save()}>
                <Icon name="restart" />
                Try again
              </button>
            )}
          </div>
        </div>
      ) : null}

      <BriefForm brief={draft.brief} onChange={editBrief} />

      <section aria-labelledby="clips-title" className="sec-gap">
        <div className="sec-head">
          <div className="sec-title">
            <h2 id="clips-title">Script</h2>
            <span className="sec-meta num">{pace} words per second</span>
          </div>
          <div className="sec-tools">
            <button type="button" className="btn-plain" onClick={() => editClips(addClip(draft.clips))} aria-keyshortcuts="Meta+Enter">
              <Icon name="plus" />
              Add clip
            </button>
          </div>
        </div>

        {draft.clips.length ? (
          <>
            <ScriptPaceBar pace={totals} />
            <ol className="script">
              {draft.clips.map((clip, i) => (
                <ClipRow
                  key={clip.key}
                  clip={clip}
                  n={i + 1}
                  total={draft.clips.length}
                  pace={pace}
                  projectKey={d.summary.key}
                  onChange={(patch) => editClips(draft.clips.map((c) => (c.key === clip.key ? { ...c, ...patch } : c)))}
                  onMove={(by) => editClips(moveClip(draft.clips, i, i + by))}
                  onRemove={() => editClips(removeClip(draft.clips, i))}
                  onAddAfter={() => editClips(addClip(draft.clips, i))}
                />
              ))}
            </ol>
            <p className="keys">
              <kbd>⌘</kbd>
              <kbd>↵</kbd> adds a clip under the one you are in. Numbers and prices count as they are spoken: “$8.50” is three words.
            </p>
          </>
        ) : (
          <Empty icon="text" title="No script yet">
            <p>Each clip is one spoken line of about ten seconds. Add the first one and write what the creator says.</p>
          </Empty>
        )}
      </section>

      {d.script ? (
        <Fold summary="script.md" className="sec-gap" aside={<span className="muted">the written source</span>}>
          <DocViewer name="script.md" text={d.script} />
        </Fold>
      ) : null}
    </>
  );
}
