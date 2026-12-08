/**
 * `image.edit`: change one existing version with a sentence ("Remove ghost hand") and keep
 * everything else. The result is a child version that remembers its parent and the
 * instruction, which is the lineage the Images step draws (v3 → fix → v5 → hero).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { MAX_PROMPT_CHARS } from "../../../../apps/studio/src/lib/wiring.ts";
import { assertInsideDir } from "../../studio-media.ts";
import { JobFailure, type JobKind } from "../jobs.ts";
import { fitInput, takesExtra } from "../providers/vidlab.ts";
import { extOf, failJob, forgetSlots, type GenerateServices, onlyFields, optModel, projectOf, quoteSlots, refuseQuote, requireId, roundUsd, runSlots, type Slot } from "./generation.ts";
import { appendVersions, pickImageModel } from "./image-common.ts";

export interface ImageEditInput {
  asset_id: string;
  version: number;
  instruction: string;
  model: string | null;
}

export function createImageEditKind(services: GenerateServices): JobKind<ImageEditInput> {
  const { vidlab } = services;

  const plan = async (input: ImageEditInput, projectKey: string | null, mode: "quote" | "run", signal?: AbortSignal) => {
    const { project, projectDir, key } = projectOf(services, projectKey);
    const asset = project.assets.find((a) => a.id === input.asset_id);
    if (!asset) throw new Error(`Asset not found: ${input.asset_id}`);
    const parent = asset.versions.find((v) => v.version === input.version);
    if (!parent) throw new Error(`${asset.id} has no version ${input.version}`);
    const file = assertInsideDir(projectDir, parent.file);
    if (!existsSync(file)) throw new Error(`${parent.file} is missing on disk`);

    const model = await pickImageModel(services, input.model, asset);
    if (!model.params.images) throw new Error(`${model.id} cannot edit a picture: it takes no images`);
    const upload = mode === "run" ? await vidlab.upload(file, { signal }) : await vidlab.uploaded(file);
    const body = fitInput(model, {
      prompt: input.instruction,
      // The photo to change goes first; the model keeps everything the sentence does not name.
      images: upload ? [upload.url] : [],
      extra: upload && takesExtra(model, "mode") ? { mode: "edit" } : undefined,
    });
    const slot: Slot = { name: "edit", model: model.id, input: body };
    return { key, projectDir, asset, parent, model, slot, params: { ...body, images: [`${asset.id}@v${parent.version}`] } };
  };

  const run: JobKind<ImageEditInput>["run"] = async (ctx) => {
    const { input, job, signal } = ctx;
    let planned;
    try {
      planned = await plan(input, job.project_key, "run", signal);
    } catch (err) {
      failJob(err);
    }
    const { key, projectDir, asset, parent, slot, params } = planned;
    const [result] = await runSlots(ctx, services, [slot], {
      dest: (s, mime) => join(projectDir, "assets", `.${asset.id}.${job.id}.${s.name}${extOf(mime, ".png")}`),
    });
    if (!result || result.error) throw new JobFailure(result?.error ?? "The edit failed", true, 0);
    const [version] = await appendVersions(services, key, asset.id, [{ result, op: "edit", parent: parent.version, instruction: input.instruction, prompt: input.instruction, params }], "studio-job");
    forgetSlots(services.db, job.id);
    return { result: { asset_id: asset.id, version: version ?? null, parent: parent.version }, cost_usd: roundUsd(result.price_usd), units: 1, unit: "image" };
  };

  return {
    kind: "image.edit",
    step: "images",
    lane: vidlab.provider ?? "vidlab",

    parse(input) {
      onlyFields(input, ["asset_id", "version", "instruction", "model"]);
      if (typeof input.version !== "number" || !Number.isInteger(input.version) || input.version < 1) throw new Error("version must be a version number");
      const instruction = typeof input.instruction === "string" ? input.instruction.trim() : "";
      if (!instruction) throw new Error("Say what to change");
      if (instruction.length > MAX_PROMPT_CHARS) throw new Error(`The instruction is ${instruction.length} characters; keep it under ${MAX_PROMPT_CHARS}`);
      return { asset_id: requireId(input, "asset_id"), version: input.version, instruction, model: optModel(input) };
    },

    async quote(input, { project_key }) {
      try {
        const { slot, model } = await plan(input, project_key, "quote");
        return await quoteSlots(vidlab, [slot], () => `${model.name} · edit`);
      } catch (err) {
        refuseQuote(err);
      }
    },

    run,
    attach: run,
  };
}
