/**
 * `voice.extract`: the Clip 1 winner's voice becomes `@Audio1` for every other clip.
 *
 * Local and free: ffmpeg pulls the spoken track of the picked take into
 * `takes/voice-ref.wav` and the project's `voice` points at it. Queued by the server the
 * moment the first clip's winner is locked (and by hand from the Clips step), so the operator
 * never extracts, names or pastes an audio file.
 */
import { join } from "node:path";
import { VOICE_REF_FILE } from "../../../../apps/studio/src/lib/wiring.ts";
import { mutateProject, type StudioProject, type StudioTake } from "../../studio-project.ts";
import { assertInsideDir } from "../../studio-media.ts";
import { JobFailure, type JobKind } from "../jobs.ts";
import { announceProject, type GenerateServices, onlyFields, projectOf } from "./generation.ts";

export interface VoiceExtractInput {
  /** The take to take the voice from. Null means the first clip's winner. */
  take_id: string | null;
}

/** The take a project's voice comes from: the named one, else the first clip's winner. */
export function voiceSource(project: Pick<StudioProject, "sequences">, takeId: string | null): StudioTake {
  if (takeId) {
    const take = project.sequences.flatMap((s) => s.takes).find((t) => t.take_id === takeId);
    if (!take) throw new Error(`Take not found: ${takeId}`);
    return take;
  }
  const first = project.sequences[0];
  if (!first) throw new Error("This project has no clips yet");
  const winner = first.takes.find((t) => t.picked);
  if (!winner) throw new Error(`Lock the winner of ${first.id} first: its voice is the reference`);
  return winner;
}

export function createVoiceExtractKind(services: GenerateServices): JobKind<VoiceExtractInput> {
  return {
    kind: "voice.extract",
    step: "clips",
    lane: "local-media",

    parse(input) {
      onlyFields(input, ["take_id"]);
      if (input.take_id !== undefined && input.take_id !== null && (typeof input.take_id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(input.take_id))) {
        throw new Error("take_id must be a take id");
      }
      return { take_id: (input.take_id as string | undefined) ?? null };
    },

    async run({ input, job, progress }) {
      const { project, projectDir, key } = projectOf(services, job.project_key);
      let take: StudioTake;
      try {
        take = voiceSource(project, input.take_id);
      } catch (err) {
        throw new JobFailure(err instanceof Error ? err.message : String(err), false);
      }
      if (!take.file) throw new JobFailure(`${take.take_id} has no file to take a voice from`, false);

      progress(0.2, "Extracting the voice");
      try {
        await services.media.extractVoice(assertInsideDir(projectDir, take.file), join(projectDir, VOICE_REF_FILE));
      } catch (err) {
        throw new JobFailure(err instanceof Error ? err.message : String(err), false);
      }

      const updated = await mutateProject(
        key,
        (p) => {
          p.voice.ref_file = VOICE_REF_FILE;
          p.voice.from_take = take.take_id;
        },
        { projectsDir: services.projectsDir, event: { type: "voice_extracted", actor: "studio-job", detail: { take_id: take.take_id, file: VOICE_REF_FILE } } },
      );
      announceProject(services, key, updated.project.updated_at);
      return { result: { take_id: take.take_id, file: VOICE_REF_FILE }, cost_usd: 0, units: 1, unit: "voice" };
    },
  };
}
