/**
 * The shell: top bar, the six-step pipeline, the current step, the jobs drawer and the toast.
 * Each step is its own lazily loaded chunk, so opening Studio loads the shell and one step.
 */
import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType, type LazyExoticComponent } from "react";
import { Empty } from "../components/bits.tsx";
import type { StepId } from "../lib/contract.ts";
import { firstOpenStep, hrefFor, navigate, STEP_META, useRoute, type Route } from "../lib/router.ts";
import { JobsDrawer } from "./JobsDrawer.tsx";
import { ProjectSwitcher } from "./ProjectSwitcher.tsx";
import { Stepper } from "./Stepper.tsx";
import { StudioProvider, useStudio, type StepProps } from "./studio.tsx";
import { Topbar } from "./Topbar.tsx";

const ProjectsHome = lazy(() => import("../steps/home/ProjectsHome.tsx"));

const STEP_VIEWS: Record<StepId, LazyExoticComponent<ComponentType<StepProps>>> = {
  research: lazy(() => import("../steps/research/ResearchStep.tsx")),
  script: lazy(() => import("../steps/script/ScriptStep.tsx")),
  images: lazy(() => import("../steps/images/ImagesStep.tsx")),
  clips: lazy(() => import("../steps/clips/ClipsStep.tsx")),
  audio: lazy(() => import("../steps/audio/AudioStep.tsx")),
  montage: lazy(() => import("../steps/montage/MontageStep.tsx")),
};

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
}

/** 1–6 open a step, ⌘K the project switcher, ⌘J the jobs drawer. A step that uses a key itself claims it first (capture + preventDefault). */
function useShellKeys(route: Route, toggleSwitcher: () => void, toggleJobs: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && (e.key === "k" || e.key === "j")) {
        e.preventDefault();
        if (e.key === "k") toggleSwitcher();
        else toggleJobs();
        return;
      }
      if (mod || e.altKey || e.defaultPrevented || isTyping(e.target) || document.querySelector("dialog[open]")) return;
      const step = STEP_META.find((s) => s.key === e.key);
      if (step && route.key && step.id !== route.step) navigate(hrefFor({ key: route.key, step: step.id }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [route.key, route.step, toggleSwitcher, toggleJobs]);
}

function ToastHost() {
  const { toast } = useStudio();
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {toast ? (
        <div key={toast.id} className={`toast${toast.tone === "ok" ? " is-ok" : ""}`}>
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}

const Skeleton = () => (
  <div className="page-skel" aria-hidden="true">
    <span className="skeleton" />
    <span className="skeleton" />
  </div>
);

function Main({ route }: { route: Route }) {
  const { projects, detail, detailMissing, live } = useStudio();

  // `/p/<key>` with no step: go to wherever the project is up to.
  const landing = route.key && !route.step && detail ? firstOpenStep(detail.summary.steps) : null;
  useEffect(() => {
    if (landing && route.key) navigate(hrefFor({ key: route.key, step: landing }), true);
  }, [landing, route.key]);

  let body;
  if (projects === null) {
    body =
      live === "offline" ? (
        <Empty icon="inbox" title="Can't reach the Studio server">
          <p>
            Start it with <code>bun run start</code>, then this page reconnects on its own.
          </p>
        </Empty>
      ) : (
        <Skeleton />
      );
  } else if (!route.key) {
    body = <ProjectsHome />;
  } else if (detailMissing) {
    body = (
      <Empty title={`No project called “${route.key}”`}>
        <p>
          It may have been renamed or removed. Press <kbd>⌘K</kbd> to pick another.
        </p>
      </Empty>
    );
  } else if (!detail || !route.step) {
    body = <Skeleton />;
  } else {
    const Step = STEP_VIEWS[route.step];
    body = <Step detail={detail} sub={route.sub} />;
  }

  return (
    <>
      {route.key && detail ? <Stepper route={route} steps={detail.summary.steps} /> : null}
      <main className="main" id="main">
        <div className="page" key={`${route.key ?? "home"}:${route.step ?? ""}`}>
          <Suspense fallback={<Skeleton />}>{body}</Suspense>
        </div>
      </main>
    </>
  );
}

export function App() {
  const route = useRoute();
  const [switcher, setSwitcher] = useState(false);
  const [jobs, setJobs] = useState(false);
  const toggleSwitcher = useCallback(() => setSwitcher((v) => !v), []);
  const toggleJobs = useCallback(() => setJobs((v) => !v), []);
  useShellKeys(route, toggleSwitcher, toggleJobs);

  return (
    <StudioProvider routeKey={route.key}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Topbar onOpenSwitcher={() => setSwitcher(true)} onToggleJobs={toggleJobs} jobsOpen={jobs} />
      <Main route={route} />
      <ProjectSwitcher open={switcher} route={route} onClose={() => setSwitcher(false)} />
      <JobsDrawer open={jobs} onClose={() => setJobs(false)} />
      <ToastHost />
    </StudioProvider>
  );
}
