/**
 * `voice.convert`: every clip of the ad speaks in one chosen ElevenLabs voice.
 *
 * The montage engine builds the clean voice track (the winners trimmed, levelled and joined:
 * `edit/work/voice_clean.wav`), Speech-to-Speech turns it into the chosen voice with the same
 * words and timing (`edit/work/voice_elevenlabs.mp3`), and a small record beside it says what
 * it was made from, so the next build knows it is still good and does not pay again.
 *
 * ElevenLabs bills in credits. The job reads the account's count before and after, so the
 * ledger gets the credits actually used; the dollars are those credits at the plan's rate,
 * an estimate.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stsCredits } from "../../../../apps/studio/src/lib/montage.ts";
import { mutateProject, type StudioProject } from "../../studio-project.ts";
import { JobError, type JobKind } from "../jobs.ts";
import { ElevenLabsError, isVoiceId, STS_MODEL } from "../providers/elevenlabs.ts";
import { sha256File } from "../providers/vidlab.ts";
import { cutSeconds, engineProgress, failFinish, type FinishServices, VOICE_CLEAN_FILE, VOICE_CONVERTED_FILE, VOICE_RECORD_FILE } from "./finish.ts";
import { announceProject, onlyFields, projectOf, refuseQuote } from "./generation.ts";

export interface VoiceConvertInput {
  /** Convert again even when the conversion on disk is still good (a new roll of the voice). */
  force: boolean;
}

function chosenVoice(project: Pick<StudioProject, "voice">): StudioProject["voice"]["sts"] & { voice_id: string } {
  const sts = project.voice.sts;
  if (!isVoiceId(sts.voice_id)) throw new JobError("invalid_input", "Choose a voice first");
  return sts as StudioProject["voice"]["sts"] & { voice_id: string };
}

export function createVoiceConvertKind(services: FinishServices): JobKind<VoiceConvertInput> {
  const { elevenlabs, montage } = services;

  return {
    kind: "voice.convert",
    step: "audio",
    lane: "elevenlabs",

    parse(input) {
      onlyFields(input, ["force"]);
      if (input.force !== undefined && typeof input.force !== "boolean") throw new Error("force must be true or false");
      return { force: input.force === true };
    },

    async quote(_input, { project_key }) {
      try {
        const { project } = projectOf(services, project_key);
        chosenVoice(project);
        const seconds = cutSeconds(project);
        if (!seconds || project.sequences.some((s) => !s.takes.some((t) => t.picked))) throw new JobError("invalid_input", "Lock a winner for every clip first: the voice is made from them");
        const credits = stsCredits(seconds);
        // Unreachable is not a no: the estimate still stands. A refused key is a no.
        const left = await elevenlabs.credits().then(
          (c) => c.left,
          (err) => {
            if (err instanceof ElevenLabsError && err.retryable) return null;
            throw err;
          },
        );
        if (left !== null && left < credits) throw new JobError("invalid_input", `ElevenLabs has ${left.toLocaleString("en-US")} credits left this period; this needs about ${credits.toLocaleString("en-US")}`);
        const usd = elevenlabs.usdOf(credits);
        return { estimate_usd: usd, breakdown: [{ label: `Speech-to-Speech · ${seconds.toFixed(1)} s ≈ ${credits.toLocaleString("en-US")} credits (est.)`, usd }] };
      } catch (err) {
        refuseQuote(err);
      }
    },

    async run(ctx) {
      const { input, job, signal, progress } = ctx;
      try {
        const { project, projectDir, key } = projectOf(services, job.project_key);
        const sts = chosenVoice(project);
        const clean = join(projectDir, VOICE_CLEAN_FILE);
        const converted = join(projectDir, VOICE_CONVERTED_FILE);

        // 1. The clean voice track, from the engine (cached when the cut has not moved).
        const stages = ["words", "cuts", "audio"] as const;
        await montage.run(projectDir, { stages, voiceOnly: true, signal, onEvent: engineProgress(ctx, stages, { from: 0, to: 0.4 }) });
        if (!existsSync(clean)) throw new Error("The engine did not leave a clean voice track");

        // 2. Already converted from this very track in this very voice: nothing to pay for.
        const plan = await montage.plan(projectDir);
        if (!input.force && sts.enabled && plan.voice.state === "fresh") {
          return { result: { file: VOICE_CONVERTED_FILE, voice_id: sts.voice_id, credits: 0, skipped: true }, cost_usd: 0, units: 0, unit: "credits" };
        }

        // 3. Speech-to-Speech, with the account's credit count read either side of it.
        progress(0.45, "Converting with ElevenLabs");
        const before = await elevenlabs.credits({ signal }).catch(() => null);
        await elevenlabs.convert({ voiceId: sts.voice_id, input: clean, output: converted, model: sts.model || STS_MODEL, stability: sts.stability, similarity: sts.similarity, style: sts.style, signal });
        progress(0.9, "Recording what it cost");
        const after = await elevenlabs.credits({ signal }).catch(() => null);
        const measured = before && after && after.used > before.used ? after.used - before.used : null;
        const credits = measured ?? stsCredits(cutSeconds(project));

        writeFileSync(
          join(projectDir, VOICE_RECORD_FILE),
          `${JSON.stringify(
            {
              source_sha256: await sha256File(clean),
              voice_id: sts.voice_id,
              model: sts.model || STS_MODEL,
              stability: sts.stability,
              similarity: sts.similarity,
              style: sts.style,
              remove_background_noise: true,
              credits,
              credits_measured: measured !== null,
              created_at: new Date().toISOString(),
            },
            null,
            2,
          )}\n`,
        );

        const updated = await mutateProject(
          key,
          (p) => {
            p.voice.sts.enabled = true;
          },
          { projectsDir: services.projectsDir, event: { type: "voice_converted", actor: "studio-job", detail: { voice_id: sts.voice_id, credits, file: VOICE_CONVERTED_FILE } } },
        );
        announceProject(services, key, updated.project.updated_at);
        return {
          result: { file: VOICE_CONVERTED_FILE, voice_id: sts.voice_id, credits, credits_measured: measured !== null, skipped: false },
          cost_usd: elevenlabs.usdOf(credits),
          units: credits,
          unit: "credits",
        };
      } catch (err) {
        if (signal.aborted) throw err;
        failFinish(err);
      }
    },
  };
}
