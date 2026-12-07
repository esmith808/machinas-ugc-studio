/**
 * The pipeline: six steps, always visible, never locked, behind a way home to the projects.
 * Each step is its icon with a corner mark for its state, derived from project.json: empty,
 * in progress, done, or stale (built from inputs that have since changed).
 */
import { STEP_ICON } from "../components/glyphs.ts";
import { Icon } from "../components/Icon.tsx";
import type { StepState, Steps } from "../lib/contract.ts";
import { hrefFor, linkClick, STEP_META, type Route } from "../lib/router.ts";

const STATE_WORD: Record<StepState, string> = {
  empty: "Not started",
  in_progress: "In progress",
  done: "Done",
  stale: "Out of date",
};

export function StepMark({ state, n }: { state: StepState; n?: string }) {
  return (
    <span className={`step-mark is-${state}`} aria-hidden="true">
      {state === "done" ? <Icon name="check" /> : state === "stale" ? <Icon name="restart" /> : n ? <span className="num">{n}</span> : null}
    </span>
  );
}

export function Stepper({ route, steps }: { route: Route; steps: Steps }) {
  return (
    <nav className="stepper" aria-label="Pipeline">
      <ol>
        <li>
          <a className="step-home" href="/" onClick={linkClick("/")} aria-label="All projects" title="All projects">
            <Icon name="home" />
          </a>
        </li>
        {STEP_META.map((s) => {
          const status = steps[s.id];
          const href = hrefFor({ key: route.key, step: s.id });
          const current = route.step === s.id;
          return (
            <li key={s.id}>
              <a
                href={href}
                className={`step is-${status.state}`}
                aria-current={current ? "step" : undefined}
                aria-keyshortcuts={s.key}
                title={`${STATE_WORD[status.state]} · ${status.detail}`}
                onClick={linkClick(href)}
              >
                <span className="tile step-icon" aria-hidden="true">
                  <Icon name={STEP_ICON[s.id]} />
                  <StepMark state={status.state} />
                </span>
                <span className="step-text">
                  <span className="step-label">{s.label}</span>
                  <span className="step-detail">{status.detail}</span>
                </span>
                <span className="sr-only">{STATE_WORD[status.state]}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
