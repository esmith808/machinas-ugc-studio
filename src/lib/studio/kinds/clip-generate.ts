/**
 * `clip.generate`: takes of one clip. `vidra-3.0` by default; more than one model is a
 * bake-off, one take per model, generated in parallel.
 *
 * The clip's handles are wired here: `@Image1`, `@Image2` (the locked heroes, in the clip's
 * order) and `@Audio1` (the voice reference) are resolved to upload links by `handles.ts`
 * and sent as `images` / `audios` with `image_mode: "reference"`. What a model takes is read
 * from the live catalogue, so a model without `audios` simply is not sent the voice.
 *
 * A take row appears in the project the moment VidLab accepts it (so the Clips step shows it
 * generating), and is completed with its file, its 540p proxy and the exact `price_usd`, or
 * marked failed at $0.
 */
import { join } from "node:path";
import type { CatalogModel } from "../../../../apps/studio/src/lib/contract.ts";
import { DEFAULT_MODELS, MODEL_ID_RE } from "../../../../apps/studio/src/lib/contract.ts";
import { buildClipPrompt, clipWiring, MAX_BAKEOFF_MODELS, pickResolution } from "../../../../apps/studio/src/lib/wiring.ts";
import { mutateProject, type StudioSequence, type StudioTake } from "../../studio-project.ts";
import { linksOf, peekHandles, type ResolvedHandle, resolveHandles, type Wire } from "../handles.ts";
import { JobError, JobFailure, type JobKind } from "../jobs.ts";
import { fitInput } from "../providers/vidlab.ts";
import {
  announceProject,
  failJob,
  forgetSlots,
  type GenerateServices,
  onlyFields,
  projectOf,
  quoteSlots,
  refuseQuote,
  requireId,
  roundUsd,
  runSlots,
  type Slot,
  type SlotResult,
} from "./generation.ts";

export { MAX_BAKEOFF_MODELS, pickResolution, PREFERRED_RESOLUTION } from "../../../../apps/studio/src/lib/wiring.ts";

export interface ClipGenerateInput {
  seq_id: string;
  /** Model ids, one take each. Null means the clip's ticked models, else the default. */
  models: string[] | null;
}

/** What one model is sent for a clip, shaped to the fields that model lists. */
export function clipInput(model: CatalogModel, clip: { prompt: string; duration_s: number; aspect_ratio: string }, links: { images: string[]; audios: string[] }): Record<string, unknown> {
  return fitInput(model, {
    prompt: clip.prompt,
    images: links.images,
    // With one image a model would read it as the first frame; these are references.
    image_mode: links.images.length ? "reference" : undefined,
    // A reference sound is only sent with an image beside it.
    audios: links.images.length || model.id === "happywan/video" ? links.audios : [],
    duration: clip.duration_s,
    aspect_ratio: clip.aspect_ratio,
    resolution: pickResolution(model),
    generate_audio: true,
  });
}

const slug = (model: string) => model.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

/** The take a job makes for one model. Stable for the life of the job, so a re-run finds it. */
export function takeIdFor(seqId: string, model: string, jobId: string): string {
  return `${seqId}-${slug(model)}-${jobId.replace(/[^A-Za-z0-9]/g, "").slice(-4)}`;
}

export function createClipGenerateKind(services: GenerateServices): JobKind<ClipGenerateInput> {
  const { vidlab } = services;

  const plan = async (input: ClipGenerateInput, projectKey: string | null, mode: "quote" | "run", signal?: AbortSignal) => {
    const { project, projectDir, key } = projectOf(services, projectKey);
    const seq = project.sequences.find((s) => s.id === input.seq_id);
    if (!seq) throw new Error(`Clip not found: ${input.seq_id}`);
    if (!seq.line.trim() && !seq.visual.trim()) throw new Error(`Write ${seq.id}'s line or visual first`);

    const catalogue = await vidlab.models("video");
    const preferred = catalogue.find((m) => m.id === DEFAULT_MODELS.video) ?? catalogue.find((m) => m.featured) ?? catalogue[0];
    if (!preferred) throw new JobError("invalid_input", "No video models are available");
    const ids = input.models ?? (seq.models?.length ? seq.models : [preferred.id]);
    const models = ids.map((id) => {
      const model = catalogue.find((m) => m.id === id);
      if (!model) throw new JobError("invalid_input", `The selected provider does not list the video model ${id} any more. Pick another one.`);
      return model;
    });

    const wires: Wire[] = clipWiring(project, seq);
    const resolved: ResolvedHandle[] | null = mode === "run" ? await resolveHandles(projectDir, wires, vidlab, { signal }) : await peekHandles(projectDir, wires, vidlab);
    const links = { images: resolved ? linksOf(resolved, "image") : [], audios: resolved ? linksOf(resolved, "audio") : [] };
    const prompt = buildClipPrompt(seq, wires);
    const slots: Slot[] = models.map((model) => ({
      name: model.id,
      model: model.id,
      input: clipInput(model, { prompt, duration_s: seq.duration_s, aspect_ratio: project.aspect_ratio }, links),
    }));
    return { key, projectDir, seq, wires, prompt, models, slots };
  };

  /** A slot's input as it is kept on the take: handles by name, never the signed links. */
  const paramsOf = (slot: Slot, wires: readonly Wire[]): Record<string, unknown> => {
    const named = (kind: "image" | "audio") => wires.filter((w) => w.kind === kind).map((w) => `${w.handle}=${w.label}${w.version === null ? "" : `@v${w.version}`}`);
    const { prompt: _prompt, ...rest } = slot.input;
    return { ...rest, ...(rest.images ? { images: named("image") } : {}), ...(rest.audios ? { audios: named("audio") } : {}) };
  };

  const writeTakes = async (key: string, seqId: string, change: (seq: StudioSequence) => void, event?: { type: string; detail: Record<string, unknown> }) => {
    const updated = await mutateProject(
      key,
      (project) => {
        const seq = project.sequences.find((s) => s.id === seqId);
        if (!seq) throw new Error(`Clip not found: ${seqId}`);
        change(seq);
      },
      { projectsDir: services.projectsDir, event: event ? { ...event, actor: "studio-job" } : undefined },
    );
    announceProject(services, key, updated.project.updated_at);
    return updated;
  };

  const run: JobKind<ClipGenerateInput>["run"] = async (ctx) => {
    const { input, job, signal } = ctx;
    let planned;
    try {
      planned = await plan(input, job.project_key, "run", signal);
    } catch (err) {
      failJob(err);
    }
    const { key, projectDir, seq, wires, prompt, slots } = planned;
    const takeId = (slot: Slot) => takeIdFor(seq.id, slot.model, job.id);

    let results: SlotResult[];
    try {
      results = await runSlots(ctx, services, slots, {
        dest: (slot) => join(projectDir, "takes", `${takeId(slot)}.mp4`),
        // Accepted by VidLab: the take exists from now on, whatever happens to this process.
        onSubmitted: async (slot, generationId) => {
          await writeTakes(key, seq.id, (s) => {
            const existing = s.takes.find((t) => t.take_id === takeId(slot));
            if (existing) {
              if (existing.status !== "completed") existing.status = "running";
              existing.job_id = generationId;
              return;
            }
            const take: StudioTake = {
              take_id: takeId(slot),
              model: slot.model,
              job_id: generationId,
              prompt,
              params: paramsOf(slot, wires),
              file: null,
              proxy_file: null,
              status: "running",
              duration_s: null,
              fps: null,
              has_audio: null,
              credits: null,
              qa_score: null,
              qa_notes: null,
              picked: false,
              in_s: null,
              out_s: null,
              note: null,
              created_at: new Date().toISOString(),
              provider: vidlab.provider ?? "vidlab",
              price_usd: null,
            };
            s.takes.push(take);
          });
        },
      });
    } catch (err) {
      // Canceled. VidLab cannot stop a started generation, so the takes say what happened and
      // a retry of this job collects them instead of paying again.
      await writeTakes(key, seq.id, (s) => {
        for (const slot of slots) {
          const take = s.takes.find((t) => t.take_id === takeId(slot));
          if (take && (take.status === "running" || take.status === "queued")) take.status = "canceled";
        }
      }).catch(() => {});
      throw err;
    }

    // Local finishing work (probe, proxy) happens outside the project lock.
    const finished = await Promise.all(
      results.map(async (result) => {
        if (!result.file) return { result, probe: null, proxy: null as string | null };
        const probe = await services.media.probe(result.file).catch(() => null);
        const proxyRel = `takes/${takeId(result.slot)}.proxy.mp4`;
        const proxy = await services.media.clipProxy(result.file, join(projectDir, proxyRel)).then(
          () => proxyRel,
          () => null,
        );
        return { result, probe, proxy };
      }),
    );

    await writeTakes(
      key,
      seq.id,
      (s) => {
        for (const { result, probe, proxy } of finished) {
          const take = s.takes.find((t) => t.take_id === takeId(result.slot));
          if (!take) continue;
          if (result.file) {
            take.status = "completed";
            take.file = `takes/${takeId(result.slot)}.mp4`;
            take.proxy_file = proxy;
            take.duration_s = probe?.duration_s || null;
            take.fps = probe?.fps || null;
            take.has_audio = probe ? probe.has_audio : null;
            take.price_usd = result.price_usd;
          } else {
            take.status = "failed";
            // VidLab bills only successes.
            take.price_usd = 0;
          }
        }
      },
      { type: "takes_generated", detail: { seq_id: seq.id, takes: results.map((r) => ({ take_id: takeId(r.slot), ok: Boolean(r.file), price_usd: r.price_usd })) } },
    );

    const ok = results.filter((r) => r.file);
    const failed = results.filter((r) => !r.file);
    if (!ok.length) throw new JobFailure(failed[0]?.error ?? "Every take failed", true, 0);
    forgetSlots(services.db, job.id);
    return {
      result: {
        seq_id: seq.id,
        takes: ok.map((r) => ({ take_id: takeId(r.slot), model: r.slot.model, price_usd: r.price_usd })),
        failed: failed.map((r) => ({ take_id: takeId(r.slot), model: r.slot.model, error: r.error })),
      },
      cost_usd: roundUsd(ok.reduce((n, r) => n + r.price_usd, 0)),
      units: ok.length,
      unit: "take",
    };
  };

  return {
    kind: "clip.generate",
    step: "clips",
    lane: vidlab.provider ?? "vidlab",

    parse(input) {
      onlyFields(input, ["seq_id", "models"]);
      let models: string[] | null = null;
      if (input.models !== undefined && input.models !== null) {
        if (!Array.isArray(input.models) || !input.models.length || input.models.some((m) => typeof m !== "string" || !MODEL_ID_RE.test(m))) {
          throw new Error("models must be a list of model ids");
        }
        models = [...new Set(input.models as string[])];
        if (models.length > MAX_BAKEOFF_MODELS) throw new Error(`A bake-off takes at most ${MAX_BAKEOFF_MODELS} models`);
      }
      return { seq_id: requireId(input, "seq_id"), models };
    },

    async quote(input, { project_key }) {
      try {
        const { slots, models } = await plan(input, project_key, "quote");
        return await quoteSlots(vidlab, slots, (slot) => models.find((m) => m.id === slot.model)?.name ?? slot.model);
      } catch (err) {
        refuseQuote(err);
      }
    },

    run,
    attach: run,
  };
}
