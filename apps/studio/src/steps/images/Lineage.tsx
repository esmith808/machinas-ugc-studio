/** How the hero came to be: v3 → fix "Remove ghost hand" → v5 → Hero. */
import { Icon } from "../../components/Icon.tsx";
import type { Asset } from "../../lib/contract.ts";
import { lineageOf } from "../../lib/wiring.ts";

export function Lineage({ asset, version, onPick }: { asset: Asset; version: number | null; onPick: (version: number) => void }) {
  const chain = lineageOf(asset, version);
  if (chain.length < 2 && version !== asset.hero_version) return null;
  if (!chain.length) return null;
  return (
    <ol className="lineage" aria-label={`How v${version} was made`}>
      {chain.map((v, i) => (
        <li key={v.version}>
          {i > 0 ? (
            <span className="lineage-step" title={v.instruction ?? undefined}>
              <Icon name="chevron" />
              <span className="lineage-fix">{v.instruction ?? "edit"}</span>
              <Icon name="chevron" />
            </span>
          ) : null}
          <button type="button" className={`lineage-v${v.version === version ? " is-on" : ""}`} onClick={() => onPick(v.version)}>
            v{v.version}
          </button>
        </li>
      ))}
      {version !== null && version === asset.hero_version ? (
        <li>
          <span className="lineage-step">
            <Icon name="chevron" />
          </span>
          <span className="badge is-ok">
            <Icon name="lock" />
            Hero
          </span>
        </li>
      ) : null}
    </ol>
  );
}
