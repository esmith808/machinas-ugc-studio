/**
 * Project switcher (⌘K): a searchable list of every project with where it is up to.
 * Arrow keys move, Enter opens, Escape closes. It replaces the v1 left rail.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Command } from "../components/bits.tsx";
import { Icon } from "../components/Icon.tsx";
import { STEPS, type ProjectSummary } from "../lib/contract.ts";
import { ago } from "../lib/format.ts";
import { firstOpenStep, hrefFor, navigate, STEP_META, type Route } from "../lib/router.ts";
import { StepMark } from "./Stepper.tsx";
import { useStudio } from "./studio.tsx";

function whereUpTo(p: ProjectSummary): string {
  const allDone = STEPS.every((id) => p.steps[id].state === "done");
  if (allDone) return "All six steps done";
  const step = firstOpenStep(p.steps);
  const label = STEP_META.find((s) => s.id === step)?.label ?? step;
  return `${label} · ${p.steps[step].detail}`;
}

export function ProjectSwitcher({ open, route, onClose }: { open: boolean; route: Route; onClose: () => void }) {
  const { projects } = useStudio();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setQuery("");
      setCursor(0);
      el.showModal();
      input.current?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = projects ?? [];
    return q ? all.filter((p) => `${p.title} ${p.dirName}`.toLowerCase().includes(q)) : all;
  }, [projects, query]);

  const go = (p: ProjectSummary) => {
    onClose();
    // Stay on the step you are looking at when switching projects; otherwise go where it is up to.
    navigate(hrefFor({ key: p.key, step: route.key ? route.step : null }));
  };

  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label="Switch project"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="palette-inner">
          <label className="palette-search">
            <Icon name="search" />
            <span className="sr-only">Find a project</span>
            <input
              ref={input}
              type="text"
              value={query}
              placeholder="Find a project…"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setCursor((c) => Math.min(matches.length - 1, c + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setCursor((c) => Math.max(0, c - 1));
                } else if (e.key === "Enter") {
                  const hit = matches[cursor];
                  if (hit) go(hit);
                }
              }}
              aria-controls="palette-list"
              aria-activedescendant={matches[cursor] ? `palette-${matches[cursor]!.key}` : undefined}
            />
            <kbd>Esc</kbd>
          </label>

          <ul className="palette-list" id="palette-list" role="listbox" aria-label="Projects">
            {matches.map((p, i) => (
              <li
                key={p.key}
                id={`palette-${p.key}`}
                role="option"
                aria-selected={i === cursor}
                className={`palette-row${i === cursor ? " is-cursor" : ""}${p.key === route.key ? " is-current" : ""}`}
                onMouseMove={() => setCursor(i)}
                onClick={() => go(p)}
              >
                <span className="palette-thumb">
                  {p.preview?.kind === "image" ? (
                    <img src={p.preview.url} alt="" loading="lazy" decoding="async" />
                  ) : p.preview?.kind === "video" ? (
                    <video src={`${p.preview.url}#t=0.5`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" />
                  ) : (
                    <Icon name="film" />
                  )}
                </span>
                <span className="palette-text">
                  <span className="palette-title">{p.title}</span>
                  <span className="palette-meta">{whereUpTo(p)}</span>
                </span>
                <span className="palette-dots" aria-hidden="true">
                  {STEPS.map((id) => (
                    <StepMark key={id} state={p.steps[id].state} />
                  ))}
                </span>
                <span className="palette-age num">{ago(p.updated_at)}</span>
              </li>
            ))}
            {matches.length === 0 ? <li className="palette-empty">{projects?.length ? "No project matches." : "No projects yet."}</li> : null}
          </ul>

          <footer className="palette-foot">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                onClose();
                navigate("/");
              }}
            >
              <Icon name="layers" />
              All projects
            </button>
            <Command cmd="bun run new my-product --format ugc-ads" />
          </footer>
        </div>
      ) : null}
    </dialog>
  );
}
