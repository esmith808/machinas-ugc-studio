/**
 * `image.generate`: new versions of one asset (a character, a product, a scene) from its
 * prompt. `count` versions are made at once (four by default) so they compare in one row.
 *
 * The image model makes one image per call, so a batch is `count` generations, each quoted,
 * capped and recorded on its own: a version carries the exact `price_usd` VidLab charged.
 * A scene is made from the locked character and product heroes, attached automatically.
 */
import { join } from "node:path";
import { sceneRefs } from "../../../../apps/studio/src/lib/wiring.ts";
import { linksOf, peekHandles, type ResolvedHandle, resolveHandles } from "../handles.ts";
import { JobFailure, type JobKind } from "../jobs.ts";
import { fitInput, takesExtra } from "../providers/vidlab.ts";
import {
  extOf,
  failJob,
  forgetSlots,
  type GenerateServices,
  onlyFields,
  optModel,
  projectOf,
  quoteSlots,
  refuseQuote,
  requireId,
  roundUsd,
  runSlots,
  type Slot,
} from "./generation.ts";
import { appendVersions, pickImageModel, referenceWires } from "./image-common.ts";

export const MAX_VARIATIONS = 4;

export interface ImageGenerateInput {
  asset_id: string;
  count: number;
  model: string | null;
  /** Asset ids whose heroes go in as reference images. Null means the default for the kind. */
  image_refs: string[] | null;
}

export function createImageGenerateKind(services: GenerateServices): JobKind<ImageGenerateInput> {
  const { vidlab } = services;

  /** The generations this job makes. Without `signal` nothing is uploaded: a quote only peeks at the cache. */
  const plan = async (input: ImageGenerateInput, projectKey: string | null, mode: "quote" | "run", signal?: AbortSignal) => {
    const { project, projectDir, key } = projectOf(services, projectKey);
    const asset = project.assets.find((a) => a.id === input.asset_id);
    if (!asset) throw new Error(`Asset not found: ${input.asset_id}`);
    const prompt = asset.prompt.trim();
    if (!prompt) throw new Error(`Write a prompt for ${asset.id} first`);

    const model = await pickImageModel(services, input.model, asset);
    const wires = model.params.images ? referenceWires(project, input.image_refs ?? sceneRefs(project, asset)) : [];
    let refs: ResolvedHandle[] | null = [];
    if (wires.length) refs = mode === "run" ? await resolveHandles(projectDir, wires, vidlab, { signal }) : await peekHandles(projectDir, wires, vidlab);
    const images = refs ? linksOf(refs, "image") : [];
    const wanted = {
      prompt,
      aspect_ratio: project.aspect_ratio,
      images,
      extra: images.length && takesExtra(model, "image_roles") ? { image_roles: wires.map((w) => w.image_role) } : undefined,
    };
    const body = fitInput(model, wanted);
    const slots: Slot[] = Array.from({ length: input.count }, (_, i) => ({ name: String(i + 1), model: model.id, input: body }));
    const params = { ...body, ...(wires.length ? { images: wires.map((w) => `${w.label}@v${w.version}`) } : {}) };
    return { key, projectDir, asset, prompt, model, slots, params };
  };

  const run: JobKind<ImageGenerateInput>["run"] = async (ctx) => {
    const { input, job, signal } = ctx;
    let planned;
    try {
      planned = await plan(input, job.project_key, "run", signal);
    } catch (err) {
      failJob(err);
    }
    const { key, projectDir, asset, prompt, slots, params } = planned;
    const results = await runSlots(ctx, services, slots, {
      dest: (slot, mime) => join(projectDir, "assets", `.${asset.id}.${job.id}.${slot.name}${extOf(mime, ".png")}`),
    });
    const versions = await appendVersions(
      services,
      key,
      asset.id,
      results.map((result) => ({ result, op: "generate" as const, parent: null, instruction: null, prompt, params })),
      "studio-job",
    );
    const failed = results.filter((r) => r.error);
    if (!versions.length && failed.length) throw new JobFailure(failed[0]!.error ?? "Every image failed", true, 0);
    forgetSlots(services.db, job.id);
    return {
      result: { asset_id: asset.id, versions, failed: failed.map((r) => ({ slot: r.slot.name, error: r.error })) },
      cost_usd: roundUsd(results.reduce((n, r) => n + r.price_usd, 0)),
      units: versions.length,
      unit: "image",
    };
  };

  return {
    kind: "image.generate",
    step: "images",
    lane: vidlab.provider ?? "vidlab",

    parse(input) {
      onlyFields(input, ["asset_id", "count", "model", "image_refs"]);
      const count = input.count ?? MAX_VARIATIONS;
      if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_VARIATIONS) throw new Error(`count must be a whole number from 1 to ${MAX_VARIATIONS}`);
      let refs: string[] | null = null;
      if (input.image_refs !== undefined && input.image_refs !== null) {
        if (!Array.isArray(input.image_refs) || input.image_refs.some((r) => typeof r !== "string" || !r)) throw new Error("image_refs must be a list of asset ids");
        refs = input.image_refs as string[];
      }
      return { asset_id: requireId(input, "asset_id"), count, model: optModel(input), image_refs: refs };
    },

    async quote(input, { project_key }) {
      try {
        const { slots, model } = await plan(input, project_key, "quote");
        return await quoteSlots(vidlab, slots, (slot) => `${model.name} · image ${slot.name}`);
      } catch (err) {
        refuseQuote(err);
      }
    },

    run,
    // A restart re-enters the same loop: known generations are collected, missing ones are
    // sent again under the same idempotency key.
    attach: run,
  };
}
