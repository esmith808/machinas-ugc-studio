/**
 * The query composer: chips, one per query. Enter adds a chip; pasting a comma or newline
 * list splits it. Each query on each chosen platform is its own scrape job, so one batch
 * can fill Pinterest, TikTok and Instagram at once, and each fills, fails and retries alone.
 * The total price is on the Scrape button before the click.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { PLATFORM_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { ORGANIC_PLATFORMS as PLATFORMS, type Brief, type JobSpecBody, type Platform } from "../../lib/contract.ts";
import { PLATFORM_LABEL } from "../../lib/format.ts";

export const MAX_QUERIES = 8;
const MAX_QUERY_CHARS = 120;
const COUNTS = [10, 20, 40, 60, 100] as const;

/** Text typed or pasted → clean queries: split on commas and newlines, trimmed, no repeats. */
export function splitQueries(text: string, existing: readonly string[] = []): string[] {
  const seen = new Set(existing.map((q) => q.toLowerCase()));
  const out: string[] = [];
  for (const part of text.split(/[,\n]+/)) {
    const query = part.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_CHARS);
    if (!query || seen.has(query.toLowerCase())) continue;
    seen.add(query.toLowerCase());
    out.push(query);
  }
  return out;
}

/** The head of a brief field: what comes before the first dash, bracket, comma or full stop. */
function lead(text: string): string {
  return (text.split(/\s[—–-]\s|[(,;.\n]/)[0] ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** Up to three starting points from the brief's product and vibe. */
export function suggestQueries(brief: Pick<Brief, "product" | "vibe">, platform: Platform): string[] {
  const product = lead(brief.product);
  const vibe = lead(brief.vibe);
  const ideas = platform === "pinterest" ? [product && `${product} aesthetic`, vibe, product && vibe && `${vibe} ${product}`] : [product && `${product} review`, product && `${product} routine`, vibe && product && `${vibe} ${product}`];
  return splitQueries(ideas.filter(Boolean).join("\n")).slice(0, 3);
}

/** One job per query and platform. */
export function scrapeSpecs(project: string, queries: readonly string[], platforms: readonly Platform[], limit: number): JobSpecBody[] {
  return platforms.flatMap((platform) => queries.map((query) => ({ kind: "scrape", project, input: { platform, query, limit } })));
}

export function QueryComposer({
  project,
  brief,
  platform,
  seed,
  onQueued,
}: {
  project: string;
  brief: Brief;
  platform: Platform;
  /** A query to add from outside ("More like this"); the number makes each request distinct. */
  seed: { text: string; n: number } | null;
  onQueued: () => void;
}) {
  const [chips, setChips] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [limit, setLimit] = useState<number>(40);
  const [also, setAlso] = useState<Platform[]>([]);
  const input = useRef<HTMLInputElement>(null);

  // A new tab starts from its own platform alone.
  useEffect(() => setAlso([]), [platform]);
  useEffect(() => {
    if (seed) setChips((prev) => [...prev, ...splitQueries(seed.text, prev)].slice(0, MAX_QUERIES));
  }, [seed]);

  // `/` puts the cursor in the composer from anywhere on the step.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const add = (text: string) => {
    setChips((prev) => [...prev, ...splitQueries(text, prev)].slice(0, MAX_QUERIES));
    setDraft("");
  };

  const platforms = useMemo(() => PLATFORMS.filter((p) => p === platform || also.includes(p)), [platform, also]);
  // What is typed but not yet a chip still counts, so "type, click Scrape" works.
  const queries = useMemo(() => [...chips, ...splitQueries(draft, chips)].slice(0, MAX_QUERIES), [chips, draft]);
  const specs = useMemo(() => scrapeSpecs(project, queries, platforms, limit), [project, queries, platforms, limit]);
  const suggestions = useMemo(() => suggestQueries(brief, platform).filter((s) => !queries.some((q) => q.toLowerCase() === s.toLowerCase())), [brief, platform, queries]);
  const noun = platforms.length === 1 && platform === "pinterest" ? "pins" : "results";

  return (
    <section className="composer" aria-label="New scrape">
      <div className="composer-box" onClick={() => input.current?.focus()}>
        <Icon name="search" className="composer-lens" />
        {chips.map((chip) => (
          <span key={chip} className="q-chip">
            {chip}
            <button type="button" aria-label={`Remove ${chip}`} onClick={() => setChips((prev) => prev.filter((c) => c !== chip))}>
              <Icon name="close" />
            </button>
          </span>
        ))}
        <input
          ref={input}
          className="composer-input"
          value={draft}
          maxLength={MAX_QUERY_CHARS * 4}
          placeholder={chips.length ? "Add another query" : `Search ${PLATFORM_LABEL[platform]}: type a query, press Enter`}
          aria-label="Query"
          disabled={chips.length >= MAX_QUERIES}
          onChange={(e) => (/[,\n]/.test(e.target.value) ? add(e.target.value) : setDraft(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) {
              e.preventDefault();
              add(draft);
            } else if (e.key === "Backspace" && !draft && chips.length) {
              setChips((prev) => prev.slice(0, -1));
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/[,\n]/.test(text)) {
              e.preventDefault();
              add(`${draft}${text}`);
            }
          }}
        />
      </div>

      {suggestions.length ? (
        <div className="composer-ideas">
          <span className="composer-hint">
            <Icon name="spark" />
            From the brief
          </span>
          {suggestions.map((idea) => (
            <button key={idea} type="button" className="q-idea" onClick={() => add(idea)}>
              <Icon name="plus" />
              {idea}
            </button>
          ))}
        </div>
      ) : null}

      <div className="composer-foot">
        <label className="composer-count">
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} aria-label="Results per query">
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n} each
              </option>
            ))}
          </select>
        </label>
        <div className="composer-platforms" role="group" aria-label="Platforms to scrape">
          {PLATFORMS.map((p) => (
            <button
              key={p}
              type="button"
              className="q-platform"
              aria-pressed={platforms.includes(p)}
              disabled={p === platform}
              title={p === platform ? `${PLATFORM_LABEL[p]} is this tab` : `Also scrape ${PLATFORM_LABEL[p]} with the same queries`}
              onClick={() => setAlso((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]))}
            >
              <Icon name={PLATFORM_ICON[p]} />
              {PLATFORM_LABEL[p]}
            </button>
          ))}
        </div>
        <span className="composer-sum num">
          {queries.length
            ? `${queries.length} ${queries.length === 1 ? "query" : "queries"}${platforms.length > 1 ? ` × ${platforms.length} platforms` : ""} · ~${queries.length * platforms.length * limit} ${noun}`
            : "Each query is its own job"}
        </span>
        <PriceButton
          specs={specs}
          label="Scrape"
          icon="search"
          accent
          onQueued={() => {
            setChips([]);
            setDraft("");
            onQueued();
          }}
        />
      </div>
    </section>
  );
}
