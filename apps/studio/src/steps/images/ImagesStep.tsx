/**
 * Step 3 — Reference Images: the character, product and scene every clip is generated from.
 *
 *   images  |  the selected image's versions, lineage and Lock Hero  |  its recipe
 *
 * Seed an image from Moodboard pins, draft its prompt, generate four variations, fix what is
 * off, and lock the hero. The asset id in the URL is the selected image.
 */
import { useEffect, useState } from "react";
import { useStudio, type StepProps } from "../../app/studio.tsx";
import { Empty, PageHead } from "../../components/bits.tsx";
import { STEP_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { KIND_ORDER } from "../../lib/format.ts";
import { hrefFor, linkClick, navigate } from "../../lib/router.ts";
import { useActiveJobs } from "../../lib/store.ts";
import "../../styles/steps/images.css";
import { shownVersion } from "./asset.ts";
import { AssetLightbox } from "./AssetLightbox.tsx";
import { AssetList } from "./AssetList.tsx";
import { Lineage } from "./Lineage.tsx";
import { RecipePanel } from "./RecipePanel.tsx";
import { VariationGrid } from "./VariationGrid.tsx";

const IMAGE_JOBS = ["image.generate", "image.edit"] as const;

export default function ImagesStep({ detail: d, sub }: StepProps) {
  const { updateAsset } = useStudio();
  const { project, summary } = d;
  const assets = [...project.assets].sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind));
  // The image in the URL, else the first one that still needs a hero.
  const selected = assets.find((a) => a.id === sub) ?? assets.find((a) => a.hero_version === null && !a.rejected) ?? assets[0] ?? null;
  const [inspect, setInspect] = useState<number | null>(null);
  /** The model picked in the Recipe, per image, until the page is left. */
  const [models, setModels] = useState<Record<string, string>>({});
  const running = useActiveJobs(summary.key, IMAGE_JOBS, "asset_id", selected?.id ?? "");
  const heroes = assets.filter((a) => a.hero_version !== null).length;

  const select = (id: string) => navigate(hrefFor({ key: summary.key, step: "images", sub: id }), true);
  useEffect(() => setInspect(null), [selected?.id]);

  if (!selected) {
    return (
      <>
        <PageHead icon={STEP_ICON.images} title="Reference Images" lead="No reference images yet." />
        <div className="studio-cols is-empty">
          <AssetList assets={[]} selected={null} onSelect={select} />
          <Empty icon="image" title="Start with the creator">
            <p>Add a character, then seed it from your Moodboard pins and generate four variations to pick from.</p>
          </Empty>
        </div>
      </>
    );
  }

  const model = models[selected.id] ?? selected.model;
  const shown = shownVersion(selected);
  const clipsHref = hrefFor({ key: summary.key, step: "clips" });
  return (
    <>
      <PageHead icon={STEP_ICON.images} title="Reference Images" lead={<>{heroes} of {assets.length} {assets.length === 1 ? "image has" : "images have"} a locked hero
            {heroes === assets.length ? " · every clip can be generated" : ""}</>} leadClass="num" />

      <div className="studio-cols">
        <AssetList assets={assets} selected={selected.id} onSelect={select} />

        <section className="stage" aria-label={`Versions of ${selected.id}`}>
          <div className="stage-head">
            <div>
              <h2>{selected.id}</h2>
              {selected.description ? <p className="stage-lead">{selected.description}</p> : null}
            </div>
            {selected.hero_version !== null ? (
              <div className="stage-lock">
                <span className="badge is-ok">
                  <Icon name="lock" />
                  Hero locked · v{selected.hero_version}
                </span>
                <a className="btn-ghost" href={clipsHref} onClick={linkClick(clipsHref)}>
                  <Icon name="film" />
                  Use in Clips
                </a>
              </div>
            ) : selected.versions.length ? (
              <button type="button" className="btn-plain" onClick={() => void updateAsset(selected.id, { hero_version: shown })} title={`Lock v${shown}, the newest version, as the hero`}>
                <Icon name="lock" />
                Lock Hero · v{shown}
              </button>
            ) : null}
          </div>

          <Lineage asset={selected} version={selected.hero_version} onPick={setInspect} />

          {selected.versions.length || running.length ? (
            <VariationGrid asset={selected} aspect={selected.kind === "product" || selected.kind === "prop" ? "1:1" : project.aspect_ratio} projectKey={summary.key} model={model} jobs={running} onInspect={setInspect} />
          ) : (
            <Empty icon="image" title="No versions yet">
              <p>Write the prompt in the Recipe (or draft it from seed pins), then generate four variations to choose from.</p>
            </Empty>
          )}
        </section>

        <RecipePanel asset={selected} project={project} projectKey={summary.key} model={model} onModel={(id) => setModels((all) => ({ ...all, [selected.id]: id }))} />
      </div>

      <AssetLightbox asset={inspect === null ? null : selected} version={inspect} onClose={() => setInspect(null)} onMove={setInspect} />
    </>
  );
}
