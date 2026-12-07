/**
 * A level set by dragging: the number follows the thumb, `onPreview` hears every move, and
 * the value is saved once, when the thumb is let go.
 */
import { useId, useRef, useState } from "react";

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  format = String,
  onCommit,
  onPreview,
  disabled,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** How the number reads beside the track: `−24.5 LUFS`, `1410 px`. */
  format?: (n: number) => string;
  onCommit: (next: number) => Promise<unknown> | void;
  /** Every move of the thumb, before anything is saved. */
  onPreview?: (next: number) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const saving = useRef(false);
  const shown = draft ?? value;

  const commit = async () => {
    if (draft === null || saving.current) return;
    saving.current = true;
    try {
      if (draft !== value) await onCommit(draft);
    } finally {
      saving.current = false;
      setDraft(null);
    }
  };

  return (
    <div className="slider">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        title={hint}
        onChange={(e) => {
          const next = Number(e.target.value);
          setDraft(next);
          onPreview?.(next);
        }}
        onPointerUp={() => void commit()}
        onKeyUp={() => void commit()}
        onBlur={() => void commit()}
      />
      <output htmlFor={id} className="num">
        {format(shown)}
      </output>
    </div>
  );
}
