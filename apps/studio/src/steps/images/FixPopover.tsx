/**
 * Fix one thing in a picture: a click on a chip (or a sentence) and a priced button. The
 * result arrives as a child version; the rest of the picture is kept.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { MAX_PROMPT_CHARS, QUICK_FIXES } from "../../lib/wiring.ts";

export function FixPopover({ projectKey, assetId, version, model, onClose }: { projectKey: string; assetId: string; version: number; model: string | null; onClose: () => void }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const instruction = text.trim();

  useEffect(() => {
    input.current?.focus();
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", away);
    };
  }, [onClose]);

  return (
    <div ref={box} className="fix" role="dialog" aria-label={`Fix v${version} of ${assetId}`}>
      <div className="fix-head">
        <span>
          Fix <b>v{version}</b>: say what to change
        </span>
        <button type="button" className="btn-ghost icon-only" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>
      <div className="fix-chips" role="group" aria-label="Common fixes">
        {QUICK_FIXES.map((fix) => (
          <button key={fix} type="button" className={`handle${instruction === fix ? " is-on" : ""}`} aria-pressed={instruction === fix} onClick={() => setText(fix)}>
            {fix}
          </button>
        ))}
      </div>
      <input ref={input} className="input" type="text" value={text} maxLength={MAX_PROMPT_CHARS} placeholder="Or write it: make the top cream" aria-label="What to change" onChange={(e) => setText(e.target.value)} />
      <PriceButton
        accent
        icon="spark"
        label="Fix"
        disabled={!instruction}
        title={instruction ? undefined : "Pick a fix or write one"}
        specs={instruction ? [{ kind: "image.edit", project: projectKey, input: { asset_id: assetId, version, instruction, ...(model ? { model } : {}) } }] : []}
        onQueued={onClose}
      />
    </div>
  );
}
