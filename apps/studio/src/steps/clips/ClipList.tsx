/**
 * Every clip of the script and where it stands: a winner is locked, takes wait for a pick,
 * takes are being made, or nothing yet. One button generates the clips that are still empty,
 * once Clip 1's winner has set the voice.
 */
import { useStudio } from "../../app/studio.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import type { Project, Sequence } from "../../lib/contract.ts";
import { modelLabel } from "../../lib/format.ts";
import { useActiveJobs } from "../../lib/store.ts";
import { batchBlocker, type ClipState, clipState, clipWiring, wiringProblems } from "../../lib/wiring.ts";

export const CLIP_JOBS = ["clip.generate"] as const;

const MARK: Record<ClipState, { icon: IconName; label: string }> = {
  won: { icon: "check", label: "Winner locked" },
  pick: { icon: "trophy", label: "Pick needed" },
  generating: { icon: "clock", label: "Generating" },
  failed: { icon: "x", label: "No usable take" },
  empty: { icon: "film", label: "No takes yet" },
};

function standing(seq: Sequence, state: ClipState): string {
  if (state === "won") {
    const winner = seq.takes.find((t) => t.picked);
    return winner ? `${modelLabel(winner.model)}${winner.qa_score === null ? "" : ` · QA ${Math.round(winner.qa_score)}`}` : MARK.won.label;
  }
  if (state === "generating") return `Generating ${seq.takes.filter((t) => t.status === "queued" || t.status === "running").length}`;
  return MARK[state].label;
}

export function ClipList({ project, projectKey, selected, onSelect }: { project: Project; projectKey: string; selected: string | null; onSelect: (id: string) => void }) {
  const { file } = useStudio();
  const busy = new Set(useActiveJobs(projectKey, CLIP_JOBS).map((j) => j.input.seq_id));
  const blocker = batchBlocker(project);
  // Clips with nothing to pick from and nothing on the way.
  const left = project.sequences.filter((s) => {
    const state = clipState(s);
    return (state === "empty" || state === "failed") && !busy.has(s.id);
  });
  const ready = left.filter((s) => (s.line.trim() || s.visual.trim()) && !wiringProblems(clipWiring(project, s)).length);
  const specs = blocker ? [] : ready.map((s) => ({ kind: "clip.generate", project: projectKey, input: { seq_id: s.id, ...(s.models?.length ? { models: s.models } : {}) } }));
  const why = blocker ?? (left.length > ready.length ? `${left.length - ready.length} of them still ${left.length - ready.length === 1 ? "needs" : "need"} a line or a locked hero` : null);

  return (
    <nav className="clip-list" aria-label="Clips">
      <ol>
        {project.sequences.map((s, i) => {
          const state = busy.has(s.id) && clipState(s) !== "won" ? "generating" : clipState(s);
          const on = s.id === selected;
          // The row's poster: the winner, else the first finished take.
          const shown = s.takes.find((t) => t.picked) ?? s.takes.find((t) => t.status === "completed");
          const src = shown ? (file(shown.proxy_file)?.url ?? file(shown.file)?.url ?? null) : null;
          return (
            <li key={s.id}>
              <button type="button" className={`clip-row is-${state}${on ? " is-on" : ""}`} aria-current={on ? "true" : undefined} onClick={() => onSelect(s.id)}>
                <span className="clip-thumb">
                  {src ? <video src={`${src}#t=0.5`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" /> : <Icon name="film" />}
                  <span className="clip-n num">{i + 1}</span>
                </span>
                <span className="clip-name">{s.title || s.line || s.id}</span>
                <span className="clip-standing num">
                  <Icon name={MARK[state].icon} className={`clip-mark${state === "generating" ? " spin-slow" : ""}`} />
                  <span>{state === "generating" && !s.takes.some((t) => t.status === "queued" || t.status === "running") ? "Queued" : standing(s, state)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {left.length ? (
        <div className="clip-batch">
          <PriceButton icon="film" label={`Generate ${left.length === ready.length ? left.length : ready.length} left`} disabled={Boolean(blocker) || !ready.length} title={why ?? "One take of every clip that has none, on its ticked models, in parallel"} specs={specs} />
          {why ? <p className="prompt-note">{why}</p> : null}
        </div>
      ) : null}
    </nav>
  );
}
