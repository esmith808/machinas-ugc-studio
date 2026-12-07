/**
 * The text a model is sent, with its handles. Used for an image's prompt and a clip's visual.
 *
 *  - `@Image1`, `@Image2`, `@Audio1` are chips under the field: click one to put it at the
 *    caret, or type `@` and pick from the list. Nobody types a path.
 *  - The counter shows characters against the model's limit, and words.
 *  - Saves on blur (and ⌘↵); Escape puts the saved text back. While focused it holds the
 *    editing lock, so a refresh never replaces what is being typed.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useStudio } from "../app/studio.tsx";
import { handleQuery, insertHandle, matchHandles, promptCount } from "../lib/prompt.ts";
import { danglingHandles, MAX_PROMPT_CHARS, type Wire } from "../lib/wiring.ts";

const count = new Intl.NumberFormat("en-US");

export function PromptField({
  value,
  onSave,
  label,
  placeholder,
  max = MAX_PROMPT_CHARS,
  wires = [],
  rows = 7,
  hint,
}: {
  value: string;
  onSave: (next: string) => Promise<boolean>;
  label: string;
  placeholder?: string;
  /** The model's character limit. */
  max?: number;
  /** The handles this text may name. */
  wires?: readonly Wire[];
  rows?: number;
  hint?: string;
}) {
  const { holdEditing } = useStudio();
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const release = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!focused && !saving) setDraft(value);
  }, [value, focused, saving]);
  useEffect(() => () => release.current?.(), []);

  const stats = promptCount(draft, max);
  const dangling = useMemo(() => danglingHandles(draft, wires), [draft, wires]);
  const typing = focused && !dismissed ? handleQuery(draft, caret) : null;
  const options = typing ? matchHandles(wires, typing.query) : [];
  const menuOpen = options.length > 0;

  const commit = async () => {
    if (draft === value) return;
    setSaving(true);
    const ok = await onSave(draft);
    setSaving(false);
    if (!ok) setDraft(value);
  };

  const place = (handle: string, start: number, end: number) => {
    const next = insertHandle(draft, start, end, handle);
    setDraft(next.text);
    setCaret(next.caret);
    setDismissed(false);
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const id = `prompt-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className={`prompt${stats.over ? " is-over" : ""}${saving ? " is-saving" : ""}`}>
      <div className="prompt-head">
        <label htmlFor={id}>{label}</label>
        <span className="prompt-count num" title={`${count.format(stats.words)} words`}>
          {count.format(stats.chars)} / {count.format(max)}
          <span className="prompt-words"> · {count.format(stats.words)} w</span>
        </span>
      </div>
      <div className="prompt-box">
        <textarea
          ref={area}
          id={id}
          rows={rows}
          value={draft}
          placeholder={placeholder}
          spellCheck
          aria-invalid={stats.over > 0 || undefined}
          aria-describedby={`${id}-note`}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? `${id}-menu` : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            setCaret(e.target.selectionStart);
            setActive(0);
            setDismissed(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onFocus={() => {
            setFocused(true);
            release.current?.();
            release.current = holdEditing();
          }}
          onBlur={() => {
            setFocused(false);
            release.current?.();
            release.current = null;
            void commit();
          }}
          onKeyDown={(e) => {
            if (menuOpen && typing) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((n) => (n + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                place(options[Math.min(active, options.length - 1)]!.handle, typing.start, caret);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDismissed(true);
                return;
              }
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(value);
              requestAnimationFrame(() => area.current?.blur());
            }
          }}
        />
        {menuOpen ? (
          <ul className="prompt-menu" id={`${id}-menu`} role="listbox" aria-label="Handles">
            {options.map((wire, i) => (
              <li key={wire.handle} role="option" aria-selected={i === active}>
                {/* onMouseDown, not onClick: the field must not blur (and save) before the handle lands. */}
                <button type="button" className={i === active ? "is-on" : undefined} tabIndex={-1} onMouseDown={(e) => (e.preventDefault(), place(wire.handle, typing!.start, caret))}>
                  <span className="mono">{wire.handle}</span>
                  <span className="muted">{wire.label}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {wires.length ? (
        <div className="prompt-handles" role="group" aria-label="Insert a handle">
          {wires.map((wire) => (
            <button
              key={wire.handle}
              type="button"
              className={`handle${wire.problem ? " is-missing" : ""}`}
              title={wire.problem ?? `Insert ${wire.handle} (${wire.role})`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => place(wire.handle, caret, caret)}
            >
              <span className="mono">{wire.handle}</span>
              {wire.label}
            </button>
          ))}
        </div>
      ) : null}
      <p className="prompt-note" id={`${id}-note`} role={stats.over || dangling.length ? "status" : undefined}>
        {stats.over
          ? `${count.format(stats.over)} characters over what the model reads. Trim it before generating.`
          : dangling.length
            ? `${dangling.join(", ")} ${dangling.length === 1 ? "is" : "are"} not wired here, so the model would see a bare name.`
            : saving
              ? "Saving"
              : (hint ?? "")}
      </p>
    </div>
  );
}
