/**
 * Inline note: saves on blur or Enter, Escape reverts. While focused it holds the editing
 * lock, so the 3s poll never replaces what is being typed.
 */
import { useEffect, useRef, useState } from "react";
import { useStudio } from "../app/studio.tsx";

export function NoteField({
  value,
  onSave,
  label = "Note",
  placeholder = "Add a note…",
}: {
  value: string | null;
  onSave: (next: string | null) => Promise<boolean>;
  label?: string;
  placeholder?: string;
}) {
  const { holdEditing } = useStudio();
  const [draft, setDraft] = useState(value ?? "");
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  const release = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!focused && !saving) setDraft(value ?? "");
  }, [value, focused, saving]);

  useEffect(() => () => release.current?.(), []);

  const commit = async () => {
    const next = draft.trim() || null;
    if (next === (value ?? null)) return;
    setSaving(true);
    const ok = await onSave(next);
    setSaving(false);
    if (!ok) setDraft(value ?? "");
  };

  return (
    <label className={`note${saving ? " is-saving" : ""}`}>
      <span className="sr-only">{label}</span>
      <input
        type="text"
        value={draft}
        placeholder={placeholder}
        maxLength={4000}
        onChange={(e) => setDraft(e.target.value)}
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
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(value ?? "");
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
        }}
      />
      <span className="note-hint" aria-hidden="true">
        {saving ? "Saving" : focused ? "↵ save" : ""}
      </span>
    </label>
  );
}
