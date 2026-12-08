/**
 * The recipe of one clip: its line (from the script), the visual prompt, the wiring chips,
 * the models it runs on, and the one button that spends.
 *
 * Models come from the live catalogue. The default is ticked; ticking another makes the
 * generation a bake-off, and each row shows what that model adds per clip before it is ticked.
 */
import { Icon } from "../../components/Icon.tsx";
import { useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { PromptField } from "../../components/PromptField.tsx";
import { type CatalogState, chosenModel, useCatalog } from "../../lib/catalog.ts";
import type { CatalogModel, ProjectDetail, Sequence } from "../../lib/contract.ts";
import { secs, usd } from "../../lib/format.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { clipPriceUsd, clipWiring, MAX_BAKEOFF_MODELS, wiringProblems } from "../../lib/wiring.ts";
import { WiringChips } from "./WiringChips.tsx";

/** Models shown before "All models": the ticked ones, the default, then VidLab's featured ones. */
const SHORT_LIST = 5;

/** The ticked models of a clip: its own choice, else the catalogue's default. */
export function tickedModels(seq: Pick<Sequence, "models">, catalog: Pick<CatalogState, "models" | "default_model">): string[] {
  const available = seq.models?.filter((id) => catalog.models.some((m) => m.id === id));
  if (available?.length) return available;
  const fallback = chosenModel(catalog, null);
  return fallback ? [fallback.id] : [];
}

function Models({ seq, catalog, ticked, wantsImages, wantsVoice }: { seq: Sequence; catalog: CatalogState; ticked: readonly string[]; wantsImages: boolean; wantsVoice: boolean }) {
  const { updateSequence } = useStudio();
  const [all, setAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const rank = (m: CatalogModel) => (ticked.includes(m.id) ? 0 : m.id === catalog.default_model ? 1 : m.featured ? 2 : 3);
  const sorted = [...catalog.models].sort((a, b) => rank(a) - rank(b));
  const shown = all ? sorted : sorted.slice(0, Math.max(SHORT_LIST, ticked.length));

  const toggle = async (id: string) => {
    const next = ticked.includes(id) ? ticked.filter((m) => m !== id) : [...ticked, id];
    if (!next.length || next.length > MAX_BAKEOFF_MODELS) return;
    setSaving(true);
    // The default alone is "no choice made": the clip follows the default if it ever changes.
    await updateSequence(seq.id, { models: next.length === 1 && next[0] === catalog.default_model ? [] : next });
    setSaving(false);
  };

  return (
    <fieldset className="models" disabled={saving}>
      <legend className="prompt-head">
        <span className="seeds-title">Models</span>
        <span>{ticked.length > 1 ? `Bake-off · ${ticked.length} takes` : "Tick another for a bake-off"}</span>
      </legend>
      {catalog.models.length ? null : <p className="prompt-note">{catalog.error ?? "Loading models…"}</p>}
      <ul>
        {shown.map((m) => {
          const on = ticked.includes(m.id);
          const price = clipPriceUsd(m, seq.duration_s);
          const gaps = [wantsImages && !m.params.images ? "takes no reference images" : null, wantsVoice && !m.params.audios ? "takes no voice reference" : null].filter(Boolean);
          return (
            <li key={m.id}>
              <label className={`model-row${on ? " is-on" : ""}`}>
                <input type="checkbox" checked={on} disabled={(on && ticked.length === 1) || (!on && ticked.length >= MAX_BAKEOFF_MODELS)} onChange={() => void toggle(m.id)} />
                <span className="model-name">
                  {m.name}
                  {gaps.length ? <span className="model-gap">{gaps.join(" · ")}</span> : null}
                </span>
                <span className={`model-price num${on ? "" : " is-delta"}`} title={on ? "Listed price of one take of this clip" : "What ticking this model adds for this clip"}>
                  {price === null ? "–" : `${on ? "" : "+"}${usd(price)}/clip`}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {sorted.length > shown.length || all ? (
        <button type="button" className="btn-ghost" onClick={() => setAll((v) => !v)}>
          {all ? "Fewer models" : `All ${sorted.length} models`}
        </button>
      ) : null}
    </fieldset>
  );
}

export function ClipRecipe({ seq, d, isVoiceSource }: { seq: Sequence; d: ProjectDetail; isVoiceSource: boolean }) {
  const { updateSequence } = useStudio();
  const { project, summary } = d;
  const catalog = useCatalog("video");
  const wires = clipWiring(project, seq);
  const problems = wiringProblems(wires);
  const ticked = tickedModels(seq, catalog);
  const written = Boolean(seq.line.trim() || seq.visual.trim());
  const blocked = !written ? "Write this clip's line or visual first" : (problems[0] ?? (!ticked.length ? "No video model is listed right now" : null));
  const script = hrefFor({ key: summary.key, step: "script" });

  return (
    <aside className="recipe box" aria-label={`Recipe for ${seq.id}`}>
      <h2 className="recipe-title">
        <span className="tile is-sm is-accent" aria-hidden="true">
          <Icon name="sliders" />
        </span>
        Recipe
      </h2>

      <div className="recipe-line">
        <div className="prompt-head">
          <span className="seeds-title">Line</span>
          <a href={script} onClick={linkClick(script)}>
            Edit in Script
          </a>
        </div>
        <p className={seq.line ? undefined : "muted"}>{seq.line || "No spoken line: this clip is silent."}</p>
        <p className="prompt-note num">{secs(seq.duration_s, 0)} clip</p>
      </div>

      <PromptField
        key={seq.id}
        label="Visual"
        value={seq.visual}
        wires={wires}
        rows={6}
        placeholder="Selfie angle at a vanity, she holds @Image2 up to the lens…"
        hint="What the camera sees. The line and what each handle is are added for you."
        onSave={(visual) => updateSequence(seq.id, { visual })}
      />

      <WiringChips seq={seq} project={project} isVoiceSource={isVoiceSource} />

      <Models seq={seq} catalog={catalog} ticked={ticked} wantsImages={wires.some((w) => w.kind === "image")} wantsVoice={wires.some((w) => w.kind === "audio")} />

      <PriceButton
        accent
        icon="film"
        label={ticked.length > 1 ? `Generate ${ticked.length} takes` : "Generate 1 take"}
        disabled={Boolean(blocked)}
        title={blocked ?? (ticked.length > 1 ? "One take per ticked model, generated in parallel" : undefined)}
        specs={blocked ? [] : [{ kind: "clip.generate", project: summary.key, input: { seq_id: seq.id, models: ticked } }]}
      />
      {blocked ? <p className="prompt-note">{blocked}</p> : null}
    </aside>
  );
}
