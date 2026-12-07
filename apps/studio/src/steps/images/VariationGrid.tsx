/**
 * Every version of one image, newest batch first, four to a row so they compare at a glance.
 * Under each: Lock Hero (this is the one), Fix (change one thing). A click opens it full size.
 */
import { useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { ImageFrame } from "../../components/Media.tsx";
import type { Asset, AssetVersion, Job } from "../../lib/contract.ts";
import { usd } from "../../lib/format.ts";
import { thumbOf, VARIATIONS } from "../../lib/wiring.ts";
import { FixPopover } from "./FixPopover.tsx";

function Tile({
  asset,
  v,
  aspect,
  projectKey,
  model,
  onInspect,
}: {
  asset: Asset;
  v: AssetVersion;
  aspect: string;
  projectKey: string;
  model: string | null;
  onInspect: (version: number) => void;
}) {
  const { file, updateAsset } = useStudio();
  const [fixing, setFixing] = useState(false);
  const [busy, setBusy] = useState(false);
  const hero = asset.hero_version === v.version;
  // The light copy when Studio made one; the full image otherwise.
  const thumb = file(thumbOf(v.file));
  const info = thumb?.url ? thumb : file(v.file);

  const lock = async () => {
    setBusy(true);
    await updateAsset(asset.id, { hero_version: hero ? null : v.version });
    setBusy(false);
  };

  return (
    <li className={`variant${hero ? " is-hero" : ""}${asset.hero_version !== null && !hero ? " is-rest" : ""}`}>
      <ImageFrame info={info} alt={`${asset.id} v${v.version}`} fallbackAspect={aspect} onOpen={() => onInspect(v.version)} />
      <div className="variant-meta">
        <span className="variant-v num">v{v.version}</span>
        {v.op === "edit" ? <span className="kind" title={v.instruction ?? undefined}>{v.parent === null ? "Fix" : `Fix of v${v.parent}`}</span> : null}
        {v.price_usd !== null ? <span className="muted num">{usd(v.price_usd)}</span> : null}
        {hero ? (
          <span className="badge is-ok">
            <Icon name="lock" />
            Hero
          </span>
        ) : null}
      </div>
      <div className="variant-actions">
        <button type="button" className={`btn-plain${hero ? " is-on" : ""}`} aria-pressed={hero} disabled={busy} onClick={lock} title={hero ? "Unlock: clips made from it will need a new hero" : "Make this the image every clip is generated from"}>
          <Icon name="lock" />
          {hero ? "Locked" : "Lock Hero"}
        </button>
        <button type="button" className="btn-ghost" aria-expanded={fixing} onClick={() => setFixing((open) => !open)}>
          <Icon name="spark" />
          Fix
        </button>
      </div>
      {fixing ? <FixPopover projectKey={projectKey} assetId={asset.id} version={v.version} model={model} onClose={() => setFixing(false)} /> : null}
    </li>
  );
}

/** Tiles standing in for images that are being made right now. */
function Pending({ jobs, aspect }: { jobs: readonly Job[]; aspect: string }) {
  const tiles = jobs.flatMap((job) => Array.from({ length: job.kind === "image.edit" ? 1 : Number(job.input.count ?? VARIATIONS) }, (_, i) => ({ key: `${job.id}:${i}`, job })));
  return (
    <>
      {tiles.map(({ key, job }) => (
        <li key={key} className="variant is-pending" aria-label={job.kind === "image.edit" ? "A fix is being made" : "A variation is being made"}>
          <div className="frame skeleton" style={{ aspectRatio: aspect.replace(":", " / ") }}>
            <div className="frame-status is-wait">
              <Icon name="clock" className="spin-slow" />
              <span>{job.progress_label ?? (job.state === "queued" ? "Queued" : job.kind === "image.edit" ? "Fixing" : "Generating")}</span>
            </div>
          </div>
        </li>
      ))}
    </>
  );
}

export function VariationGrid({
  asset,
  aspect,
  projectKey,
  model,
  jobs,
  onInspect,
}: {
  asset: Asset;
  aspect: string;
  projectKey: string;
  /** The model a fix uses: the one chosen in the Recipe. */
  model: string | null;
  /** Generations and fixes of this image still running. */
  jobs: readonly Job[];
  onInspect: (version: number) => void;
}) {
  // Newest first: the batch just made is the top row.
  const versions = [...asset.versions].reverse();
  if (!versions.length && !jobs.length) return null;
  return (
    <ul className="variants" data-aspect={aspect}>
      <Pending jobs={jobs} aspect={aspect} />
      {versions.map((v) => (
        <Tile key={v.version} asset={asset} v={v} aspect={aspect} projectKey={projectKey} model={model} onInspect={onInspect} />
      ))}
    </ul>
  );
}
