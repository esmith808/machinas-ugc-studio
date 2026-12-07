/** Top bar: wordmark, the open project (opens the switcher), jobs, spend, freshness, theme. */
import { useMemo } from "react";
import { Icon } from "../components/Icon.tsx";
import { linkClick } from "../lib/router.ts";
import { isActive, jobsStore, useStore } from "../lib/store.ts";
import { toggleTheme } from "../lib/theme.ts";
import { CostChip } from "./CostChip.tsx";
import { LiveChip } from "./live.tsx";
import { useStudio } from "./studio.tsx";

function JobsPill({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const jobs = useStore(jobsStore);
  const running = useMemo(() => jobs.filter(isActive).length, [jobs]);
  const failed = useMemo(() => jobs.filter((j) => j.state === "failed").length, [jobs]);
  return (
    <button
      type="button"
      className={`chip-btn jobs-pill${running ? " is-busy" : ""}`}
      aria-expanded={open}
      aria-keyshortcuts="Meta+J"
      onClick={onToggle}
      title={`${running} running · ${failed} failed · ⌘J`}
    >
      <Icon name="layers" className={running ? "spin-slow" : undefined} />
      <span className="num">{running ? `${running} ${running === 1 ? "job" : "jobs"}` : "Jobs"}</span>
    </button>
  );
}

export function Topbar({ onOpenSwitcher, onToggleJobs, jobsOpen }: { onOpenSwitcher: () => void; onToggleJobs: () => void; jobsOpen: boolean }) {
  const { projects, activeKey, detail, live, lastSync } = useStudio();
  const title = detail?.project.title ?? projects?.find((p) => p.key === activeKey)?.title ?? (activeKey ? activeKey : "All projects");

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a className="wordmark" href="/" onClick={linkClick("/")} aria-label="AI UGC Studio, all projects">
          <span className="tile is-brand" aria-hidden="true">
            <Icon name="clapper" />
          </span>
          <span>
            AI UGC <span className="wordmark-sub">Studio</span>
          </span>
        </a>
        <button type="button" className="switch-btn" onClick={onOpenSwitcher} aria-haspopup="dialog" aria-keyshortcuts="Meta+K" title="Switch project · ⌘K">
          <Icon name={activeKey ? "film" : "grid"} />
          <span className="switch-title">{title}</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="bar-actions">
          <JobsPill open={jobsOpen} onToggle={onToggleJobs} />
          <CostChip />
          <LiveChip state={live} lastSync={lastSync} />
          <button type="button" className="theme-btn" onClick={toggleTheme} aria-label="Switch light or dark">
            <Icon name="sun" className="sun" />
            <Icon name="moon" className="moon" />
          </button>
        </div>
      </div>
    </header>
  );
}
