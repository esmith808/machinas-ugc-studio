/** One version of a reference image at full size: L locks it as the hero, arrows walk the versions. */
import { useCallback, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { CopyButton, ModelBadge } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Lightbox } from "../../components/Lightbox.tsx";
import { NoteField } from "../../components/NoteField.tsx";
import type { Asset } from "../../lib/contract.ts";
import { stamp, usd } from "../../lib/format.ts";
import { findVersion } from "./asset.ts";
import { Lineage } from "./Lineage.tsx";

export function AssetLightbox({ asset, version, onClose, onMove }: { asset: Asset | null; version: number | null; onClose: () => void; onMove: (version: number) => void }) {
  const { file, updateAsset } = useStudio();
  /** While held, an edit shows the version it was made from: before against after. */
  const [before, setBefore] = useState(false);
  const v = asset && version !== null ? findVersion(asset, version) : undefined;
  const parent = asset && v && v.parent !== null ? asset.versions.find((p) => p.version === v.parent) : undefined;
  const hero = Boolean(asset && v && asset.hero_version === v.version);

  const step = useCallback(
    (dir: number) => {
      if (!asset || !v) return;
      // The grid shows the newest first, so "right" is the older neighbour.
      const at = asset.versions.findIndex((x) => x.version === v.version);
      const next = asset.versions[(at - dir + asset.versions.length) % asset.versions.length];
      if (next) onMove(next.version);
    },
    [asset, v, onMove],
  );

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (!asset || !v) return false;
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "l" || e.key === "L") void updateAsset(asset.id, { hero_version: hero ? null : v.version });
      else if (e.key === "r" || e.key === "R") void updateAsset(asset.id, { rejected: !asset.rejected });
      else return false;
      return true;
    },
    [asset, v, hero, step, updateAsset],
  );

  const shown = before && parent ? parent : v;
  const info = file(shown?.file);
  const prompt = v?.prompt ?? asset?.prompt ?? "";
  return (
    <Lightbox open={Boolean(asset && v)} title={asset && v ? `${asset.id} · v${v.version}` : ""} onClose={onClose} onKey={onKey}>
      {asset && v ? (
        <div className="lb">
          <div className="lb-stage">
            {info?.url ? <img src={info.url} alt={`${asset.id} v${shown?.version} full size`} /> : <span className="muted">No image</span>}
            {asset.versions.length > 1 ? (
              <>
                <button type="button" className="lb-nav is-prev icon-btn" onClick={() => step(-1)} aria-label="Previous version">
                  <Icon name="left" />
                </button>
                <button type="button" className="lb-nav is-next icon-btn" onClick={() => step(1)} aria-label="Next version">
                  <Icon name="chevron" />
                </button>
              </>
            ) : null}
          </div>
          <aside className="lb-side">
            <div className="card-pills">
              <ModelBadge model={v.model ?? asset.model} />
              {v.price_usd !== null ? <span className="badge num">{usd(v.price_usd)}</span> : null}
              <span className="badge num">
                v{v.version} of {asset.versions.length}
              </span>
            </div>
            <Lineage asset={asset} version={v.version} onPick={onMove} />
            {v.instruction ? <p className="card-note">{v.instruction}</p> : null}
            {parent ? (
              <button
                type="button"
                className="btn-plain"
                aria-pressed={before}
                onPointerDown={() => setBefore(true)}
                onPointerUp={() => setBefore(false)}
                onPointerLeave={() => setBefore(false)}
                onKeyDown={(e) => (e.key === " " || e.key === "Enter") && setBefore(true)}
                onKeyUp={() => setBefore(false)}
                onBlur={() => setBefore(false)}
              >
                <Icon name="layers" />
                Hold to see v{parent.version} (before)
              </button>
            ) : null}
            <div className="review" role="group" aria-label={`Decide ${asset.id}`}>
              <button type="button" className={`btn-plain approve${hero ? " is-on" : ""}`} aria-pressed={hero} aria-keyshortcuts="L" onClick={() => void updateAsset(asset.id, { hero_version: hero ? null : v.version })}>
                <Icon name="lock" />
                {hero ? "Hero locked" : "Lock Hero"}
              </button>
              <button type="button" className={`btn-plain reject${asset.rejected ? " is-on" : ""}`} aria-pressed={asset.rejected} aria-keyshortcuts="R" onClick={() => void updateAsset(asset.id, { rejected: !asset.rejected })}>
                <Icon name="x" />
                {asset.rejected ? "Rejected" : "Reject image"}
              </button>
            </div>
            <NoteField value={asset.note} onSave={(note) => updateAsset(asset.id, { note })} label={`Note for ${asset.id}`} />
            <div className="code-box">
              <div className="code-head">
                <span>{v.op === "edit" ? "Instruction" : "Prompt"}</span>
                <CopyButton text={prompt} label="Copy" />
              </div>
              <pre className="code-body">{prompt || "—"}</pre>
            </div>
            <dl className="kv">
              <div>
                <dt>Made</dt>
                <dd>{stamp(v.created_at)}</dd>
              </div>
              <div>
                <dt>Job</dt>
                <dd className="mono">{v.job_id ?? "–"}</dd>
              </div>
            </dl>
            <div className="row-tools">
              <CopyButton text={file(v.file)?.abs} label="Copy path" icon="file" />
            </div>
            <p className="keys">
              <kbd>L</kbd> lock hero <kbd>R</kbd> reject <kbd>←</kbd>
              <kbd>→</kbd> versions <kbd>Esc</kbd> close
            </p>
          </aside>
        </div>
      ) : null}
    </Lightbox>
  );
}
