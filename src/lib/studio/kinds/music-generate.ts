/**
 * `music.generate`: a music bed for the ad, from a few words.
 *
 * One VidLab generation on the audio model (Suno by default), always instrumental because a
 * voice goes over it. Every track the model returns lands in `takes/` and is added to the
 * project's music; the first one is picked when nothing is picked yet. The money rules are
 * the generate kinds': quoted, capped at the quote, safe to repeat.
 */
import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { CatalogModel } from "../../../../apps/studio/src/lib/contract.ts";
import { DEFAULT_MODELS } from "../../../../apps/studio/src/lib/contract.ts";
import { mutateProject, type StudioMusicTrack } from "../../studio-project.ts";
import { JobError, JobFailure, type JobKind } from "../jobs.ts";
import { fitInput } from "../providers/vidlab.ts";
import { announceProject, extOf, failJob, forgetSlots, type GenerateServices, onlyFields, optModel, projectOf, quoteSlots, refuseQuote, roundUsd, runSlots, type Slot } from "./generation.ts";

export const MAX_MUSIC_PROMPT = 3000;

export interface MusicGenerateInput {
  prompt: string;
  model: string | null;
}

/** The words sent to the model: a bed never has a singer. */
export function instrumentalPrompt(prompt: string, model: Pick<CatalogModel, "params">): string {
  if (model.params.instrumental || /\binstrumental\b|\bno vocals\b/i.test(prompt)) return prompt;
  return `${prompt.replace(/[.\s]+$/, "")}. Instrumental, no vocals.`;
}

/** `bgm-soft-lofi-morning` from "Soft lofi morning beat, warm keys". */
export function trackSlug(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 3);
  return `bgm-${words.join("-") || "track"}`.slice(0, 40);
}

export function createMusicGenerateKind(services: GenerateServices): JobKind<MusicGenerateInput> {
  const { vidlab } = services;

  const plan = async (input: MusicGenerateInput) => {
    const list = await vidlab.models("audio");
    if (input.model && !list.some((m) => m.id === input.model)) throw new JobError("invalid_input", `The selected provider does not list the music model ${input.model} any more. Pick another one.`);
    const model = list.find((m) => m.id === (input.model ?? DEFAULT_MODELS.audio)) ?? list.find((m) => m.featured) ?? list[0];
    if (!model) throw new JobError("invalid_input", "The selected provider lists no music models right now");
    const body = fitInput(model, { prompt: instrumentalPrompt(input.prompt, model), instrumental: true });
    const slots: Slot[] = [{ name: "1", model: model.id, input: body }];
    return { model, slots };
  };

  const run: JobKind<MusicGenerateInput>["run"] = async (ctx) => {
    const { input, job, signal } = ctx;
    const { projectDir, key } = projectOf(services, job.project_key);
    let planned;
    try {
      planned = await plan(input);
    } catch (err) {
      failJob(err);
    }
    const { model, slots } = planned;
    const scratch = (n: number, mime: string | null) => join(projectDir, "takes", `.bgm.${job.id}.${n}${extOf(mime, ".mp3")}`);
    const [result] = await runSlots(ctx, services, slots, { dest: (_slot, mime) => scratch(1, mime) });
    if (!result || result.error || !result.file || !result.generation_id) throw new JobFailure(result?.error ?? "The music could not be made", true, 0);

    // A music model may hand back more than one take of the same prompt: keep them all.
    const files = [result.file];
    try {
      const made = await vidlab.get(result.generation_id, { signal });
      for (let n = 2; n <= made.outputs.length; n++) {
        const file = scratch(n, made.outputs[n - 1]?.mime ?? result.mime);
        if (!existsSync(file)) await vidlab.download(result.generation_id, file, { index: n, signal });
        files.push(file);
      }
    } catch (err) {
      if (signal.aborted) throw err;
      // The first track is paid for and on disk: a second that would not download is not worth failing for.
    }

    const each = roundUsd(result.price_usd / files.length);
    const added: StudioMusicTrack[] = [];
    const updated = await mutateProject(
      key,
      (p) => {
        const taken = new Set(p.music.tracks.map((t) => t.id));
        const base = trackSlug(input.prompt);
        for (const file of files) {
          let id = base;
          for (let n = 2; taken.has(id) || existsSync(join(projectDir, "takes", `${id}${extOf(result.mime, ".mp3")}`)); n++) id = `${base}-${n}`;
          taken.add(id);
          const rel = `takes/${id}${extOf(result.mime, ".mp3")}`;
          renameSync(file, join(projectDir, rel));
          const track: StudioMusicTrack = { id, file: rel, model: model.id, prompt: input.prompt, price_usd: each, picked: false };
          p.music.tracks.push(track);
          added.push(track);
        }
        if (!p.music.tracks.some((t) => t.picked) && added[0]) added[0].picked = true;
      },
      { projectsDir: services.projectsDir, event: { type: "music_generated", actor: "studio-job", detail: { model: model.id, tracks: files.length, price_usd: result.price_usd } } },
    );
    announceProject(services, key, updated.project.updated_at);
    forgetSlots(services.db, job.id);
    return { result: { model: model.id, tracks: added.map((t) => ({ id: t.id, file: t.file })) }, cost_usd: roundUsd(result.price_usd), units: added.length, unit: "track" };
  };

  return {
    kind: "music.generate",
    step: "audio",
    lane: vidlab.provider ?? "vidlab",

    parse(input) {
      onlyFields(input, ["prompt", "model"]);
      const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
      if (prompt.length < 3) throw new Error("Describe the music in a few words");
      if (prompt.length > MAX_MUSIC_PROMPT) throw new Error(`The music prompt is ${prompt.length.toLocaleString("en-US")} characters; keep it under ${MAX_MUSIC_PROMPT.toLocaleString("en-US")}`);
      return { prompt, model: optModel(input) };
    },

    async quote(input, { project_key }) {
      try {
        projectOf(services, project_key);
        const { model, slots } = await plan(input);
        return await quoteSlots(vidlab, slots, () => `${model.name} · music`);
      } catch (err) {
        refuseQuote(err);
      }
    },

    run,
    // A restart re-enters the same loop: the generation already paid for is collected.
    attach: run,
  };
}
