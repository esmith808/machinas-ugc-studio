/**
 * `montage.build`: the shared montage engine, as a job.
 *
 * Free and local. The engine runs only the stages whose inputs changed and reports each one
 * as it goes; the job's progress label names the stage (`overlay · Frame 300 of 1365`), which
 * is what the Build panel's eight pills follow live. A build never calls ElevenLabs: when the
 * converted voice is out of date it stops and says to press Convert.
 */
import type { MontageStageId } from "../../../../apps/studio/src/lib/contract.ts";
import { MONTAGE_STAGES } from "../../../../apps/studio/src/lib/contract.ts";
import type { JobKind } from "../jobs.ts";
import { buildMontage } from "../montage/build.ts";
import { engineProgress, failFinish, type FinishServices } from "./finish.ts";
import { announceProject, onlyFields, projectOf } from "./generation.ts";

export interface MontageBuildInput {
  /** The stages to bring up to date. Null means all eight. */
  stages: MontageStageId[] | null;
  /** Rebuild everything, the transcripts included. */
  fresh: boolean;
}

export function createMontageBuildKind(services: FinishServices): JobKind<MontageBuildInput> {
  return {
    kind: "montage.build",
    step: "montage",
    lane: "montage",

    parse(input) {
      onlyFields(input, ["stages", "fresh"]);
      let stages: MontageStageId[] | null = null;
      if (input.stages !== undefined && input.stages !== null) {
        const asked = input.stages;
        if (!Array.isArray(asked) || !asked.length || asked.some((s) => !(MONTAGE_STAGES as readonly unknown[]).includes(s))) {
          throw new Error(`stages must be a list of: ${MONTAGE_STAGES.join(", ")}`);
        }
        stages = MONTAGE_STAGES.filter((s) => asked.includes(s));
      }
      if (input.fresh !== undefined && typeof input.fresh !== "boolean") throw new Error("fresh must be true or false");
      return { stages, fresh: input.fresh === true };
    },

    async run(ctx) {
      const { input, job, signal } = ctx;
      try {
        const { key } = projectOf(services, job.project_key);
        const stages = input.stages ?? [...MONTAGE_STAGES];
        const { updated_at, ...result } = await buildMontage(services.montage, key, {
          projectsDir: services.projectsDir,
          stages,
          fresh: input.fresh,
          signal,
          onEvent: engineProgress(ctx, stages),
          actor: "studio-job",
        });
        if (updated_at) announceProject(services, key, updated_at);
        return { result, cost_usd: 0, units: result.ran.length, unit: "stage" };
      } catch (err) {
        if (signal.aborted) throw err;
        failFinish(err);
      }
    },
  };
}
