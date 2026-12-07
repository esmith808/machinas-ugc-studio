/** The brief: what is sold, to whom, in what tone, how long and how fast. Edited in place. */
import type { Brief } from "../../lib/contract.ts";
import { clampNumber, PACE, TARGET_S } from "./draft.ts";

const TEXT_FIELDS: Array<{ key: "product" | "vibe" | "angle" | "hook" | "goal" | "audience"; label: string; placeholder: string; wide?: boolean }> = [
  { key: "product", label: "Product", placeholder: "What is being sold" },
  { key: "vibe", label: "Vibe", placeholder: "Chill, anti-salesy, morning light…" },
  { key: "angle", label: "Angle", placeholder: "The one claim this ad makes", wide: true },
  { key: "hook", label: "Hook", placeholder: "What the first two seconds say", wide: true },
  { key: "goal", label: "Goal", placeholder: "What a viewer should do" },
  { key: "audience", label: "Audience", placeholder: "Who it is for" },
];

export function BriefForm({ brief, onChange }: { brief: Brief; onChange: (patch: Partial<Brief>) => void }) {
  return (
    <section className="brief-form box" aria-label="Brief">
      <div className="brief-nums">
        <label className="field">
          <span className="field-label">Target length</span>
          <span className="field-unit">
            <input
              className="input num"
              type="number"
              inputMode="numeric"
              min={TARGET_S.min}
              max={TARGET_S.max}
              step={1}
              defaultValue={brief.duration_target_s}
              key={`t${brief.duration_target_s}`}
              onBlur={(e) => onChange({ duration_target_s: clampNumber(e.target.value, TARGET_S, brief.duration_target_s) })}
            />
            <span>s</span>
          </span>
        </label>
        <label className="field">
          <span className="field-label">Pace</span>
          <span className="field-unit">
            <input
              className="input num"
              type="number"
              inputMode="decimal"
              min={PACE.min}
              max={PACE.max}
              step={0.1}
              defaultValue={brief.pace_wps}
              key={`p${brief.pace_wps}`}
              onBlur={(e) => onChange({ pace_wps: clampNumber(e.target.value, PACE, brief.pace_wps, 0.1) })}
            />
            <span>w/s</span>
          </span>
        </label>
        <div className="field">
          <span className="field-label">Word budget</span>
          <span className="brief-budget num">{Math.round(brief.duration_target_s * brief.pace_wps)} words</span>
        </div>
      </div>
      <div className="brief-fields">
        {TEXT_FIELDS.map((f) => (
          <label key={f.key} className={`field${f.wide ? " is-wide" : ""}`}>
            <span className="field-label">{f.label}</span>
            <textarea className="textarea" rows={f.wide ? 2 : 1} value={brief[f.key]} placeholder={f.placeholder} maxLength={2000} onChange={(e) => onChange({ [f.key]: e.target.value })} />
          </label>
        ))}
      </div>
    </section>
  );
}
