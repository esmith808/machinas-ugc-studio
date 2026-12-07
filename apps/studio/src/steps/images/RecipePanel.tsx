/**
 * The recipe of one image: the Moodboard pins it is seeded from, the prompt, the model, and
 * the two priced buttons (draft the prompt from the pins; generate four variations).
 */
import { useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { PromptField } from "../../components/PromptField.tsx";
import { chosenModel, useCatalog } from "../../lib/catalog.ts";
import type { Asset, Project, Reference } from "../../lib/contract.ts";
import { usd } from "../../lib/format.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { imagePriceUsd, MAX_PROMPT_CHARS, sceneRefs, VARIATIONS } from "../../lib/wiring.ts";

/** Most pins a draft is written from. */
const MAX_SEEDS = 8;

function Seeds({ asset, pins, projectKey }: { asset: Asset; pins: Reference[]; projectKey: string }) {
  const { file, updateAsset } = useStudio();
  const [picking, setPicking] = useState(false);
  const seeds = asset.seed_refs;
  const toggle = (id: string) => void updateAsset(asset.id, { seed_refs: seeds.includes(id) ? seeds.filter((s) => s !== id) : [...seeds, id].slice(0, MAX_SEEDS) });
  const moodboard = hrefFor({ key: projectKey, step: "research" });

  return (
    <div className="seeds">
      <div className="prompt-head">
        <span className="seeds-title">Seeds</span>
        <span className="num">
          {seeds.length} of {pins.length} pins
        </span>
      </div>
      <ul className="seed-row">
        {seeds.map((id) => {
          const pin = pins.find((p) => p.id === id);
          const url = file(pin?.file)?.url;
          return (
            <li key={id}>
              <button type="button" className={`seed${pin ? "" : " is-missing"}`} onClick={() => toggle(id)} title={pin ? `${id}: click to remove` : `${id} is no longer on the Moodboard: click to remove`} aria-label={`Remove seed ${id}`}>
                {url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <Icon name="image" />}
              </button>
            </li>
          );
        })}
        <li>
          <button type="button" className="seed is-add" aria-expanded={picking} onClick={() => setPicking((open) => !open)} disabled={!pins.length} title={pins.length ? "Choose Moodboard pins to draw the look from" : "Save image pins to the Moodboard first"}>
            <Icon name="plus" />
            <span className="sr-only">Choose pins</span>
          </button>
        </li>
      </ul>
      {picking ? (
        <ul className="seed-pick" aria-label="Moodboard pins">
          {pins.map((pin) => {
            const on = seeds.includes(pin.id);
            const url = file(pin.file)?.url;
            return (
              <li key={pin.id}>
                <button type="button" className={`seed${on ? " is-on" : ""}`} aria-pressed={on} disabled={!on && seeds.length >= MAX_SEEDS} onClick={() => toggle(pin.id)} title={pin.note ?? pin.id}>
                  {url ? <img src={url} alt={pin.id} loading="lazy" decoding="async" /> : <Icon name="image" />}
                  {on ? <Icon name="check" className="seed-tick" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {!pins.length ? (
        <p className="prompt-note">
          No image pins yet.{" "}
          <a href={moodboard} onClick={linkClick(moodboard)}>
            Save some from Research
          </a>{" "}
          to draft a prompt from them.
        </p>
      ) : null}
    </div>
  );
}

export function RecipePanel({ asset, project, projectKey, model, onModel }: { asset: Asset; project: Project; projectKey: string; model: string | null; onModel: (id: string) => void }) {
  const { updateAsset } = useStudio();
  const catalog = useCatalog("image");
  const chosen = chosenModel(catalog, model);
  const pins = project.references.filter((r) => r.kind === "image");
  const refs = sceneRefs(project, asset);
  const each = chosen ? imagePriceUsd(chosen) : null;
  const max = chosen?.params.prompt?.max ?? MAX_PROMPT_CHARS;
  const prompt = asset.prompt.trim();
  const tooLong = prompt.length > max;
  const canDraft = asset.seed_refs.length > 0 || Boolean(asset.description?.trim());

  return (
    <aside className="recipe box" aria-label={`Recipe for ${asset.id}`}>
      <h2 className="recipe-title">
        <span className="tile is-sm is-accent" aria-hidden="true">
          <Icon name="sliders" />
        </span>
        Recipe
      </h2>
      <Seeds asset={asset} pins={pins} projectKey={projectKey} />

      <PriceButton
        icon="spark"
        label={prompt ? "Redraft prompt" : "Draft prompt"}
        disabled={!canDraft}
        title={canDraft ? "A text model reads the seed pins and writes the image prompt. You edit it before anything is generated." : "Choose seed pins first"}
        specs={canDraft ? [{ kind: "assist.describe", project: projectKey, input: { asset_id: asset.id } }] : []}
      />

      <PromptField
        key={asset.id}
        label="Prompt"
        value={asset.prompt}
        max={max}
        rows={9}
        placeholder="Candid front-facing phone photo of…"
        hint={refs.length ? `Made from the locked heroes: ${refs.join(", ")}. They are attached automatically.` : "A new identity is made from words alone."}
        onSave={(next) => updateAsset(asset.id, { prompt: next })}
      />

      <label className="field">
        <span className="field-label">Model</span>
        <select className="select" value={chosen?.id ?? ""} disabled={!catalog.models.length} onChange={(e) => onModel(e.target.value)}>
          {catalog.models.length ? null : <option value="">{catalog.error ? "Models unavailable" : "Loading models…"}</option>}
          {catalog.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {imagePriceUsd(m) !== null ? ` · ${usd(imagePriceUsd(m))} an image` : ""}
            </option>
          ))}
        </select>
        {catalog.error ? <span className="prompt-note">{catalog.error}</span> : null}
      </label>

      <PriceButton
        accent
        icon="image"
        label={`Generate ${VARIATIONS}`}
        disabled={!prompt || tooLong || !chosen}
        title={!prompt ? "Write or draft a prompt first" : tooLong ? "The prompt is longer than this model reads" : each !== null ? `${VARIATIONS} variations at ${usd(each)} each` : undefined}
        specs={prompt && !tooLong && chosen ? [{ kind: "image.generate", project: projectKey, input: { asset_id: asset.id, count: VARIATIONS, model: chosen.id } }] : []}
      />
    </aside>
  );
}
