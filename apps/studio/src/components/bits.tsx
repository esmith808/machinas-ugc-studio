/** Small shared parts: pills, badges, copy buttons, segmented toggles, folds. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Format } from "../lib/contract.ts";
import { FORMAT_LABEL, modelLabel, modelTone } from "../lib/format.ts";
import { Icon, type IconName } from "./Icon.tsx";

/** How a page opens: its icon tile, its name at display size, one line of where it stands, then its tools. */
export function PageHead({ icon, title, lead, leadClass, children }: { icon: IconName; title: string; lead?: ReactNode; leadClass?: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="page-title">
        <span className="tile is-lg is-accent" aria-hidden="true">
          <Icon name={icon} />
        </span>
        <h1>{title}</h1>
        {lead ? <p className={`page-lead${leadClass ? ` ${leadClass}` : ""}`}>{lead}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function FormatPill({ format }: { format: Format }) {
  return <span className="kind">{FORMAT_LABEL[format]}</span>;
}

export function ModelBadge({ model, locked }: { model: string | null | undefined; locked?: boolean }) {
  return (
    <span className="model" title={model ?? undefined}>
      {locked ? <Icon name="lock" /> : <span className={`mdot is-${modelTone(model)}`} aria-hidden="true" />}
      {modelLabel(model)}
    </span>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

/** Plain copy button (the rules: copy buttons are never filled). Ticks green once copied. */
export function CopyButton({
  text,
  label,
  icon = "copy",
  title,
  compact,
}: {
  text: string | null | undefined;
  label: string;
  icon?: IconName;
  title?: string;
  /** Icon only: the label is kept for screen readers and the tooltip. */
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  if (!text) return null;
  return (
    <button
      type="button"
      className={`btn-ghost copy${compact ? " icon-only" : ""}${copied ? " is-copied" : ""}`}
      title={title ?? (compact ? `${label}: ${text}` : text)}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1400);
        }
      }}
    >
      <Icon name={copied ? "check" : icon} />
      <span className={compact ? "sr-only" : undefined}>{copied ? "Copied" : label}</span>
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon?: IconName; disabled?: boolean }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={o.disabled}
          className={o.value === value ? "is-on" : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.icon ? <Icon name={o.icon} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A folded box: <details> so it opens and closes without JavaScript. */
export function Fold({
  summary,
  aside,
  children,
  defaultOpen = false,
  className,
}: {
  summary: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  return (
    <details className={`fold${className ? ` ${className}` : ""}`} open={defaultOpen || undefined}>
      <summary>
        <Icon name="chevron" className="fold-chev" />
        <span className="fold-title">{summary}</span>
        {aside ? <span className="fold-aside">{aside}</span> : null}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

export function Empty({ icon = "inbox", title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty-box">
      <Icon name={icon} />
      <div>
        <p className="empty-title">{title}</p>
        {children ? <div className="empty-text">{children}</div> : null}
      </div>
    </div>
  );
}

/** A CLI command shown as code with a plain copy button: the UI never generates, the CLI does. */
export function Command({ cmd }: { cmd: string }) {
  return (
    <div className="cmd">
      <code>{cmd}</code>
      <CopyButton text={cmd} label="Copy" />
    </div>
  );
}
