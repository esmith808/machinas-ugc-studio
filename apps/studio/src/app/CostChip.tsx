/**
 * The cost ledger in the top bar: what this project has spent, what today has cost, and — on
 * click — where it went (by provider, by step) against the two soft caps.
 * Amber at 80% of the project cap, accent past it.
 */
import { useEffect, useRef } from "react";
import { api } from "../lib/api.ts";
import type { Balance, CostBucket, Costs } from "../lib/contract.ts";
import { usd } from "../lib/format.ts";
import { STEP_META } from "../lib/router.ts";
import { capState, costsStore, useStore } from "../lib/store.ts";

const PROVIDER_LABEL: Record<string, string> = { vidlab: "VidLab", kie: "Kie.ai (estimated)", apify: "Apify", local: "This machine" };

export interface CostLine {
  label: string;
  usd_actual: number;
  usd_pending: number;
}

/** Ledger buckets as rows, biggest first, leaving out the ones that cost nothing. */
export function costLines(buckets: Record<string, CostBucket>, labels: Record<string, string> = {}): CostLine[] {
  return Object.entries(buckets)
    .filter(([, b]) => b.usd_actual > 0 || b.usd_pending > 0)
    .map(([key, b]) => ({ label: labels[key] ?? key, usd_actual: b.usd_actual, usd_pending: b.usd_pending }))
    .sort((a, b) => b.usd_actual + b.usd_pending - (a.usd_actual + a.usd_pending) || a.label.localeCompare(b.label));
}

/** How full a cap is, 0–1; a cap of zero is off. */
export function capFill(spent: number, cap: number): number {
  return cap > 0 ? Math.min(1, Math.max(0, spent / cap)) : 0;
}

const STEP_LABEL: Record<string, string> = Object.fromEntries(STEP_META.map((s) => [s.id, s.title]));

function Meter({ label, bucket, cap }: { label: string; bucket: CostBucket; cap: number }) {
  const spent = bucket.usd_actual + bucket.usd_pending;
  const fill = capFill(spent, cap);
  return (
    <div className={`cost-meter${fill >= 1 ? " is-over" : fill >= 0.8 ? " is-warn" : ""}`}>
      <div className="cost-row">
        <span>{label}</span>
        <span className="num">
          {usd(bucket.usd_actual)}
          {bucket.usd_pending > 0 ? <span className="cost-pending"> +{usd(bucket.usd_pending)}</span> : null}
          {cap > 0 ? <span className="cost-pending"> / {usd(cap)}</span> : null}
        </span>
      </div>
      {cap > 0 ? (
        <span className="cost-track" aria-hidden="true">
          <span style={{ width: `${Math.round(fill * 100)}%` }} />
        </span>
      ) : null}
    </div>
  );
}

function Lines({ title, lines }: { title: string; lines: CostLine[] }) {
  if (!lines.length) return null;
  return (
    <section className="cost-sec">
      <h3>{title}</h3>
      {lines.map((line) => (
        <div key={line.label} className="cost-row">
          <span>{line.label}</span>
          <span className="num">
            {usd(line.usd_actual)}
            {line.usd_pending > 0 ? <span className="cost-pending"> +{usd(line.usd_pending)}</span> : null}
          </span>
        </div>
      ))}
    </section>
  );
}

/** What is left to spend at the provider: the number every Generate button draws on. */
function BalanceRow({ label, balance }: { label: string; balance: Balance | null | undefined }) {
  if (!balance) return null;
  return (
    <div className="cost-row cost-balance" title={balance.error ?? (balance.deposits_paused ? "VidLab is not taking top-ups right now" : undefined)}>
      <span>{label}</span>
      <span className="num">{balance.usd === null ? "unknown" : usd(balance.usd)}</span>
    </div>
  );
}

function Breakdown({ costs }: { costs: Costs }) {
  return (
    <div className="cost-pop" role="group" aria-label="Spend">
      <BalanceRow label="VidLab balance" balance={costs.balances?.vidlab} />
      <BalanceRow label="Kie.ai credit value" balance={costs.balances?.kie} />
      <Meter label={costs.project ? "This project" : "All projects"} bucket={costs} cap={costs.project ? costs.caps.project_usd : 0} />
      <Meter label="Today" bucket={costs.today} cap={0} />
      <Meter label="Apify today" bucket={costs.apify_today} cap={costs.caps.apify_daily_usd} />
      <Lines title="By provider" lines={costLines(costs.by_provider, PROVIDER_LABEL)} />
      <Lines title="By step" lines={costLines(costs.by_step, STEP_LABEL)} />
      <p className="cost-note">Caps are soft: past one, a spend asks for a press-and-hold.</p>
    </div>
  );
}

export function CostChip() {
  const costs = useStore(costsStore);
  const box = useRef<HTMLDetailsElement>(null);

  // Click away or Esc closes the breakdown.
  useEffect(() => {
    const close = (e: Event) => {
      const el = box.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  if (!costs) return null;
  const state = capState(costs);
  return (
    <details
      ref={box}
      className="cost-box"
      onToggle={(e) => {
        // Opening the breakdown reads the provider balance now; closed, the last one is kept.
        if (e.currentTarget.open) void api.costs(costs.project, true).then((next) => costsStore.set(next), () => {});
      }}
    >
      <summary
        className={`chip cost is-${state}`}
        title={`${usd(costs.usd_actual)} spent on ${costs.project ? "this project" : "all projects"} · ${usd(costs.today.usd_actual)} today`}
      >
        <span className="num">{usd(costs.usd_actual)}</span>
        {costs.usd_pending > 0 ? <span className="num cost-pending">+{usd(costs.usd_pending)}</span> : null}
        <span className="cost-today num">{usd(costs.today.usd_actual)} today</span>
      </summary>
      <Breakdown costs={costs} />
    </details>
  );
}
