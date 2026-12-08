/**
 * `assist.qa`: a second pair of eyes on one take. A text model reads a handful of frames and
 * what the take actually says, against the line and the visual the script asked for, and
 * returns a 0–100 score and the faults that matter. Both are written on the take
 * (`qa_score`, `qa_notes`) and shown as its badge.
 *
 * Never run on its own: the Clips step offers it as a priced button.
 */
import { JobFailure, type JobKind } from "../jobs.ts";
import { AssistFailure, FALLBACK_TEXT_PRICE, QA_FRAMES, QA_TOKENS, tokenEstimate } from "../providers/assist.ts";
import { mutateProject } from "../../studio-project.ts";
import { assertInsideDir } from "../../studio-media.ts";
import { announceProject, type GenerateServices, onlyFields, projectOf, requireId, roundUsd } from "./generation.ts";

export interface AssistQaInput {
  seq_id: string;
  take_id: string;
}

export function createAssistQaKind(services: GenerateServices): JobKind<AssistQaInput> {
  const { assist } = services;
  return {
    kind: "assist.qa",
    step: "clips",
    lane: services.assist.provider ?? "vidlab",

    parse(input) {
      onlyFields(input, ["seq_id", "take_id"]);
      return { seq_id: requireId(input, "seq_id"), take_id: requireId(input, "take_id") };
    },

    async quote() {
      const model = await assist.pickModel().catch(() => ({ id: "text model", ...FALLBACK_TEXT_PRICE }));
      const { estimate_usd, up_to_usd } = tokenEstimate(model, QA_TOKENS);
      return { estimate_usd: roundUsd(estimate_usd), up_to_usd: roundUsd(up_to_usd), breakdown: [{ label: `Take check by ${model.id}`, usd: roundUsd(estimate_usd) }] };
    },

    async run({ input, job, signal, progress }) {
      const { project, projectDir, key } = projectOf(services, job.project_key);
      const seq = project.sequences.find((s) => s.id === input.seq_id);
      const take = seq?.takes.find((t) => t.take_id === input.take_id);
      if (!seq || !take) throw new JobFailure(`Take not found: ${input.seq_id}/${input.take_id}`, false);
      const rel = take.proxy_file ?? take.file;
      if (!rel) throw new JobFailure(`${take.take_id} has no file to check`, false);
      const file = assertInsideDir(projectDir, rel);

      progress(0.15, "Reading the frames");
      const duration = take.duration_s ?? (await services.media.probe(file).then((p) => p.duration_s, () => 0));
      const frames = await services.media.frames(file, duration, QA_FRAMES).catch(() => []);

      progress(0.4, "Listening");
      // A silent take, or a machine without whisper, is still worth a visual check.
      const transcript = take.has_audio === false ? null : await services.transcriber(file, { signal }).then((t) => t.text.trim() || null, () => null);
      if (!frames.length && !transcript) throw new JobFailure(`${take.take_id} could not be read: no frames and no speech`, false);

      progress(0.6, "Checking the take");
      let verdict;
      try {
        verdict = await assist.qa({ line: seq.line, visual: seq.visual, video_model: take.model, duration_s: duration || null, transcript, frames }, { signal });
      } catch (err) {
        throw new JobFailure(err instanceof Error ? err.message : String(err), true, err instanceof AssistFailure ? err.price_usd : 0);
      }

      const updated = await mutateProject(
        key,
        (p) => {
          const target = p.sequences.find((s) => s.id === input.seq_id)?.takes.find((t) => t.take_id === input.take_id);
          if (!target) throw new Error(`Take not found: ${input.take_id}`);
          target.qa_score = verdict.score;
          target.qa_notes = verdict.notes;
        },
        { projectsDir: services.projectsDir, event: { type: "take_checked", actor: "studio-job", detail: { seq_id: input.seq_id, take_id: input.take_id, score: verdict.score, model: verdict.model } } },
      );
      announceProject(services, key, updated.project.updated_at);
      return { result: { seq_id: input.seq_id, take_id: input.take_id, score: verdict.score, model: verdict.model }, cost_usd: verdict.price_usd, units: 1, unit: "check" };
    },
  };
}
