/**
 * `assist.describe`: selected Moodboard pins → one dense image prompt for a new identity.
 *
 * A text model looks at the pins that seed an image (the asset's `seed_refs`) and writes the
 * `ugc-image-1` prompt, at most 2,000 characters, into the asset's Recipe. It writes a draft:
 * the operator edits it, and nothing is generated until they press Generate.
 */
import { existsSync } from "node:fs";
import { MAX_PROMPT_CHARS } from "../../../../apps/studio/src/lib/wiring.ts";
import { mutateProject, type StudioProject, type StudioReference } from "../../studio-project.ts";
import { assertInsideDir } from "../../studio-media.ts";
import { JobFailure, type JobKind } from "../jobs.ts";
import { AssistFailure, clampPrompt, DESCRIBE_PINS, DESCRIBE_TOKENS, FALLBACK_TEXT_PRICE, tokenEstimate } from "../providers/assist.ts";
import { announceProject, type GenerateServices, onlyFields, projectOf, requireId, roundUsd } from "./generation.ts";

export interface AssistDescribeInput {
  asset_id: string;
  /** Reference ids to draw the look from. Null means the asset's own `seed_refs`. */
  ref_ids: string[] | null;
}

/** The image pins a draft is written from, in the order they were chosen. */
export function seedPins(project: Pick<StudioProject, "references">, ids: readonly string[]): StudioReference[] {
  const pins: StudioReference[] = [];
  for (const id of ids) {
    const ref = project.references.find((r) => r.id === id);
    if (!ref) throw new Error(`${id} is not one of this project's references`);
    if (ref.kind !== "image") throw new Error(`${id} is a video: a prompt is drafted from image pins`);
    if (!pins.includes(ref)) pins.push(ref);
  }
  return pins.slice(0, DESCRIBE_PINS);
}

export function createAssistDescribeKind(services: GenerateServices): JobKind<AssistDescribeInput> {
  const { assist } = services;
  return {
    kind: "assist.describe",
    step: "images",
    lane: services.assist.provider ?? "vidlab",

    parse(input) {
      onlyFields(input, ["asset_id", "ref_ids"]);
      let refIds: string[] | null = null;
      if (input.ref_ids !== undefined && input.ref_ids !== null) {
        if (!Array.isArray(input.ref_ids) || input.ref_ids.some((id) => typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id))) throw new Error("ref_ids must be a list of reference ids");
        refIds = [...new Set(input.ref_ids as string[])];
      }
      return { asset_id: requireId(input, "asset_id"), ref_ids: refIds };
    },

    async quote() {
      const model = await assist.pickModel().catch(() => ({ id: "text model", ...FALLBACK_TEXT_PRICE }));
      const { estimate_usd, up_to_usd } = tokenEstimate(model, DESCRIBE_TOKENS);
      return { estimate_usd: roundUsd(estimate_usd), up_to_usd: roundUsd(up_to_usd), breakdown: [{ label: `Prompt draft by ${model.id}`, usd: roundUsd(estimate_usd) }] };
    },

    async run({ input, job, signal, progress }) {
      const { project, projectDir, key } = projectOf(services, job.project_key);
      const asset = project.assets.find((a) => a.id === input.asset_id);
      if (!asset) throw new JobFailure(`Image not found: ${input.asset_id}`, false);
      let pins: StudioReference[];
      try {
        pins = seedPins(project, input.ref_ids ?? asset.seed_refs);
      } catch (err) {
        throw new JobFailure(err instanceof Error ? err.message : String(err), false);
      }
      if (!pins.length && !asset.description?.trim()) throw new JobFailure("Pick Moodboard pins for this image, or say what it should be, before drafting", false);

      progress(0.2, "Reading the pins");
      const shown = await Promise.all(
        pins.map(async (pin) => {
          let file: string | null = null;
          try {
            file = assertInsideDir(projectDir, pin.file);
          } catch {
            file = null;
          }
          return { id: pin.id, title: pin.source_url ?? null, note: pin.note, jpeg_base64: file && existsSync(file) ? await services.media.imageJpeg(file).catch(() => null) : null };
        }),
      );

      progress(0.5, "Drafting the prompt");
      let outcome;
      try {
        outcome = await assist.describe(
          {
            kind: asset.kind,
            description: asset.description?.trim() || null,
            brief: { product: project.brief.product, vibe: project.brief.vibe, angle: project.brief.angle, audience: project.brief.audience },
            aspect_ratio: project.aspect_ratio,
            pins: shown,
          },
          { signal },
        );
      } catch (err) {
        throw new JobFailure(err instanceof Error ? err.message : String(err), true, err instanceof AssistFailure ? err.price_usd : 0);
      }

      const prompt = clampPrompt(outcome.prompt, MAX_PROMPT_CHARS);
      const updated = await mutateProject(
        key,
        (p) => {
          const target = p.assets.find((a) => a.id === input.asset_id);
          if (!target) throw new Error(`Image not found: ${input.asset_id}`);
          target.prompt = prompt;
          target.seed_refs = pins.map((pin) => pin.id);
        },
        { projectsDir: services.projectsDir, event: { type: "prompt_drafted", actor: "studio-job", detail: { asset_id: input.asset_id, pins: pins.map((pin) => pin.id), model: outcome.model, chars: prompt.length } } },
      );
      announceProject(services, key, updated.project.updated_at);
      return { result: { asset_id: input.asset_id, model: outcome.model, chars: prompt.length, pins: pins.length }, cost_usd: outcome.price_usd, units: 1, unit: "draft" };
    },
  };
}
