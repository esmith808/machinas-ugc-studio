import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { MONTAGE_STAGES, type NamedExport } from "../../../../apps/studio/src/lib/contract.ts";
import { assertInsideDir } from "../../studio-media.ts";
import { writeJsonAtomic, type StudioProject } from "../../studio-project.ts";
import type { JobKind } from "../jobs.ts";
import { MASTER_FILE } from "../montage/build.ts";
import { publishNamedExport, validExportLabel } from "../montage/exports.ts";
import { engineProgress, failFinish, type FinishServices } from "./finish.ts";
import { announceProject, onlyFields, projectOf } from "./generation.ts";

type ExportInput = Pick<NamedExport, "id" | "title" | "sequence_ids">;

/** A new readProject snapshot is private to this job. Keep the cut in script order. */
export function selectExportClips(project: StudioProject, ids: string[]): void {
  const selected = new Set(ids);
  const sequences = project.sequences.filter(sequence => selected.has(sequence.id));
  if (sequences.length !== selected.size) throw new Error("One or more selected clips no longer exist.");
  if (project.voice.sts.enabled && sequences.length !== project.sequences.length) {
    throw new Error("The converted voice belongs to the full cut. Turn off Speech-to-Speech to export selected clips with their original audio.");
  }
  project.sequences = sequences;
  project.edit.overlay.events = project.edit.overlay.events.filter(event =>
    [event.start, event.end, ...Object.values(event.marks ?? {})].every(anchor => anchor.at === "abs" || selected.has(anchor.clip ?? "")),
  );
}

export function createMontageExportKind(services: FinishServices): JobKind<ExportInput> {
  return {
    kind: "montage.export",
    step: "montage",
    lane: "montage",
    parse(input) {
      onlyFields(input, ["id", "title", "sequence_ids"]);
      const { id, title, sequence_ids } = input;
      if (!validExportLabel(id, title)) throw new Error("Enter a valid export ID and a title of 1–160 characters.");
      if (!Array.isArray(sequence_ids) || !sequence_ids.length || !sequence_ids.every(s => typeof s === "string" && s.length) ||
        new Set(sequence_ids).size !== sequence_ids.length) throw new Error("Choose at least one clip and list each clip once.");
      return { id: id as string, title: (title as string).trim(), sequence_ids };
    },
    async run(ctx) {
      const { job, input, signal } = ctx;
      const { key, project, projectDir } = projectOf(services, job.project_key);
      let scratch: string | undefined;
      try {
        selectExportClips(project, input.sequence_ids);
        const edit = assertInsideDir(projectDir, "edit");
        mkdirSync(edit, { recursive: true });
        scratch = mkdtempSync(join(edit, "export-"));
        writeJsonAtomic(join(scratch, "project.json"), project);
        // The engine checks the content hash for each indexed transcript before reuse.
        const index = assertInsideDir(projectDir, "edit/work/words/index.json");
        if (existsSync(index)) {
          const words = join(scratch, "work", "words");
          mkdirSync(words, { recursive: true });
          copyFileSync(index, join(words, "index.json"));
          for (const { id } of project.sequences) {
            if (basename(id) !== id) continue;
            const source = assertInsideDir(projectDir, join("edit/work/words", id + ".json"));
            if (existsSync(source)) copyFileSync(source, join(words, id + ".json"));
          }
        }
        if (project.voice.sts.enabled) {
          const work = join(scratch, "work");
          mkdirSync(work, { recursive: true });
          for (const name of ["voice_elevenlabs.mp3", "voice_elevenlabs.json"]) {
            const source = assertInsideDir(projectDir, join("edit/work", name));
            if (existsSync(source)) copyFileSync(source, join(work, name));
          }
        }
        const build = await services.montage.run(projectDir, {
          exportDir: scratch, offline: true, signal, onEvent: engineProgress(ctx, MONTAGE_STAGES),
        });
        signal.throwIfAborted();
        if (!build.measured.final) throw new Error("The engine could not verify the selected cut.");
        const entry = { ...input, sequence_ids: project.sequences.map(sequence => sequence.id) };
        const saved = await publishNamedExport(services.projectsDir, key, entry, join(scratch, MASTER_FILE));
        announceProject(services, key, new Date().toISOString());
        return { result: { ...saved, duration: build.measured.final.duration }, cost_usd: 0, units: build.ran.length, unit: "stage" };
      } catch (error) {
        if (signal.aborted) throw error;
        failFinish(error);
      } finally {
        if (scratch) rmSync(scratch, { recursive: true, force: true });
      }
    },
  };
}
